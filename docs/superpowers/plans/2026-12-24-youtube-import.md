# YouTube и треклисты — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Превратить ссылку или текст в проверяемый список песен и добавить только выбранные позиции в Mango.

**Architecture:** Hub извлекает метаданные и ведёт отменяемую задачу. React хранит выбор вне переключаемой страницы, ищет совпадения и использует существующие API Mango. Распознавание без глав — независимый второй этап, не условие работы первого.

**Tech Stack:** Node.js, встроенный yt-dlp, React, TypeScript, node:test, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-24-youtube-import-design.md`

## Global Constraints

- Никаких записей в библиотеку до подтверждения, никаких cookies, входа в Яндекс, автопроигрывания или автоматического скачивания.
- Только тестовые профили, браузер с `--mute-audio`, минимум 980×640 и широкое окно. Установщик не собирать.
- Не включать посторонние изменения в коммиты. Для существующих изменённых файлов добавлять только свои участки через `git add -p`.

## Review Focus

1. Ссылка с `list` не запускает импорт всего списка случайно.
2. Неверные и повторные метки не превращаются в границы треков.
3. Поздний ответ отменённого задания не заменяет новый результат.
4. Повтор после частичной записи не дублирует треки и плейлист.
5. Речь и недоступное аудио не создают фиктивную песню.

---

### 1. Источник и главы

**Files:** создать `tools/yt-source.mjs`, `tools/yt-source.test.mjs`.

**Interfaces:** `parseSource(input:string, scope:'video'|'playlist') → {videoId?:string,listId?:string,ambiguous:boolean}`; `rows(text:string,duration?:number) → Row[]`, `Row={index:number,label:string,seconds?:number,issue?:string}`.

- [ ] Проверки: `assert.equal(parseSource('https://youtu.be/abcdefghijk?list=PL1234567890','video').ambiguous,true)`; `assert.equal(rows('1:02:03 A')[0].seconds,3723)`; `assert.ok(rows('0:20 A\n0:20 B')[1].issue)`. Добавить поддельный домен, 00:78, обратный порядок, номер без времени и выход за длительность.
- [ ] `node --test tools/yt-source.test.mjs` → FAIL: модуль отсутствует.
- [ ] Разбирать через URL, точный список HTTPS-хостов, канонические ID без посторонних параметров. Различать watch, shorts, youtu.be, Music и playlist. Ограничить текст 64 КиБ и 500 строками, явно сообщать о превышении.
- [ ] Повтор команды → PASS. Коммит `feat: разбор ссылок YouTube и треклистов`.

### 2. Предпросмотр в Hub

**Files:** создать `tools/yt-preview.mjs`, `tools/yt-preview.test.mjs`; подключить в `tools/hub-server.mjs`.

**Interfaces:** `preview(source:ReturnType<typeof parseSource>,signal:AbortSignal) → Promise<{title:string,cover?:string,duration?:number,rows:Row[]}>`. POST `/youtube-import/preview` принимает `{input,scope}` → `{id}`; GET `/youtube-import/status?id=…` → `{state,done,total,result?,error?}`; POST `/youtube-import/cancel` принимает `{id}`. Состояния running, done, cancelled, error.

- [ ] Подменить процесс: `assert.deepEqual(result.rows.map(r=>r.index),[0,1,2])`; `assert.ok(result.rows[1].issue)` для закрытого элемента; `assert.equal(job.state,'cancelled')` после позднего завершения. Проверить отсутствие медиафайлов.
- [ ] `node --test tools/yt-preview.test.mjs` → FAIL.
- [ ] Использовать штатный Python из `tools/config.mjs`, аргументы без shell, только метаданные, без пользовательских конфигураций. Одна задача, лимит 500 строк, 60 секунд и 8 МиБ вывода; отмена завершает процесс. Главы приоритетнее описания; без меток показать название как запрос, не импортировать его автоматически. Сохранить порядок и недоступные строки, не передавать клиенту сырой вывод.
- [ ] Повтор команды и `node --test tools/import-gate.test.mjs` → PASS. Коммит `feat: отменяемый предпросмотр YouTube`.

### 3. Поиск и запись

**Files:** создать `web/src/mango/youtubeTransfer.ts`, `web/src/mango/youtubeTransfer.test.ts`; использовать `web/src/api.ts`.

**Interfaces:** `matchRows(rows:Row[],signal:AbortSignal):Promise<PickRow[]>`, `PickRow=Row & {track?:HubMedia,selected:boolean}`; `commitRows(rows:PickRow[],target:Target,signal:AbortSignal):Promise<{playlistId?:string,added:number,skipped:number,failed:number[]}>`. `Target` — discriminated union по `kind`: library, existing с id, new с name и необязательной cover; режим online/download.

- [ ] Тесты: `expect(createPlaylist).not.toHaveBeenCalled()` при пустом выборе; `expect(result.failed).toEqual([1])` при сбое второй записи; `expect(retry.playlistId).toBe(result.playlistId)`. Проверить дубли в цели, разные версии одной песни, порядок после повтора и отмену.
- [ ] В `web`: `npx --no-install vitest run src/mango/youtubeTransfer.test.ts` → FAIL.
- [ ] `hubSearch` с параллелизмом 3, уверенное совпадение только при однозначном артисте и названии с учётом версии. Перед записью перечитать `playlistSongs`, сопоставить ID как в `App2.addToChosen`. Использовать `createPlaylist`, `addCatalogToPlaylist`, `setPlaylistCover`, `setPlaylistOrder`; повторять только ошибки в прежнюю цель. `hubDownload` только для явно разрешённых источников. Не предлагать онлайн-запись в локальную библиотеку без соответствующего API.
- [ ] Повтор команды → PASS. Коммит `feat: выбор и перенос треков без повторов`.

### 4. Экран импорта

**Files:** создать `web/src/mango/YouTubeImport.tsx`, `YouTubeImport.css`, `YouTubeImport.test.tsx` рядом; изменить `web/src/mango/App2.tsx` около 4708.

**Interfaces:** `useYouTubeImport()` в родителе; `<YouTubeImport model={model} playlists={lists} onRefresh={refresh} />`, `model:ReturnType<typeof useYouTubeImport>`, `lists:Playlist[]`, `refresh:()=>void`.

- [ ] Тесты: `expect(preview).not.toHaveBeenCalled()` после вставки; `expect(commitRows).not.toHaveBeenCalled()` после анализа. Проверить переключение страниц, смену источника, отмену, замену совпадения, ручное снятие галочки, недоступный ролик и текстовый запасной путь.
- [ ] В `web`: `npx --no-install vitest run src/mango/YouTubeImport.test.tsx src/mango/YandexImport.test.tsx` → новый тест FAIL.
- [ ] Блок вне условия `ymAuthed`, режимы «Ссылка / Текст», выбор области, прогресс, обложка, длительность, список с временем, быстрый поиск замены, назначение, счётчик, итог и повтор. Проверять ID задания после каждого ответа. Отмена при смене источника, но не страницы.
- [ ] Повтор команды, `npx --no-install tsc -b` → PASS. В изолированном профиле проверить порядок в реальном тестовом плейлисте и отсутствие записей до подтверждения, файлы и Яндекс, 980×640 и 1440×900. Коммит `feat: импорт YouTube и текста в Mango`.

### 5. Отдельный этап: аудио без глав

**Files:** `tools/yt-recognition.mjs`, `tools/yt-recognition.test.mjs`, `tools/yt-preview.mjs`, `tools/hub-server.mjs`, `web/src/mango/YouTubeImport.tsx` и его тест.

**Interfaces:** `recognize(videoId:string,signal:AbortSignal,identify:(sample:Uint8Array)=>Promise<string|null>):Promise<Row[]>`. Результат проходит тот же `matchRows`.

- [ ] Сначала подтвердить на разрешённом тестовом аудио доступность фрагментов и реального провайдера идентификации. Чарты и тексты Shazam не являются распознавателем. Если нужен новый платный API или ключ — остановить этот этап до выбора провайдера, оставить ручной поиск. Не выдавать заглушку за работающую функцию.
- [ ] Проверки: `assert.deepEqual(speech,[])`; `assert.deepEqual(hits.map(x=>x.label),['A','B','A'])` для A,A,B,A. Проверить отсутствие передачи до согласия и очистку после отмены.
- [ ] `node --test tools/yt-recognition.test.mjs` → FAIL.
- [ ] Отдельное явное действие с объяснением передачи и трафика. До 60 проб по 10 секунд, сначала через 2 минуты в пределах первых 90 минут, оставшийся бюджет на уточнение смен. Указать фактическое покрытие и приблизительные времена. Не хранить видео. Остановить процессы и очистить временные данные в finally.
- [ ] Повтор команды и тестов экрана → PASS. Сверить с размеченным тестовым аудио без воспроизведения. Коммит `feat: добровольный анализ музыки без глав`.
