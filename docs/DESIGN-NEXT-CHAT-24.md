# Чат дизайна №24: скорость — довести до конца

Этот файл — для агента в следующем чате. Прочитать целиком перед первым ответом.
Предыдущие: `docs/DESIGN-NEXT-CHAT-23.md`, `docs/NOW.md`, `CONSTRAINTS.md`.

**Путь проекта: `C:\Users\bkmz214\Desktop\deep\musichub`.**

---

## Главное правило этого чата

**Владелец сам напишет, что делать. Не задавай ему вопросов о задаче.**

1. Прочитай этот файл, `docs/NOW.md` и `CONSTRAINTS.md`.
2. Дождись сообщения владельца.

---

## Где остановились

Скорость воспроизведения доведена до **0.6–1.3 с** на прогретом треке
(было 5.9 с) — но **только на хабе из исходников**. В собранном приложении
выигрыш частично потерялся, и владелец об этом ещё не знает.

```
git log:
  (сверху)  docs: чат №24 — где остановились, баг handle(), порядок пересборки
  3c657ef   fix: состояние yt живёт на globalThis — handle() выполняется на каждый запрос
  313f2cd   fix: экстрактор находит свой скрипт и внутри собранного exe (Node SEA)
  3af32f5   docs: чат №23 — скорость закрыта, замеры до/после, найденный баг прогрева
  88a73f7   perf: первый звук с 5.9 до 0.6-1.3 с — живой экстрактор, прогрессивная отдача, прогрев ссылок
```

**Дерево чистое. Пять коммитов НЕ запушены.**
Хеш верхнего коммита меняется при каждой правке этого файла — не сверяй его.

Артефакты:

| Файл | Время | Состояние |
|---|---|---|
| `build/mango-hub.exe` | 01:27 | **содержит фикс globalThis** (проверено в бандле) |
| `web/src-tauri/target/release/mango-music.exe` | 01:22 | **старый**, собран до фикса |
| `MangoMusic.exe` (корень) | 01:22 | **старый**, копия предыдущего |

**Вывод: осталось пересобрать tauri и скопировать в корень.** Больше ничего
делать не нужно — код готов.

---

## Что случилось в конце (главное, что нужно знать)

### Найден баг, который сводил на нет всю работу

`tools/hub-server.mjs` устроен так: `handle(req, res)` — это **обработчик
запроса**, а не тело модуля. Всё, что объявлено внутри, выполняется заново
на каждый HTTP-запрос. Весь yt-блок (строки ~1790–1900) лежит внутри `handle`.

Кэши (`ytUrlCache`, `ytWarmPending`, `deadVideos`, `ytWarming`,
`ytDownloading`) были защищены `globalThis.__*`, поэтому жили. А то, что я
добавил, — **нет**:

- `ytLimiter` — создавался заново на каждый запрос;
- `ytExtractors` — `new Map()` на каждый запрос, то есть пул экстракторов
  не работал вообще: каждый запрос плодил свой python-процесс;
- `resolveCache` — файл `yt-resolve.json` читался с диска на каждый запрос,
  а `rememberResolve` писал в объект, умирающий вместе с запросом.

Замер в собранном exe: **шесть живых** `python -u tools/yt-extract.py`
одновременно (норма — два). Они душили друг друга, и холодный трек снова
занимал 10–20 с.

Исправлено в `3c657ef` (все три на `globalThis`), но **в exe ещё не проверено**.

### Как это искать в следующий раз

```bash
node -e "
const s=require('fs').readFileSync('tools/hub-server.mjs','utf8').split('\n');
let start=s.findIndex(l=>l.startsWith('async function handle('));
let depth=0,started=false,end=-1;
for(let i=start;i<s.length;i++){
  for(const ch of s[i]){ if(ch==='{'){depth++;started=true} else if(ch==='}'){depth--} }
  if(started&&depth===0){end=i;break}
}
console.log('handle:', start+1, '..', end+1);
"
```

`handle` — строки **434..5151**. Всё внутри обязано быть либо константой,
либо на `globalThis`. Это правило записать в `CONSTRAINTS.md`.

### Что ещё было сделано в этом заходе

1. **`extractor().warm()`** — метод в `tools/yt-daemon.mjs`, поднимает
   python-процесс заранее. Вызывается на первом `/wave` (флаг
   `globalThis.__ytBootWarm`), пока человек смотрит список: иначе первый клик
   платит ещё ~1–3 с за импорт `yt_dlp`.
