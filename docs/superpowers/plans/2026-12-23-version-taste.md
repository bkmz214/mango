# Mango Music: предпочтения версий — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Научить «Мою волну» выбирать подходящее исполнение в каждом жанре, не заменяя им музыкальное сходство.

**Architecture:** Каталог уже различает версии; сохранить исправления из рабочего дерева. Рассчитывать сводку реакций в Hub, передавать её в общий ранжировщик как данные и разносить исполнения после смешивания источников. Существующие сигналы брака относятся к записи, а не к вкусу.

**Tech Stack:** Node.js, ESM, node:sqlite, node:test, worker_threads, Windows SEA.

**Spec:** [Проектное решение](../specs/2026-12-23-version-taste-design.md)

## Global Constraints

- Без переустановки, сетевых загрузок для анализа, изменений рабочей базы, каталожных ссылок, хранения второго журнала или миграций. Только синтетические данные, SQLite `:memory:` и одноразовый профиль.
- Не переопределять ограничения станций, баны, язык, эпоху, лимиты артистов, ручные очереди и поиск. Не вводить квоты 70/20/10. Неизвестная версия нейтральна.
- Все пути ниже относительно корня musichub. Сначала `git status -sb`, сверить незавершённые правки. Не откатывать каталог и оптимизации. Контрольные точки коммитов ниже только для своих изолированных изменений; при смешанном diff оставить изменения без коммита. Не публиковать.

## Review Focus

1. Live Forever и Slow Dancing не метки обработки; разные ремиксеры не становятся одной записью.
2. Неполная история и совпадающие названия не переносят лайк другой версии.
3. Один хит на повторе и ошибки воспроизведения не обучают категорию.
4. Вложенное ранжирование, worker и прямой вызов дают одинаковую оценку.
5. Последняя песня предыдущей порции и первая новой — разные произведения при наличии альтернатив.

---

### 1. Метки и родство записей

**Files:** создать `tools/version-taste.mjs`, `tools/version-taste.test.mjs`; опираться на `tools/catalog.mjs:1–55` и `tools/catalog-versions.test.mjs` без переписывания ключей.

**Interfaces:** `describeVersion({artist,title}) → {recording:string,work:string,tags:string[]}`; `speedEvidence({bpm,referenceBpm,similarity,sameWork}) → 'slowed'|'sped-up'|null`.

- [ ] Добавить тесты `compound`, `false titles`, `reference`: `assert.deepEqual(describeVersion({title:'S (Super Slowed + Reverb)'}).tags,['super-slowed','reverb'])`; `assert.deepEqual(describeVersion({title:'Live Forever'}).tags,[])`. Повторить для Slow Dancing, двух ремиксеров, кириллицы и каждой метки §3. Проверить `assert.equal(speedEvidence({bpm:60,referenceBpm:120,similarity:1,sameWork:true}),null)`.
- [ ] `node --test tools/version-taste.test.mjs` → зафиксировать отказ до реализации.
- [ ] В `version-taste.mjs` использовать `normalizeKey` для записи. Из названия произведения убирать только распознанные уточнения; сохранять исполнителя. Уникальные метки в порядке появления; специфичная замена поглощает общую. Для известного эталона Original того же произведения и сходства ≥0.90 учитывать отношение BPM 0.75–0.95 или 1.05–1.33 только как слабую подсказку без противоречащей метки. Иначе null. Не определять тональность по BPM.
- [ ] `node --test tools/version-taste.test.mjs tools/catalog-versions.test.mjs` → 0 ошибок. Контрольная точка `feat: describe recording variants`.

### 2. Обучение на реальных сигналах

**Files:** дополнить `tools/version-taste.mjs` и его тест; использовать `tools/rank.mjs:181–299`, `tools/hub-server.mjs:3259–3275,4544–4715`.

**Interfaces:** `buildVersionTaste(events,metadata,now) → Map<string,Map<string,number>>`, где metadata — массив `{id,artist,title,genre,bpm?,tags?}`; `versionBonus(taste,row) → number`.

- [ ] Тест `mixed tastes`: для двух разных любимых slowed в фонке и двух original в рэпе проверить `assert.ok(versionBonus(taste,phonkSlowed)>versionBonus(taste,phonkOriginal))` и обратное в рэпе при противоположных ранних пропусках. `assert.equal(versionBonus(oneSongRepeated,phonkSlowed),0)`. Проверить превью, ошибку, один skip, повторный finish и like одного запуска, неоднозначность без ID и пропущенный жанр.
- [ ] `node --test tools/version-taste.test.mjs` → новые проверки падают.
- [ ] В `buildVersionTaste` связывать по catalogId, затем уникальному ключу записи; локальным событиям не приписывать чужое аудио. Считать вклад по `annotateSkips(cancelSkips(events),now)` и `eventWeight` с затуханием 21 день. Игнорировать превью, ошибки, автостарт; группировать по записи и запуску, брать сильнейшую реакцию, ограничивать сумму одной записи. Категория требует двух разных записей, общий перенос — двух жанров. Использовать разность долей положительных реакций по метке и жанру со сглаживанием; среднее меток ограничить ±0.04, общий сигнал ±0.01. Это стартовые параметры для проверки, не обещание качества.
- [ ] `node --test tools/version-taste.test.mjs tools/rank.test.mjs tools/wave-feedback.test.mjs` → 0 ошибок. Контрольная точка `feat: learn genre-specific version preferences`.

### 3. Применение до отбора кандидатов

**Files:** `tools/hub-server.mjs:4544–4778,5261–5272`, `tools/wave-catalog.mjs:482–823`, `tools/wave-matrix.test.mjs`, `tools/wave-catalog.test.mjs`.

