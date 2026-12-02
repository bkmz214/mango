# Чат дизайна №18: трей, публикация, обе ветки удаления проверены

Этот файл — для агента в следующем чате. Прочитать целиком перед первым ответом.
Предыдущие: `docs/DESIGN-NEXT-CHAT-17.md`, `docs/DESIGN-NEXT-CHAT-16.md`,
`docs/AUDIT-2026-11-30.md`.

---

## Главное правило этого чата

**Владелец сам напишет, что делать. Не задавай ему вопросов о задаче.**

1. Прочитай этот файл и `docs/DESIGN-NEXT-CHAT-17.md`.
2. Дождись сообщения владельца. Он скажет, с чего начать.
3. Пока он не написал — ничего не меняй, не запускай сборку, не коммить.
4. Вопросы по делу (где файл, что значит поле) задавать можно. Вопросы
   «а что мне делать?» — нельзя.

---

## Состояние на 2026-12-03, 00:30

Ветка `master`, HEAD `c012a05`, **дерево чистое**, синхронно с `origin/master`.

```
node --test tools/*.test.mjs                    638 тестов, 0 fail
cd embedder && ./.venv/Scripts/python.exe -m pytest test_server.py -q
                                                15 тестов, 0 fail
cd web && npm run build                         собирается
cargo check                                     чисто, без предупреждений
```

| Что | Значение |
|---|---|
| **Репозиторий** | **https://github.com/bkmz214/mango** — публичный, без description и topics (чтобы не всплывал в поиске) |
| **Релиз** | `v0.1.0`, установщик 1.23 ГиБ, `sha256:b20a4d73f3c2…` |
| **Установщик локально** | `web/src-tauri/target/release/bundle/nsis/Mango Music_0.1.0_x64-setup.exe`, 00:09 |
| **Хаб exe** | `build/mango-hub.exe`, 97 МБ |
| **Эмбеддер** | `build/embedder/mango-embedder/`, 106 МБ |
| `MangoMusic.exe` в корне | обновлён 00:10 |
| Модель | `embedder/models/audio.onnx` + `.data`, 1.2 ГБ (в git не едет) |

**Главное:** приложение опубликовано, установщик в релизе, обе ветки
деинсталлятора проверены живьём.

---

## Что сделано в чате №18

### 1. Трей — приложение живёт в фоне (`32c053b`)

Сервисы (navidrome, хаб, эмбеддер) — это и есть приложение, а не окно: засев
идёт 11 минут, музыка играет, телефон ходит в Navidrome.

- `tauri = { features = ["tray-icon"] }`, иконка с меню «Открыть Mango Music» /
  «Выход»;
- `CloseRequested` → `prevent_close()` + `hide()`; выход гасит только те PID,
  что подняли мы сами (`CHILD_PIDS`), чужие процессы не трогает;
- повторный запуск ярлыка поднимает окно первого экземпляра (порт-замок 46731,
  обмен строкой `show`/`mango`);
- подсказка один раз на профиль (`data/tray-hint-shown`), **в отдельном
  потоке**: модальный диалог на главном потоке держал событийный цикл, и окно
  не успевало спрятаться;
- если трей не поднялся (`TRAY_READY`), крестик закрывает по-настоящему —
  иначе окно не вернуть и остаётся только диспетчер задач.

### 2. Дети умирают вместе с приложением (`0766c45`)

Найдено при разборе: установщик гасит приложение через RestartManager
(`CheckIfAppIsRunning` → `RmShutdown`), а это убивает **только**
`mango-music.exe`. Хаб и эмбеддер лежат внутри папки установки, оставались
сиротами, держали файлы → апдейт не затирал старые бинарники → приложение
работало старым кодом. Ровно грабли из чата №17 («порт 4540 занят старым хабом»).

