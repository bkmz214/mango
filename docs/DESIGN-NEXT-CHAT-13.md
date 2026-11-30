# Чат дизайна №13: установщик, который просто работает

Этот файл — для агента в следующем чате. Прочитать целиком перед первым ответом.
Предыдущий — `docs/DESIGN-NEXT-CHAT-12.md`, плюс `docs/AUDIT-2026-11-30.md`.

---

## Главное правило этого чата

**Владелец сам напишет, что делать. Не задавай ему вопросов о задаче.**

1. Прочитай этот файл, `docs/DESIGN-NEXT-CHAT-12.md` и `docs/AUDIT-2026-11-30.md`.
2. Дождись сообщения владельца. Он скажет, с чего начать.
3. Пока он не написал — ничего не меняй в `web/src/**`, не запускай сборку,
   не коммить, не предлагай «а давайте ещё вот это».
4. Вопросы по делу (где файл, что значит поле) задавать можно. Вопросы
   «а что мне делать?» — нельзя.
5. После его указания — короткий план, и сразу делать.

---

## Ledger: что в работе

```bash
B="C:/Users/bkmz214/.dsh/profiles/desktop/node_modules/dsh-task-ledger/skill/scripts/bin/ledger-windows-amd64.exe"
"$B" list --repo "C:/Users/bkmz214/Desktop/deep/musichub"
```

Три задачи: `live-wave`, `20261128-1328-dac9-ui`, `taste-profile-fixes`.
Логи — `ledger/worklog/202611/`. Значимое изменение:
`"$B" log --id <id> --note "файл: что сделано"`.

---

## Состояние на 2026-12-01, 01:30

Ветка `master`, HEAD `c71e2aa`, **дерево чистое, всё закоммичено**.

```
node --test tools/*.test.mjs   564 теста, 0 fail
cd web && npm run build        tsc -b + vite, ~391 КБ js
node tools/wave-eval.mjs       медиана 57 из 4731 (топ-1%, lift 20x)
node tools/fetch-runtime.mjs --check
```

| Что | Значение |
|---|---|
| Треков в каталоге | 4731 (все с векторами) |
| `data/` | 195 МБ |
| `embedder/.venv` | 5.1 ГБ (из них torch 4.2 ГБ) |
| `bin/` (ffmpeg + Python) | 247 МБ, в `.gitignore` |
| Медиана судьи | 57 из 4731 |

Профиль слушателя: RL Grime, DJ XS, Astxr, Radera, Virtuals, PLAYA SSK,
slxughter, VELER. Хардстайл/хардтекк/фо́нк.

---

## Что сделано в чате №12 (не переделывать)

Двенадцать коммитов, каждый откатывается отдельно.

| Коммит | Что |
|---|---|
| `bcc1bef` | детект железа, карточки установки, плашка апгрейда, отчёт аудита |
| `c6d45d2` | два P0 ранжирования: prior в мультипрофиле, `excludeIds` без профиля |
| `1411339` | ошибка ≠ пустота (HTTP-статус, три состояния, «Повторить»), P0 лайка |
| `51c8022` | torch ставится в `.venv-gpu`, рабочий venv не мутирует |
| `c391fed` | перерисовки 4 раза в секунду, залипший verBusy, мёртвый `/ym-stop` |
| `08b61fd` | засев каталога на первом запуске (было 150 треков и 13 дней) |
| `02f3ec9` | засев только на пустом каталоге, карточка не висит нулём |
| `8ddab5f` | пароль Navidrome обязателен, прогресс установки по байтам |
| `191ffd2` | ffmpeg и Python с yt-dlp в `bin/`, `tools/fetch-runtime.mjs` |
| `6459f12` | быстрый режим удаляется, torch не едет в поставке |
| `c732fda` | поля ffmpeg/Python только если их реально нет |
| `c71e2aa` | докачка комплекта — как ремонт, не как основной путь |

**Два P0 ранжирования закрыты и проверены:** до правки выдача с
`taste-onboarding.json` и без него была идентичной; после — отличается
(overlap 5 из 12).

**Установка torch изолирована:** `--target` во временную папку, проверка
`import torch`, только потом переименование. Замер: 191 запись в рабочем
venv, изменено 0.

