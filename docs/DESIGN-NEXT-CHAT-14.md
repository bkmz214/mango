# Чат дизайна №14: установщик собран, осталась проверка

Этот файл — для агента в следующем чате. Прочитать целиком перед первым ответом.
Предыдущие: `docs/DESIGN-NEXT-CHAT-13.md`, `docs/DESIGN-NEXT-CHAT-12.md`,
`docs/AUDIT-2026-11-30.md`.

---

## Главное правило этого чата

**Владелец сам напишет, что делать. Не задавай ему вопросов о задаче.**

1. Прочитай этот файл и `docs/DESIGN-NEXT-CHAT-13.md`.
2. Дождись сообщения владельца. Он скажет, с чего начать.
3. Пока он не написал — ничего не меняй, не запускай сборку, не коммить.
4. Вопросы по делу (где файл, что значит поле) задавать можно. Вопросы
   «а что мне делать?» — нельзя.

---

## Состояние на 2026-12-01, 15:30

Ветка `master`, HEAD `7a479fd`, **дерево чистое**.

```
node --test tools/*.test.mjs     582 теста, 0 fail
cd embedder && ./.venv/Scripts/python.exe -m pytest test_server.py -q
                                 13 тестов, 0 fail
node tools/wave-eval.mjs         медиана 57 из 4731 (не менялась)
node tools/check-installed.mjs   раскладка «как после установки» — проходит
```

| Что | Значение |
|---|---|
| Установщик | `web/src-tauri/target/release/bundle/nsis/Mango Music_0.1.0_x64-setup.exe`, **1.22 ГБ** (собран 15:26) |
| Хаб | `build/mango-hub.exe`, 96 МБ, Node SEA |
| Эмбеддер | `build/embedder/mango-embedder/`, 104 МБ, ONNX без torch |
| Модель | `embedder/models/audio.onnx` + `.data`, 1.2 ГБ |

**Что уже работает (проверено живьём):** приложение ставится в
`%LOCALAPPDATA%\Mango Music` (NSIS currentUser), поднимает Navidrome, хаб и
эмбеддер без системных Node и Python, данные пишет в
`%LOCALAPPDATA%\MangoMusic\data`, пароль Navidrome генерирует сам, мастер
первого запуска ничего не спрашивает.

---

## Что сделано в чате №13

Пять коммитов, каждый откатывается отдельно.

| Коммит | Что |
|---|---|
| `88c64d6` | хаб в один exe: Node SEA + rolldown, `tools/build-hub-exe.mjs` |
| `0d93429` | эмбеддер в exe: PyInstaller на ONNX, без torch, `embedder/main.py` |
| `2d272fc` | фикс: torch не выбирается без весов в кэше HF |
| `d3b1475` | WIP: ресурсы в бандле, DATA_DIR, разделение ресурсов и данных |
| `7a479fd` | установщик: resources, пустая база Navidrome, мастер без пароля |

### Три поломки Navidrome, найденные и обойдённые

1. **На чистой базе Navidrome падает** на миграции
   `20241024125533_fix_sort_tags_collation_and_index.sql`:
   `drop table album` → `unable to open database file`. Проверено на 0.63.2 и
   0.65.0, на дисках C и D. При этом `node:sqlite` ту же операцию делает без
   ошибок. Причина не найдена — обход: в поставку едет готовая пустая база
   (`navidrome-seed.db`, собирается `tools/make-navidrome-seed.mjs`), миграции
   не запускаются вовсе.
2. **`[Dev] AutoCreateAdminPassword` в `navidrome.toml` игнорируется.** Пароль
   передаётся только через `ND_DEVAUTOCREATEADMINPASSWORD` при спавне.
3. **`navidrome.toml` создаётся в папке данных**, не рядом с exe.

### Разделение ресурсов и данных

- `config.mjs` → `DATA_DIR`. Дерево разработчика → `<корень>/data`,
  установленное приложение → `%LOCALAPPDATA%\MangoMusic\data`.
  `MANGO_DATA_DIR` переопределяет.
- `lib.rs` → `is_dev_tree()` (наличие `tools/hub-server.mjs`) отличает дерево
  от установки. `data_dir()`, `project_dir()`, `service_log` и папка WebView2
  больше не пишут рядом с exe.

---

## Что осталось — по приоритету

### 1. Прогнать собранный установщик целиком (главное)

`tools/check-installed.mjs` проверяет **раскладку**, но не сам NSIS-инсталлятор.
Нужно:

```bash
# тихая установка в отдельную папку
"web/src-tauri/target/release/bundle/nsis/Mango Music_0.1.0_x64-setup.exe" \
  /S /D=C:\Users\bkmz214\Desktop\deep\musichub\_tmp\installed
```