2. **Убрана гонка 6 с** в прогрессивном пути `/yt-audio`. Была попытка
   «получить ссылку за 6 с, иначе обычный путь» — когда прогрев не успевал,
   эти 6 с тратились впустую и складывались с обычным путём (в приложении
   выходило 11 и 20 с вместо 4–6). Теперь прогрессивный путь включается
   **только** при готовой ссылке в кэше.
3. **`yt-extract.py` в ресурсах установщика** — `web/src-tauri/tauri.conf.json`,
   ключ `"../../tools/yt-extract.py": "yt-extract.py"`. Без этого на чужой
   машине живой экстрактор не найдёт скрипт и молча уйдёт в CLI-фолбэк.
4. **Поиск скрипта в SEA** — `import.meta.url` внутри exe может быть
   недоступен; путь ищется в трёх местах: рядом с модулем, рядом с
   `process.execPath`, в `tools/` от cwd.

---

## Что сделать первым делом

```bash
cd /c/Users/bkmz214/Desktop/deep/musichub
export MSYS2_ARG_CONV_EXCL="*"
taskkill /F /IM MangoMusic.exe 2>/dev/null; sleep 5
taskkill /F /IM mango-hub.exe 2>/dev/null; sleep 3

export PATH="/c/Users/bkmz214/.cargo/bin:$PATH"
export TMP='C:\Users\bkmz214\Desktop\deep\musichub\_tmp\cargotmp' TEMP="$TMP"
cd web && npx tauri build --no-bundle     # ~3 минуты, пишет в logs/tauri-build.log
cd .. && cp -f web/src-tauri/target/release/mango-music.exe MangoMusic.exe
cmd /c start "" "C:\Users\bkmz214\Desktop\deep\musichub\MangoMusic.exe"
```

Затем **проверить, что фикс работает** (это главное):

```bash
# 1. процессов экстрактора должно быть РОВНО 2, а не шесть
pwsh -NoProfile -Command "(Get-CimInstance Win32_Process -Filter \"Name='python.exe'\" | Where-Object { \$_.CommandLine -like '*yt-extract*' }).Count"

# 2. волна -> оба экстрактора поднялись
curl -s 'http://127.0.0.1:4540/wave?limit=8&novelty=0&salt=1' -o /dev/null
sleep 8
pwsh -NoProfile -Command "... тот же подсчёт ..."        # ожидание: 2
grep -a "экстрактор" <лог хаба>                          # «готов» дважды

# 3. холодный трек
node _tmp/user-flow.mjs <любой salt>
```

Ожидаемые цифры: холодный трек **4–6 с** (не 10–20), прогретый **0.6–1.3 с**,
процессов `yt-extract.py` — **2**.

Если процессов больше двух — значит `globalThis` не хватило, ищем ещё одно
объявление внутри `handle`.

---

## Замеры, на которые опираемся

```
сеть, 2026-12-05:
  один коннект googlevideo        2.4 МБ/с
  четыре параллельных Range       5.2 МБ/с
  файл из кэша на диске           0.2 с

извлечение (тот же ролик):
  CLI python -m yt_dlp            3.5–4.4 с
  живой процесс                   1.3–1.6 с
  поиск 8 кандидатов: CLI 2.9 с / живой 1.0–2.0 с

хаб из исходников, пять холодных треков:
  до     228.7 с (среднее 45.7 с)
  после   47.7 с (среднее  9.5 с)
прогретый трек: первый байт 0.62–1.34 с, целиком 1.3–2.2 с

собранный exe ДО фикса globalThis: 5.3–20 с на холодный, 6 процессов python
```

---

## Файлы скорости (всё уже в репозитории)

| Что | Файл | Тесты |
|---|---|---|
| Параллельная докачка Range | `tools/yt-fetch.mjs` | `yt-fetch.test.mjs` (9) |
| Живой экстрактор | `tools/yt-extract.py`, `tools/yt-daemon.mjs` | `yt-daemon.test.mjs` (6) |
| Приоритетная очередь | `tools/yt-limiter.mjs` | `yt-limiter.test.mjs` (5) |
| Прогрессивная отдача | `tools/yt-stream.mjs` | `yt-stream.test.mjs` (5) |
| Докачка, прогрев, `/yt-audio` | `tools/hub-server.mjs` | — |
| Прогрев с фронта | `web/src/api.ts` → `hubWarm`, `App2.tsx` | — |