**Найдены и починены два бага, ломавших засев у живого человека:**
`EMBED_URL` ниже роутов (temporal dead zone) и `markPlayback()` в `/search`
(каждый поиск ставил эмбеддер на паузу, засев висел вечно).

---

## ГЛАВНОЕ: нормального установщика нет

Это то, ради чего этот чат. Сейчас собранный `MangoMusic.exe` — не
инсталлятор, а ярлык на дерево разработчика.

`web/src-tauri/src/lib.rs:42` — папка проекта ищется подъёмом вверх до
`navidrome.toml`:

```rust
let mut d = std::env::current_exe().ok()?.parent()?.to_path_buf();
for _ in 0..8 {
    if d.join("navidrome.toml").is_file() { return Some(d); }
    d = d.parent()?.to_path_buf();
}
```

`lib.rs:171` — хаб запускается **системным** Node:

```rust
let mut cmd = std::process::Command::new("node");
cmd.arg(&script).current_dir(&dir);
```

То есть у друга должно быть: скопированное дерево репозитория, **Node.js**,
`embedder/.venv` на 5.1 ГБ (или onnx-набор). В `tauri.conf.json` секции
`resources` нет — в установщик не попадает ничего, кроме exe и фронта.

### Что должно ехать внутрь

| Компонент | Размер | Сейчас |
|---|---|---|
| ffmpeg + ffprobe | 201 МБ | в `bin/`, в установщик не входит |
| Python embeddable + yt-dlp | 46 МБ | то же |
| Node runtime | ~80 МБ | **не входит, нужен системный** |
| venv без torch | ≈0.9 ГБ по факту (5.1 − 4.2) | не входит |
| navidrome.exe | 71 МБ | качается отдельно (`fetch-navidrome.mjs`) |
| модель ONNX | 1.2 ГБ | в `embedder/models/`, в `.gitignore` |

Итого ≈2 ГБ без модели. Для приложения с локальным анализом звука это
нормально.

### Порядок работ (предложение, решать владельцу)

1. **Хаб в один exe** — Node SEA (`node --experimental-sea-config`) или
   `pkg`/`nexe`. Тогда Node у друга не нужен, а `tools/` не надо таскать
   деревом. Проверять: exe стартует, `/health` отвечает, `/wave` отдаёт треки.
2. **Эмбеддер в один exe** — PyInstaller на onnx-пути (без torch).
   Обязательно проверить, что `onnxruntime` и `ffmpeg` находятся внутри
   бандла, а `EMBEDDER_ONNX` указывает на модель рядом с exe.
3. **`resources` в `tauri.conf.json`** — ffmpeg, Python, navidrome, модель,
   exe хаба. Плюс `project_dir()` переписать: сейчас он ищет `navidrome.toml`
   вверх по дереву, а в установленном приложении искать надо рядом с exe и в
   `%LOCALAPPDATA%\MangoMusic`.
4. **Докачку оставить только как ремонт** — уже есть (`/runtime`,
   `tools/fetch-runtime.mjs`). Основной путь — файлы из установщика.

Пункты 1–2 — это и есть «просто работает». Без них библиотеки бесполезны.

---

## Что осталось из аудита 30.11 (не блокирует установщик)

1. **Мобильный брейкпоинт** — ниже 980px адаптива нет вообще. Самый узкий
   `@media` — 1080px, `body{overflow:hidden}` обрезает футер без прокрутки.
2. **Subsonic-отдача рекомендаций** (1–2 дня) — даёт мобильный клиент
   бесплатно: Symfonium/Feishin/Finamp. Сейчас мы для них невидимы.
3. **`reason` в API для внешних клиентов** (4–6 часов) — объяснение «почему
   этот трек» есть только внутри своего UI, а это наше единственное
   преимущество перед AudioMuse/Navidrome.
4. **Два разных MMR-лямбда** — `rank.mjs:62` = 0.72 против
   `wave-catalog.mjs:604` = 0.75. `Math.random()` в волне ломает обещание
   воспроизводимости при дефолтной новизне 0.3.
5. **`saveLibVectors` пишет 1.6 МБ синхронно** на каждый вектор — дебаунс 2–5 с.
6. **Хвосты:** `/grow` и `localCount` недостижимы из UI, полка «Микс недели»
   читает мёртвый `features.json`, `Station.color` фронт читает, хаб не отдаёт.