Затем запустить оттуда `Mango Music.exe` и убедиться: окно открылось, волна
играет, библиотека видна. **Проверить, что установщик не создал `data/` рядом
с exe** и что `%LOCALAPPDATA%\MangoMusic\data` появилась.

Если `/S /D=` не сработает (в чате №13 возвращал код 2), попробовать:
- запустить инсталлятор вручную (владелец кликает);
- или распаковать: `7z x "Mango Music_0.1.0_x64-setup.exe" -o<папка>`.

### 2. Проверить на «чистой машине»

Самый честный тест — виртуалка или другой ПК без Node/Python/репозитория.
Минимум: переименовать `C:\Program Files\nodejs` и `C:\Python313` на время
прогона, чтобы приложение их не нашло.

### 3. Срез ffmpeg (необязательно, −150 МБ)

`bin/ffmpeg.exe` и `ffprobe.exe` — по 101 МБ, полные сборки со всеми кодеками.
Нужны mp3/m4a/ogg. Минимальная сборка даст ~25 МБ каждый. Проверить, что
`decode_audio` в `embedder/server.py` и скачивание в `tools/hub.mjs` не
требуют выкинутых кодеков.

### 4. Обновить `MangoMusic.exe` в корне

Сейчас там exe от 21.11 (отстал на 129 коммитов). После проверки установщика
скопировать свежий: `web/src-tauri/target/release/mango-music.exe`.

---

## Грабли, на которые уже наступали

- **`makensis` жмёт 1.7 ГБ LZMA 10–20 минут.** Это нормально, не «зависло».
- **Ошибка 1224 при сборке** — запущенный `mango-music.exe` держит файл.
  Гасить `mango-music.exe`, `mango-hub.exe`, `mango-embedder.exe`, `navidrome.exe`.
- **`[Dev]` в TOML не работает** для пароля — только env.
- **`node:sqlite` FTS-таблицы контентные**: `DELETE` падает, надо `DROP`+`CREATE`.
- **Порт 4540** — старый хаб отвечает старым кодом. Гасить перед проверкой.
- **`process.cwd()` в `hub-server.mjs`** больше нет: всё через `DATA_DIR` и `ROOT`.
- **Эмбеддер стартует с `state: idle`**, потом `ok`. Ждать, не ругаться.
- **`edit` в `lib.rs`**: файл CRLF, 631 строка. Правки через node-скрипт
  построчно, потом проверить `lone lf == 0`.

---

## Проверка, что песочница не мешает

В чате №13 выяснилось: **DSH-песочница не даёт SEA-exe писать вне рабочей
папки** (`EPERM` на `C:\Users\...\Music`), хотя обычный `node` туда пишет.
Это ограничение среды агента, не приложения. Если снова увидишь `EPERM` при
создании папки — проверь тем же способом: минимальный SEA-exe против `node`.

Обход уже в коде: `defaultLibrary()` откатывается в
`%LOCALAPPDATA%/MangoMusic/library`, если `~/Music/MangoLibrary` не создаётся.

---

## Карта новых файлов

| Что | Файл |
|---|---|
| Сборка хаба в exe | `tools/build-hub-exe.mjs` (+ `.test.mjs`) |
| Сборка эмбеддера | `tools/build-embedder-exe.mjs` (+ `.test.mjs`) |
| Точка входа эмбеддера | `embedder/main.py` |
| Шаблон пустой базы | `tools/make-navidrome-seed.mjs` (+ `.test.mjs`) |
| Проверка установки | `tools/check-installed.mjs` |
| Скачивание колёс (pip виснет) | `tools/fetch-wheels.mjs` |
| Конфиг установщика | `web/src-tauri/tauri.conf.json` |
| Мастер | `web/src/mango/Setup.tsx` |

---

## Что написать новому чату

Готовый текст для копирования:

```
Прочитай docs/DESIGN-NEXT-CHAT-14.md и docs/DESIGN-NEXT-CHAT-13.md.
Ничего не делай и не задавай вопросов о задаче — я сам скажу, с чего начать.

Дерево чистое, HEAD 7a479fd, 582 теста проходят.
Установщик собран: web/src-tauri/target/release/bundle/nsis/Mango Music_0.1.0_x64-setup.exe

Дальше по моему указанию.
```

Если хочет сразу проверку установщика, добавить:

```
Прогони установщик целиком: тихая установка в отдельную папку, запуск
оттуда, проверка что данные ушли в %LOCALAPPDATA% и рядом с exe ничего
не создалось. Потом покажи, что волна играет.
```