Сделано: Job Object с `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`, дети назначаются
сразу после `spawn()`. Новая зависимость — `windows-sys 0.61` с фичами
`Win32_Foundation`, **`Win32_Security`** (без неё нет `CreateJobObjectW`),
`Win32_System_JobObjects`, `Win32_System_Threading`.

Проверено: `taskkill /F` по родителю → оба ребёнка умирают сами за ~4 с.

### 3. Порт-замок различает три исхода (`0766c45`)

Раньше `single_instance_guard()` возвращал `None` на любую ошибку `bind`:
если порт держала чужая программа, приложение молча выходило.

Теперь `InstanceLock::{Acquired, OtherInstance, ForeignPort}`: свой экземпляр
узнаётся по ответу `mango` на пробу, чужой порт → старт без замка.

Проверено: занял 46731 чужим сервером → в логе «порт 46731 занят чужой
программой — стартую без замка», окно открылось.

### 4. Лог переехал в профиль (`c012a05`)

Проверка хука удаления показала: профиль удаляется, ключ реестра убирается,
процессы гаснут — но папка установки оставалась с одним файлом
`mango-crash.log`, и деинсталлятор не мог снести непустой каталог.

Теперь `log_path()` = `data/mango-crash.log` профиля. Удаляется вместе с
данными по галке, не мешает `RMDir`. В Program Files писать и раньше было
нельзя.

### 5. Публикация репозитория (`f89c1e3`, `e2b8b51`)

- `README.md` был README самого Navidrome (лежал в корне с `f6c7acb`) —
  переписан под проект;
- `navidrome.toml`, `test-local.toml`, `ledger/`, шесть `.tmp-*.json` убраны
  из индекса и из **истории**;
- `project_dir()` узнаёт дерево разработчика по `tools/hub-server.mjs`, а не по
  `navidrome.toml` — конфиг больше не в git, опираться на него нельзя.

**Инцидент, который надо помнить:** пароль `AutoCreateAdminPassword` уехал в
публичный репозиторий в истории (10 минут). Вычищен через
`git fast-export | <замена> | git fast-import`, force-push, старые коммиты
отдают 404. **Правило: перед публикацией проверять не только индекс, но и
`git grep` по всей истории.** Пароль владельца сменён не был — при случае
напомнить.

---

## Обе ветки деинсталлятора проверены живьём (2026-12-03)

| Сценарий | Профиль | Папка установки | Реестр | Процессы |
|---|---|---|---|---|
| **С галкой** | **удалён целиком** ✓ | снесена (после фикса лога) | удалён ✓ | погашены ✓ |
| **Без галки** | **выжил, 71 МБ** ✓ | снесена ✓ | удалён ✓ | погашены ✓ |

Оба прогона: установка → запуск → ~20 с → удаление. Тестовый стенд убран,
порты 4533/4540/8090 свободны, процессов нет.

---

## Что осталось — по приоритету

### 1. Баги и дизайн — следующая задача владельца

Он сказал: «потом и баги посмотрим, у дизайна может поменяем местами».
Ждать конкретного указания, не начинать самому.

### 2. Подпись установщика — решено НЕ делать

Владелец: «если покупать надо, то не надо». Заменено честной инструкцией
«Подробнее → Выполнить всё равно» в README и в описании релиза.
Аргумент, который стоит помнить: с 2026 даже EV/OV не дают мгновенного
доверия SmartScreen, пока не накопится репутация по хешу и издателю.

### 3. Разделение поставки — решено НЕ делать

Владелец: «хочется просто один установщик». Разделение окупается только при
частых обновлениях, а канала обновлений нет. Не возвращаться без его просьбы.

### 4. Хвосты, не блокирующие раздачу

- **Мастер первого запуска не спрашивает папку с музыкой.** `paths.library`
  попадает в `missing` только если папки нет, а её создают — значит поле не
  покажется никогда. Человек с готовой коллекцией не может указать её.
  **Решение владельца: не указывать, оставить как есть.**