---

## Что НЕ делать

- **Не добавлять станции/полки по возрасту.** Решение владельца.
- **Не поднимать `YEAR_BONUS_MAX`** выше 0.02 и `AFFINITY_BOOST` выше 0.05.
- **Не делать год жёстким фильтром волны.** Фильтр — только у станции эр.
- **Не включать `YEAR_MIN_WEIGHT = 0`** в проде. Это флаг для проверок.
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
- **Не играть звук в CDP-прогонах** (владельца это раздражает; `--mute-audio`).
- **Не ставить torch в рабочий venv** — только в `embedder/.venv-gpu`.
- **Не предлагать GPU-режим без проверки VRAM.** Порог 4 ГБ, ниже — не
  рендерить блок вовсе.
- **Не качать 250 МБ без нужды.** `downloadPlan()` пуст, если в системе есть
  пригодное — это проверено тестом.
- **Не коммитить `bin/` и `data/`** — в `.gitignore`.

---

## Как запустить и посмотреть

```bash
cd /c/Users/bkmz214/Desktop/deep/musichub

# 0. Эмбеддер (нужен для /grow, /trending, засева)
HF_HOME="C:/Users/bkmz214/Desktop/deep/musichub/.hf" HF_HUB_OFFLINE=1 \
  "./embedder/.venv/Scripts/python.exe" -u -m uvicorn server:app \
  --app-dir embedder --host 127.0.0.1 --port 8090

# 1. Navidrome
"C:/Users/bkmz214/AppData/Local/MangoMusic/runtime/navidrome.exe" --configfile navidrome.toml

# 2. хаб
node tools/hub-server.mjs

# 3. фронт
cd web && npm run dev -- --port 5199
```

Порты: хаб `4540`, Navidrome `4533`, dev-фронт `5199`, эмбеддер `8090`, CDP `9333`.

**Перед запуском хаба проверь, что порт свободен** — старый процесс держит
4540 и отвечает старым кодом:

```bash
node -e "const{execSync}=require('child_process');try{const o=execSync('netstat -ano | findstr :4540',{shell:'cmd.exe'}).toString();const pids=[...new Set(o.split('\n').filter(l=>l.includes('LISTENING')).map(l=>l.trim().split(/\s+/).pop()))];for(const p of pids){execSync('taskkill /PID '+p+' /F',{shell:'cmd.exe'});console.log('killed '+p)}}catch(e){console.log('free')}"
```

**Хаб не отдаёт фронт**: `curl http://127.0.0.1:4540/` → `{"error":"not found"}`.
Смотреть только через dev-сервер 5199.

**Стенд после проверки убирать**: dev-сервер, headless-браузер, Navidrome,
хаб, эмбеддер. Проверять все пять портов.

**`data/config.json` содержит пароль Navidrome.** Перед тестом мастера первого
запуска делать копию и возвращать её. Проверенный приём: очистить
`navidrome.password`, поднять хаб, снять скрин, вернуть из бэкапа.

**`data/dislikes.json` — это данные владельца.** После тестов восстанавливать.

---

## Как проверять

1. `cd web && npm run build` — обязательно, `tsc -b` ловит типы.
2. `node --test tools/*.test.mjs` — **564 теста**.
3. `node tools/wave-eval.mjs` — замер вкуса. Правка, которая не двигает
   число, коммита не стоит.
4. `cd embedder && ../embedder/.venv/Scripts/python.exe -m pytest test_server.py -q`
   — 8 тестов, включая ленивость: `server.py` импортируется при полностью
   заблокированных torch/muq/transformers.
5. Живые эндпоинты:

```bash
curl -s 'http://127.0.0.1:4540/wave?limit=12&novelty=0&salt=0'  # волна
curl -s 'http://127.0.0.1:4540/stations'                        # станции
curl -s 'http://127.0.0.1:4540/hardware'                        # железо
curl -s 'http://127.0.0.1:4540/runtime'                         # комплект
curl -s 'http://127.0.0.1:4540/seed'                            # засев каталога
```

**Выдача детерминирована** при `novelty=0&salt=0` — можно сравнивать списки
до/после правки.

### CDP-прогон: обязательно без звука