**Interfaces:** общий необязательный параметр `versionTaste` у `rankMatrix` и `rankCatalog` — Map из шага 2; передавать без функций.

- [ ] Тест `worker parity`: `assert.deepEqual(await rankWaveAsync(matrix,opts),rankCatalog(db,opts))` и `assert.deepEqual(rankCatalog(db,{...opts,versionTaste:new Map()}),baseline)`. Проверить смену лидера среди равных, несколько профилей, ядро жанров, забанированного артиста и режим без профиля.
- [ ] `node --test tools/wave-matrix.test.mjs tools/wave-catalog.test.mjs` → нет ожидаемой смены лидера.
- [ ] Для персонального запроса один раз получить метаданные из `matrixFor(db)` и `tempoMap()`, вычислять сходство только внутри связанных пар с эталоном; кэшировать описания на срок жизни снимка. Сводку пересчитывать из актуальных событий на запрос, переиспользовать между ступенями, пропускать при `noProfile`. Передать через все рекурсивные ветви. Добавить `versionBonus` перед сортировкой базы. Никакого SQL в цикле кандидатов.
- [ ] Повторить тесты до 0 ошибок; сверить результаты с пустой сводкой и изменённой историей без перезапуска. Контрольная точка `feat: rank variants consistently in wave workers`.

### 4. Конечная очередь и контроль пригодности

**Files:** `tools/version-taste.mjs`, `tools/version-taste.test.mjs`, `tools/hub-server.mjs:2157–2394,5146–5365`, `tools/wave-exclude.mjs`.

**Interfaces:** `arrangeVersions(items,{previous,unavailable}) → Item[]`; previous — последняя запись предыдущей порции либо null, unavailable — Set точных идентификаторов подтверждённого брака.

- [ ] Тест `boundary`: при предыдущей A и кандидатах A-remix, B проверить `assert.deepEqual(out.map(x=>x.title),['B','A (Remix)'])`. Проверить единственный вариант, одинаковые ID и подтверждённые дубликаты аудио, обрыв сети, пустой файл, испорченную запись, отсутствие превью и дизлайк только оригинала.
- [ ] `node --test tools/version-taste.test.mjs` → новые проверки падают.
- [ ] Проверить `reserve after sequencing`: при limit=2, входе A, A-remix, B ожидать `assert.deepEqual(out.map(x=>x.title),['A','B'])`. В `hub-server.mjs:5301` сохранить хвост `waveList.slice(limit)` до вызова `sequencePersonal`, присоединить его к упорядоченной голове для `arrangeVersions` и только затем обрезать до limit. Если нет конфликтов — вернуть исходную голову без изменений.
- [ ] Для обычной догрузки и замены хвоста передавать явно `previous?: string` последним аргументом `hubWaveDetail` в `web/src/api.ts` с параметром URL `previous` (JSON-массив `[artist,title]`). В `web/src/mango/App2.tsx:2520–2532` брать `refreshTail ? before[refreshTail.index] : before.at(-1)`. Не менять `exclude` — он содержит и удаляемый хвост. Проверить в `web/src/mango/playback.test.tsx` обновление после второй из пяти песен: `assert.deepEqual(JSON.parse(url.searchParams.get('previous')), [before[1].artist,before[1].title])`. В Hub принимать только пару строк; отсутствие или неверный JSON не прерывает выдачу. Выполнить `npm --prefix web test` и `npm --prefix web run build` → код 0.
- [ ] Фильтровать подтверждённый брак по ID конкретного источника, не банить песню за `deadVideos` одной ссылки при наличии другой. Не считать отсутствие данных ошибкой. После локального подмешивания и `sequencePersonal`, до обрезки порции, стабильно переносить ближайшее другое произведение вперёд. Учитывать границу по последней достоверной записи из очереди либо истории; не угадывать порядок по неупорядоченному набору. Не возвращать исключённых кандидатов.
- [ ] `node --test tools/version-taste.test.mjs tools/wave*.test.mjs tools/track-*.test.mjs` → 0 ошибок. Контрольная точка `feat: separate variants across wave batches`.

### 5. Сравнение и проверка сборки

**Files:** создать `tools/version-taste-eval.test.mjs`; использовать `tools/build-hub-exe.mjs` без изменений.

- [ ] На равных векторах и разных исполнителях собрать пары исходной и персонализированной выдачи: salt 1–20, первые 24, отдельно любитель оригиналов, Nightcore, Slowed и смешанный профиль. Тест `matched cohorts`: `assert.ok(preferredAfter>preferredBefore)` для каждого жанра с сигналом. Для 5 порций по 24 проверить `assert.equal(new Set(ids).size,120)` и отсутствие соседних версий при наличии альтернатив. Повторить с отключённой поправкой как отрицательный контроль: преимущество должно исчезнуть.
- [ ] `node --test tools/version*.test.mjs tools/catalog*.test.mjs tools/wave*.test.mjs tools/station*.test.mjs tools/rank.test.mjs tools/track-*.test.mjs tools/profile-consistency.test.mjs` → 0 ошибок. Сравнить время и RSS двух отдельных процессов на одинаковых 25 000 синтетических строках с включённой и отключённой персонализацией. Записать фактические результаты без выводов о живой аудитории.
- [ ] `node tools/build-hub-exe.mjs --no-verify --out build/version-taste-<уникальная дата-время>/mango-hub.exe`; запустить именно этот exe с `--test-mode` из отдельной папки, проверить `/health` на выданном порту, закрыть stdin, дождаться кода 0. Не использовать штатный профиль.
- [ ] `git diff --check` по изменённым файлам; проверить только свои изменения и перечислить ограничения. Контрольная точка `test: compare personalized version cohorts`.