- **Два разных дефолта библиотеки:** `lib.rs` пишет в `navidrome.toml` →
  `%USERPROFILE%\Music`, `tools/config.mjs` → `~/Music/MangoLibrary`.
  Спасает то, что `MangoLibrary` лежит внутри `Music`. Не замысел, а совпадение.
- **Нет кнопки «пересканировать библиотеку»** в интерфейсе — только неявная,
  при удалении трека. Watcher Navidrome подхватывает файлы сам, плюс
  `Schedule = "0 * * * *"`.
- Мобильный брейкпоинт — ниже 980px адаптива нет.
- Subsonic-отдача рекомендаций (1–2 дня) — даёт мобильные клиенты.
- `reason` в API для внешних клиентов (4–6 часов).
- Два разных MMR-лямбда: `rank.mjs:62` = 0.72 против
  `wave-catalog.mjs:604` = 0.75.
- Срез ffmpeg (−150 МБ): `bin/ffmpeg.exe` и `ffprobe.exe` по 101 МБ, полные
  сборки gyan.dev essentials. Нужны mp3/m4a/ogg. Проверить, что `decode_audio`
  в `embedder/server.py` и `--ffmpeg-location` в `tools/hub.mjs` не требуют
  выкинутых кодеков.

### 5. Автообновление

Теперь возможно: репозиторий есть, релизы есть. Нужен `tauri-plugin-updater`
+ `latest.json` + ключ подписи. Работает именно через GitHub Releases.

---

## Что НЕ делать

- **Не добавлять станции/полки по возрасту.** Решение владельца.
- **Не поднимать `YEAR_BONUS_MAX`** выше 0.02 и `AFFINITY_BOOST` выше 0.05.
- **Не делать год жёстким фильтром волны.** Фильтр — только у станции эр.
- **Не включать `YEAR_MIN_WEIGHT = 0`** в проде.
- **Не убирать счётчики в рейлах**, не трогать токены направления C
  (`--bg`, `--card`, `--accent`, `--accent-2`, `--txt`, `--txt-2`, `--txt-3`,
  `--line`).
- **Не передавать `heardDays: null`** как «снять фильтр»: `null` = исключить
  всю историю, снятие — это `0`.
- **Не сводить `/charts` и `/trending`**, не возвращать `/grow` как
  «продолжение очереди».
- **Не сбрасывать данные ради «чистого старта»** — веса считаются на чтении,
  сброс уничтожит невосстановимую историю и 4731 вектор.
- **Не перезаписывать существующие тестовые файлы.** Перед `write` в
  `tools/*.test.mjs` проверь `git log --oneline -1 -- <файл>`.
- **Не ставить torch в рабочий venv** — только в `embedder/.venv-gpu`.
- **Не коммитить `bin/`, `data/`, `navidrome.toml`, `ledger/`, `_tmp/`** —
  в `.gitignore`.
- **Не удалять профиль при обновлении** (`$UpdateMode = 1`) — хук это уже
  учитывает, не сломать.
- **Не понижать `SCHEMA_VERSION`** и не откатывать миграции — только вперёд.
- **Не считать `.tmp/` и `_tmp/` частью кода** — там одноразовые скрипты,
  за собой убирать.
- **Не публиковать в репозиторий ничего без `git grep` по всей истории.**

---

## Карта файлов