```bash
CH="/c/Users/bkmz214/AppData/Local/ms-playwright/chromium_headless_shell-1254/chrome-headless-shell-win64/chrome-headless-shell.exe"
"$CH" --headless --no-sandbox --disable-gpu --mute-audio \
  --autoplay-policy=user-gesture-required --hide-scrollbars \
  --window-size=1440,900 --remote-debugging-port=9333 \
  --user-data-dir="C:/Users/bkmz214/AppData/Local/Temp/cdp-profile13" about:blank
```

И вдобавок глушить `<audio>` из скрипта:
```js
document.querySelectorAll('audio').forEach(a => { a.muted = true; a.pause() })
```

**Скриншот «полного экрана»** = `Emulation.setDeviceMetricsOverride` с высотой
по `scrollHeight` + `Page.captureScreenshot({captureBeyondViewport:true})`.
Скрин без запуска приложения получить нельзя — это не макет.

**Правила проверки, выведенные кровью:**

- **Волна не собирается сама при заходе.** Пустой hero — норма.
- **Ждать анимации** 1.5–2 с, лучше — появления элемента в цикле.
- **Проверять факт на сервере, а не плашку в UI.**
- **Синтетический `.click()` не передаёт координаты** — только
  `Input.dispatchMouseEvent`. Но `button.click()` из `Runtime.evaluate`
  работает для проверки «кнопка disabled / ожила».
- **Карточки станций** — `.st-card`. Счётчики рейлов — `.rail-head` →
  `.rail-more`. Попап «почему» — `.why-pop`, строки `.why-row`.
- **Эмбеддер отвечает 503, когда на паузе.** В фоновых вызовах нужен
  `POST /resume` перед `/embed`.
- **`/search` больше НЕ ставит паузу** — это был баг, починен в `08b61fd`.

---

## Грабли, на которые уже наступали

- **`hub-server.mjs` — CRLF**, `web/src/*` и `tools/*.mjs` — LF. В файле есть
  ~100 одиночных LF, которые были и в HEAD. Правка через шаблонные строки с
  `\n` добавляет новые одиночные LF и раздувает дифф. Правильно: после правки
  прогнать выравнивание — сравнить с `git show HEAD:tools/hub-server.mjs`,
  строки, которых не было в HEAD, дополнить `\r`. Готовый скрипт был в
  `_tmp/fix-eol.mjs` (удалён, но приём описан выше).
- **Бэктики и `$` внутри bash `node -e "..."`** съедаются шеллом. Скрипт
  правки писать файлом и запускать `node _tmp/patch.mjs`.
- **`_tmp/` в `.gitignore`, но `git add -A` всё равно тащит** — проверять
  `git status` перед коммитом.
- **`better-sqlite3` не установлен.** Используй `node:sqlite`.
- **`rmSync` временной папки с открытой базой падает `EPERM`.** Сначала
  `db.close?.()`, потом удалять.
- **`limit: 400` в `rankCatalog` — O(N·limit²)** на MMR. Для замеров 50–120.
- **Deezer без `User-Agent` флапает.** Расширенный синтаксис
  `artist:"X" track:"Y"` молча отдаёт 0.
- **`data/` в `.gitignore`.** Прогон меняет каталог необратимо.
- **vite держит файлы** — `edit` падает с `EIO`, пока dev-сервер запущен.
  Гасить vite перед правкой `web/src/**`.
- **`edit` в больших файлах**: сначала `read` нужного окна, потом правка.
  `E_STALE_ANCHOR` лечится повторным `read`.
- **`patchelf`/`objcopy` на Node SEA** — на Windows нужен `postject`,
  проверять, что после инъекции exe запускается без `node`.
- **PyInstaller и onnxruntime**: `--collect-all onnxruntime` иначе DLL не
  попадут в бандл. Проверять на ЧИСТОЙ машине или после `PATH`-очистки.

---

## Карта файлов