Тесты: **793**, 0 fail. pytest 15. `npm run build` собирается.

---

## Грабли (проверено на своей шкуре)

- **`handle()` — не модуль.** См. выше. Любое состояние → `globalThis`.
  Симптом: «код правильный, а в exe не работает».
- **`const` не поднимается.** `const ytWarmPending` стоял после `warmYtFiles`,
  ошибку глотал `try/catch`, и прогрев не работал вообще. Проверять логом,
  а не догадками.
- **`hub-server.mjs` — CRLF.** Патчить скриптом, проверять
  `(s.match(/\r\n/g)||[]).length` до и после, отказываться, если вхождений
  не ровно одно.
- **`build/mango-hub.exe` занят**, пока запущено приложение: сначала
  `taskkill /F /IM MangoMusic.exe`, подождать 5 с.
- **`MangoMusic.exe` в корне — копия.** `tauri build` обновляет только
  `target/release`; копировать в корень руками.
- **`tauri.conf.json` берёт хаб как ресурс** `../../build/mango-hub.exe`.
  Порядок сборки строгий: сначала `node tools/build-hub-exe.mjs`, потом
  `tauri build`. Иначе в приложение уедет старый хаб.
- **`python` на машине** — `C:\Python313\python.exe` (из `data/config.json`).
- **Запуск хаба/приложения из песочницы**: `cmd /c start "" /min cmd /c
  "node tools\hub-server.mjs >> logs\hub-dev.log 2>&1"`. `pwsh` с
  `Start-Process` зависает.
- **`stdout` python на Windows — cp1251**: эмодзи в названии ролика роняли
  ответ экстрактора (`UnicodeEncodeError`). Лечится в `emit()`.

---

## Как проверить, что всё живо

```bash
cd /c/Users/bkmz214/Desktop/deep/musichub
node --test tools/*.test.mjs                       # 793, 0 fail
cd embedder && ./.venv/Scripts/python.exe -m pytest test_server.py -q   # 15
cd .. && node tools/wave-eval.mjs                  # медиана ~47 из 4731
cd web && npm run build                            # tsc -b + vite
```

Живые эндпоинты (хаб на 4540):

```bash
curl -s http://127.0.0.1:4540/health
curl -s 'http://127.0.0.1:4540/stations'           # 36 станций
curl -s 'http://127.0.0.1:4540/wave?limit=10&novelty=0&salt=0'
curl -s http://127.0.0.1:4540/perf                 # caches.ytUrls — растёт от прогрева
```

Замеры скорости:

```bash
node _tmp/user-flow.mjs 7777        # волна -> пять треков: первый байт и целиком
grep -a "\[yt\]" <лог>              # разбор стадий: cache / extract / fetch / ytdlp
```

`_tmp/user-flow.mjs` лежит в рабочем дереве и не коммитится (папка в .gitignore).
Если его нет — восстановить по описанию выше: волна, потом пять `/yt-audio`
подряд с замером первого байта и полного времени.

---

## Дальше по приоритету (после того как exe проверен)

1. **Пуш пяти коммитов** — правки только в дереве.
2. **Прогресс вместо тишины** — если после фикса первый трек всё ещё 4–6 с,
   показать «качаю, N%» вместо пустого экрана. ~час.
3. **Проверить прогрев на живом профиле** — синтетика не равна приложению.
4. **100+ лайков** — метрика рекомендаций недоказана (10 лайков, LOO n=2).
5. **Последовательность воспроизведения** — нет штрафа за «похоже на
   предыдущий». ~1 день.

---

## Что написать новому чату

```
Проект: C:\Users\bkmz214\Desktop\deep\musichub
Прочитай docs/DESIGN-NEXT-CHAT-24.md, docs/NOW.md и CONSTRAINTS.md.
Ничего не делай и не задавай вопросов о задаче — я сам скажу, с чего начать.

Дерево чистое, 5 коммитов не запушены, 793 теста проходят.
Код скорости готов, но MangoMusic.exe собран ДО фикса globalThis —
нужно пересобрать (порядок: build-hub-exe.mjs, потом tauri build) и
проверить, что процессов yt-extract.py ровно 2, а холодный трек 4-6 с.

Дальше по моему указанию.
```