| Что | Файл |
|---|---|
| Весь UI | `web/src/mango/App2.tsx` (~3400 строк) |
| Стили и токены | `web/src/mango/tokens.css` |
| Клиент API | `web/src/api.ts` (~1090 строк) |
| Хаб (сервер) | `tools/hub-server.mjs` (~4600 строк, CRLF) |
| Ранжирование и профили | `tools/wave-catalog.mjs` |
| Веса событий, скипы, `buildWhy` | `tools/rank.mjs` |
| Судья волны | `tools/wave-eval.mjs` |
| Железо и рекомендации | `tools/hardware.mjs` |
| Засев каталога | `tools/first-run-seed.mjs` |
| Векторы каталога | `tools/catalog-embed.mjs` |
| Версия данных и миграции | `tools/schema.mjs` |
| pip и веса MuQ | `tools/py-bootstrap.mjs` |
| **Пути данных и перенос** | **`tools/config.mjs`** (`DATA_DIR`, `LEGACY_DATA_FILES`, `migrateLegacyDataDir`, `missingBits`) |
| **Плитки жанров** | **`tools/onboarding.mjs`** (`baseTags`, `tileMinCount`) |
| Сборка хаба в exe | `tools/build-hub-exe.mjs` |
| Сборка эмбеддера | `tools/build-embedder-exe.mjs` |
| Точка входа эмбеддера | `embedder/main.py`, `embedder/server.py` (`embed_threads()`) |
| Проверка установки | `tools/check-installed.mjs` |
| Конфиг установщика | `web/src-tauri/tauri.conf.json` |
| Хук деинсталлятора | `web/src-tauri/installer-hooks.nsh` |
| **Нативное приложение** | **`web/src-tauri/src/lib.rs`** (трей, Job Object, порт-замок, `log_path`) |
| Мастер первого запуска | `web/src/mango/Setup.tsx` |
| Настройки звука | `web/src/mango/HardwareSettings.tsx` |
| Тесты | `tools/*.test.mjs` (638), `embedder/test_server.py` (15) |
| Скриншоты | `docs/design-audit/` |

Данные: `data/catalog.db`, `data/artist-graph.json`, `data/listen.json`,
`data/history.json`, `data/library-vectors.json`, `data/seed-vectors.json`,
`data/dislikes.json`, `data/taste-onboarding.json`, `data/hardware.json`,
`data/config.json` (пароль Navidrome + `schemaVersion`).

Бинарники (не в git): `bin/ffmpeg.exe`, `bin/ffprobe.exe`, `bin/python/`,
`embedder/models/audio.onnx`, `.hf/` (веса MuQ), `embedder/.venv-gpu/`.

---

## Как проверить, что всё живо

```bash
cd /c/Users/bkmz214/Desktop/deep/musichub

node --test tools/*.test.mjs                       # 638, 0 fail
cd embedder && ./.venv/Scripts/python.exe -m pytest test_server.py -q
                                                   # 15, 0 fail
cd .. && node tools/wave-eval.mjs                  # медиана 57 из 4731
node tools/check-installed.mjs                     # раскладка как после установки
cd web && npm run build                            # tsc -b + vite
```

Сборка релиза:

```bash
export PATH="/c/Users/bkmz214/.cargo/bin:$PATH"
export TMP='C:\Users\bkmz214\Desktop\deep\musichub\_tmp\cargotmp' TEMP="$TMP"
node tools/build-hub-exe.mjs
node tools/build-embedder-exe.mjs
cd web && npx tauri build     # makensis жмёт 1.23 ГБ LZMA 10–15 минут — нормально
```

Живые эндпоинты (хаб на 4540):

```bash
curl -s http://127.0.0.1:4540/health
# {"ok":true,"schemaVersion":1,"schemaSupported":1,"error":""}
curl -s http://127.0.0.1:4540/seed
curl -s http://127.0.0.1:4540/onboarding/clusters
curl -s http://127.0.0.1:4540/hardware
curl -s 'http://127.0.0.1:4540/wave?limit=3&novelty=0&salt=0'
```

Проверка установщика (из `$TEMP`, иначе NSIS Error):

```bash
export MSYS2_ARG_CONV_EXCL="*"
cp "web/src-tauri/target/release/bundle/nsis/Mango Music_0.1.0_x64-setup.exe" "$TEMP/MangoSetup.exe"
cd "$TEMP" && ./MangoSetup.exe          # GUI, дальше клики владельца
```

**Стенд после проверки убирать**: приложение, хаб, эмбеддер, Navidrome,
`%LOCALAPPDATA%\MangoMusic`, `$TEMP\fin-inst`. Проверять все три порта
(4533, 4540, 8090) и `tasklist`.