| Что | Файл |
|---|---|
| Весь UI | `web/src/mango/App2.tsx` (~3400 строк) |
| Стили и токены | `web/src/mango/tokens.css` |
| Клиент API | `web/src/api.ts` (~1080 строк) |
| Хаб (сервер) | `tools/hub-server.mjs` (~4400 строк, CRLF) |
| Ранжирование и профили | `tools/wave-catalog.mjs` |
| Веса событий, скипы, `buildWhy` | `tools/rank.mjs` |
| Судья волны | `tools/wave-eval.mjs` |
| Железо и рекомендации | `tools/hardware.mjs` |
| **Комплект бинарников** | **`tools/fetch-runtime.mjs`** |
| **Засев каталога** | **`tools/first-run-seed.mjs`** |
| **Сборка таури** | **`web/src-tauri/src/lib.rs`, `tauri.conf.json`** |
| Мастер первого запуска | `web/src/mango/Setup.tsx` |
| Настройки звука | `web/src/mango/HardwareSettings.tsx` |
| Тесты | `tools/*.test.mjs` (564), `embedder/test_server.py` (8) |
| Скриншоты | `docs/design-audit/` |

Данные: `data/catalog.db`, `data/artist-graph.json`, `data/listen.json`,
`data/history.json`, `data/library-vectors.json`, `data/seed-vectors.json`,
`data/dislikes.json`, `data/taste-onboarding.json`, `data/hardware.json`,
`data/config.json` (пароль Navidrome).

Бинарники (не в git): `bin/ffmpeg.exe`, `bin/ffprobe.exe`, `bin/python/`,
`embedder/models/audio.onnx`, `embedder/.venv-gpu/`.

---

## Хвосты

- **Remote у репозитория нет** — только локальный `master`. Push невозможен.
- **`MangoMusic.exe` от 21.11** — внутри `index-GfVQrgy7.js`, отстал на 129
  коммитов. Пересобирать после правок UI; в этом чате вообще не пересобирали.
- **`bin/` не в git** — на новой машине сначала `node tools/fetch-runtime.mjs`.
- **`embedder/models/` не в git** (1.2 ГБ) — модель в поставке, но в git нет.
- **763 артиста без узла в графе**, **719 треков без года** — пределы источников.
- **Плашка апгрейда** проверяется при загрузке страницы, не по таймеру.
- **`clips`/`threads` из рекомендации** только показываются, к эмбеддеру не
  применяются.

---

## Первый вопрос новому чату

Спросить один раз, до всякой работы: **что делаем со сборкой.** Три варианта,
владелец решает:

1. **`resources` в `tauri.conf.json`** — ffmpeg, Python и navidrome едут внутри
   установщика (+250 МБ к размеру). Самый короткий путь к «поставил и работает»,
   но Node и venv всё равно остаются снаружи.
2. **Пункты 1–3 из порядка работ** — хаб в exe, эмбеддер в exe, потом ресурсы.
   Полноценный установщик, но это дни, а не часы.
3. **Только замер** — прикинуть размер и сроки, ничего не меняя.

---

## Что написать новому чату

Готовый текст для копирования:

```
Прочитай docs/DESIGN-NEXT-CHAT-13.md, docs/DESIGN-NEXT-CHAT-12.md
и docs/AUDIT-2026-11-30.md. Ничего не делай и не задавай вопросов
о задаче — я сам скажу, с чего начать.

Дерево чистое, HEAD c71e2aa, 564 теста проходят.

Дальше по моему указанию.
```

Если хочет сразу про установщик, добавить:

```
Делаем установщик. Сначала пункт 1: ffmpeg, Python и navidrome должны
ехать внутри установщика через resources в tauri.conf.json. Покажи, что
именно попадёт в бандл и сколько он будет весить. Качать при установке
ничего не должен.
```

Или, если хочет полноценно:

```
Делаем установщик по-настоящему: хаб в один exe (Node SEA), эмбеддер
в один exe (PyInstaller на onnx-пути, без torch), потом resources
в tauri.conf.json. Начни с хаба: собери exe и покажи, что /health
и /wave отвечают без системного Node.
```

---

## Чем закончился чат №12 (коротко для владельца)

Начали с доработки докачки библиотек, но владелец справедливо заметил:
библиотеки должны ехать **в установщике**, а не качаться. Докачка осталась
как ремонт (файл побился, антивирус съел) — она работает и покрыта тестами.

При проверке выяснилось главное: **установщика как такового нет.** Собранный
`MangoMusic.exe` ищет папку проекта вверх по дереву и запускает хаб системным
`node`. У друга должно быть дерево репозитория и установленный Node.js. Это и
есть задача следующего чата.