Обновление релиза:

```bash
gh release upload v0.1.0 "web/src-tauri/target/release/bundle/nsis/Mango Music_0.1.0_x64-setup.exe#Mango-Music-0.1.0-x64-setup.exe" --clobber
```

---

## Грабли, на которые наступили в этом чате (новое)

### Git и публикация

- **`git filter-branch` в этой сборке git (2.56 niugit) падает** на путях MSYS:
  `fatal: not a git repository`. Рабочая замена —
  `git fast-export --all | <замена> | git fast-import --force`.
  Замена должна быть **той же длины**, иначе `data <n>` в потоке разъедется.
- **`git ls-remote` требует credential helper**: после `gh auth login` нужен
  `gh auth setup-git`, иначе `could not read Username for 'https://github.com'`.
- **Удаление из индекса не удаляет из истории.** Проверять
  `git grep <секрет> $(git rev-list --all)`.
- **Файл `CON` в корне проекта**: `git status` показывал `?? CON`, а чтение
  через bash вешалось навсегда — это устройство консоли Windows. Читать и
  удалять только через `pwsh` с префиксом `\\?\`:
  `[System.IO.File]::ReadAllBytes('\\?\C:\...\CON')`.
  Появился из-за `git ls-remote` без helper'а — тот писал приглашение в `CON`.

### Запуск GUI-процессов из песочницы

- **`Start-Process` из pwsh вешается** (команда не возвращает управление).
  Работает: запуск exe через `ops_bash` с `run_in_background`.
- **Установщик из папки проекта падает `NSIS Error`** (exit 2) — копировать
  в `$TEMP` и запускать оттуда.
- **Окна поднимать на передний план** через
  `ShowWindow(h, 9)` + `SetForegroundWindow(h)`.
- **Читать текст NSIS-диалога бесполезно** — `GetWindowText` по дочерним
  окнам отдаёт пустоту.

### Прочее

- **`cargo` не в PATH**: `export PATH="/c/Users/bkmz214/.cargo/bin:$PATH"`.
- **`cargo check` падает с MSVC `D8050`**, если `TMP`/`TEMP` в песочнице —
  лечится локальным `TMP='...\\_tmp\\cargotmp'`.
- **`taskkill //F //IM`** — двойные слэши MSYS ломают; писать `taskkill /F /IM`
  через `export MSYS2_ARG_CONV_EXCL="*"`.
- **Порт 4540 занят старым хабом** — `EADDRINUSE`, `/seed` отвечает старым
  кодом. Гасить по PID из `netstat`.
- **`hub-server.mjs` — CRLF, местами `\r\r\n`; `lib.rs` — CRLF.**
  Править байтами через скрипт, сохраняя `\r\n`, иначе точная строка не совпадёт.
- **Эмбеддер стартует с `state: idle`**, потом `ok`. Ждать, не ругаться.
- **Не мерить эмбеддер во время засева** — инференс под одним `_infer_lock`,
  probe-батчи встают в очередь с засевом, обе цифры портятся.
- **`fetch` (undici) рвёт длинные запросы по `headersTimeout` 300 с** — хаб
  ходит через `node:http` с дедлайном 15 минут.

---

## Что написать новому чату

Готовый текст для копирования:

```
Прочитай docs/DESIGN-NEXT-CHAT-18.md и docs/DESIGN-NEXT-CHAT-17.md.
Ничего не делай и не задавай вопросов о задаче — я сам скажу, с чего начать.

Дерево чистое, HEAD c012a05, 638 тестов проходят.
Приложение опубликовано: github.com/bkmz214/mango, релиз v0.1.0.
Обе ветки деинсталлятора проверены живьём.

Дальше по моему указанию.
```

Если хочет заняться багами и дизайном:

```
Смотрим баги и дизайн. Начни с того, что покажу я.
```
