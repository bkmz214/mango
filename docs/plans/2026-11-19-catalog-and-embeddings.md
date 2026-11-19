# Каталог и звуковые векторы — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Волна рекомендует треки, которых нет в библиотеке, из каталога в тысячи треков с настоящими аудио-векторами, а не из 49 локальных файлов.

**Architecture:** Отдельный SQLite-индекс `data/catalog.db` (`tracks` + `vectors`) наполняется метаданными из Deezer (превью 30 с, без ключа) и векторами из локального HTTP-сервиса эмбеддингов на 8090 (MuQ-MuLan через PyTorch, GPU). `/wave` читает каталог, когда он прогрет, и падает на текущий локальный `rankMix`, когда нет. Библиотека Navidrome остаётся кэшем офлайна и не участвует в рекомендациях.

**Tech Stack:** Node 26 (`node:sqlite`, `node:test`), Python 3.13 + PyTorch + MuQ-MuLan, существующий hub на 4540, Tauri-фронт без изменений в этой фазе.

**Spec:** `PLAN.md` (раздел «Движок рекомендаций»), `NOTES.md` (записи от 2026-11-18 18:00/20:00), решение из переписки: рекомендации = метаданные + векторы, воспроизведение = отдельный резолвер.

## Global Constraints

- Node ≥ 22.5 для `node:sqlite` (на машине 26.13.0), Python 3.13.7 в `.venv`, GPU RTX 5070 12 GB.
- Без новых npm-зависимостей в `tools/`: только стандартная библиотека Node.
- Все новые файлы — внутри `musichub`; ничего не писать в `D:\Music\library` из этой фазы.
- Hub не перезапускается автоматически: после правок `tools/*.mjs` перезапустить `node tools/hub-server.mjs`.
- Секретов в репозитории нет; токен Яндекса (`tools/.ym-token.json`) не коммитить.
- Модель эмбеддингов выбирается по замеру (Task 2), а не по вкусу; если MuQ-MuLan не встаёт на Windows — берём CLAP, если и он нет — план останавливается, а не подменяется суррогатом из 28 ручных признаков.

## Review Focus

- Пустой/битый кэш Deezer: `/wave` обязан отдать 200 и локальный микс, а не 500.
- Трек без превью (Deezer отдал `preview: ""`): не попадает в каталог как вектор-ноль; отбрасывается при сидинге.
- Превью > 30 c или битый mp3: эмбеддер возвращает ошибку по треку, пачка продолжается.
- Дубли `artist+title` с разными `deezer_id`: в каталоге остаётся один (по нормализованному ключу), иначе волна повторяет трек.
- Профиль вкуса из нуля событий: `/wave` не должен выдавать NaN-вектор и пустую очередь.

---

### Task 1: Страховочная сетка (git baseline + бэкап exe)

**Files:**
- Create: `.gitignore`
- Create: `BACKUP.md`

**Interfaces:**
- Produces: коммит-точка `v0-baseline`, в которую можно откатиться на любой фазе.

- [ ] **Step 1: Создать `.gitignore`**

Содержимое (ровно эти строки): `node_modules/`, `web/node_modules/`, `web/dist/`, `data/`, `data-test/`, `.tmp/`, `.venv/`, `nd3x/`, `web/src-tauri/target/`, `*.exe`, `*.bak`, `tools/.ym-token.json`.

- [ ] **Step 2: Инициализировать репозиторий и закоммитить baseline**

Run: `git init && git add -A && git commit -m "chore: baseline before catalog work" && git tag v0-baseline`
Expected: коммит создан, `git status --short` пуст, `git tag` показывает `v0-baseline`.

- [ ] **Step 3: Сохранить рабочую сборку**

Run: `cp MangoMusic.exe MangoMusic.v0-baseline.exe`
Expected: файл 9.6 МБ существует; строка про него и про `git tag v0-baseline` записана в `BACKUP.md`.

- [ ] **Step 4: Проверить, что откат работает**

Run: `git stash list; git log --oneline -1`
Expected: один коммит baseline, рабочее дерево чистое.

### Task 2: Замер модели эмбеддингов (решение до кода)

**Files:**
- Create: `embedder/requirements.txt`
- Create: `embedder/README.md`

**Interfaces:**
- Produces: имя модели и способ её запуска на этой машине — вход для Task 3.

- [ ] **Step 1: Создать venv эмбеддера и поставить MuQ-MuLan**

Run: `python -m venv embedder/.venv && embedder/.venv/Scripts/pip install torch --index-url https://download.pytorch.org/whl/cu128 && embedder/.venv/Scripts/pip install -r embedder/requirements.txt`
Expected: `torch.cuda.is_available()` → `True`, `torch.cuda.get_device_name(0)` содержит `RTX 5070`.

- [ ] **Step 2: Прогнать 30-секундное превью через модель и сохранить вектор**

Run: `embedder/.venv/Scripts/python embedder/bench.py --url <deezer_preview_mp3> --out .tmp/vec.json`
Expected: файл с массивом чисел; печатается размерность и время инференса.

- [ ] **Step 3: Решить модель и записать в README**

Правило выбора: MuQ-MuLan, если размерность ≥ 512 и один трек считается < 1 с на GPU. Иначе CLAP. Если ни одна не стартует — STOP и отчёт, суррогат не подставлять. В `embedder/README.md` записать: модель, размерность, время трека, объём весов, объём кэша.

- [ ] **Step 4: Commit**

Run: `git add embedder/requirements.txt embedder/bench.py embedder/README.md && git commit -m "feat(embedder): pin model and measure on local GPU"`

Требования к `bench.py` (единственный файл): аргументы `--url` и `--out`; скачивает mp3 через `urllib`, декодирует `torchaudio` (sample_rate из модели), считает эмбеддинг, пишет JSON `{"dim": N, "vec": [...], "seconds": S}`.

### Task 3: Сервис эмбеддингов `/embed`

**Files:**
- Create: `embedder/server.py`
- Test: `embedder/test_server.py`

**Interfaces:**
- Produces: `POST http://127.0.0.1:8090/embed` тело `{"url": "https://...mp3"}` → `200 {"dim": 512, "vec": [float...], "cached": bool}`; ошибка → `422 {"error": "..."}`. `GET /healthz` → `{"state": "ok|loading|error", "model": "..."}`.

- [ ] **Step 1: Написать падающий тест**

`embedder/test_server.py`, `test_embed_returns_vector_of_model_dim` — поднимает приложение через `fastapi.testclient.TestClient` с фейковой моделью (та же подмена, что в HomeMusic: модель → функция, возвращающая `[0.1]*512`), шлёт `{"url": "http://x/a.mp3"}`, ждёт `200` и `len(r.json()["vec"]) == 512`.

- [ ] **Step 2: Убедиться, что тест падает**

Run: `embedder/.venv/Scripts/python -m pytest embedder/test_server.py -q`
Expected: FAIL — `ModuleNotFoundError: server`.

- [ ] **Step 3: Реализовать `server.py`**

FastAPI-приложение: `POST /embed` (скачать url во временный файл с лимитом 8 МБ, вызвать модель, кэш по sha256 содержимого в `.tmp/embed-cache/`), `GET /healthz`. Модель выбирается через `EMBEDDER_MODEL` (по умолчанию из `README.md`), загружается лениво, `EMBEDDER_DEVICE=cuda|cpu`.

- [ ] **Step 4: Тест проходит**

Run: `embedder/.venv/Scripts/python -m pytest embedder/test_server.py -q`
Expected: PASS, 1 passed.

- [ ] **Step 5: Смоук на живом превью**

Run: `embedder/.venv/Scripts/python -m uvicorn server:app --port 8090` (в отдельном окне), затем `curl -s -X POST 127.0.0.1:8090/embed -H "Content-Type: application/json" -d '{"url":"<deezer_preview>"}'`
Expected: `200`, `dim` совпадает с README, второй вызов `cached: true`.

- [ ] **Step 6: Commit**

Run: `git add embedder/server.py embedder/test_server.py && git commit -m "feat(embedder): HTTP service with cache and health"`

### Task 4: Схема каталога

**Files:**
- Create: `tools/catalog.mjs`
- Test: `tools/catalog.test.mjs`

**Interfaces:**
- Produces: `openCatalog(path) -> db`; `upsertTrack(db, {deezer_id, artist, title, album, preview_url, popularity}) -> {id, inserted: bool}`; `normalizeKey(artist, title) -> string` (lowercase, `&`→`and`, вырезаны `feat./prod./remaster/version`, схлопнуты пробелы); `setVector(db, id, vec)`, `getVector(db, id) -> Float32Array|null`, `countWithVectors(db) -> number`.

- [ ] **Step 1: Написать падающий тест**

`tools/catalog.test.mjs` на `node:test`: `test('upsert is idempotent by normalized key')` — дважды апсертит `('A & B', 'Track (feat. C)')` и `('A and B', 'Track')`, ждёт `inserted: true` затем `false` и `count === 1`. Второй тест: `test('vector roundtrip')` — `setVector`/`getVector` даёт тот же массив, `countWithVectors` = 1.

- [ ] **Step 2: Тест падает**

Run: `node --test tools/catalog.test.mjs`
Expected: FAIL — модуль не найден.

- [ ] **Step 3: Реализовать `tools/catalog.mjs`**

`node:sqlite` `DatabaseSync`, файл из аргумента. Таблицы: `tracks(id INTEGER PRIMARY KEY, deezer_id TEXT UNIQUE, artist TEXT, title TEXT, album TEXT, preview_url TEXT, popularity INTEGER, key TEXT UNIQUE, added_at INTEGER)`, `vectors(track_id INTEGER PRIMARY KEY REFERENCES tracks(id), dim INTEGER, vec BLOB, model TEXT, created_at INTEGER)`. Вектор — `Float32Array` в BLOB. `PRAGMA journal_mode=WAL`.

- [ ] **Step 4: Тест проходит**

Run: `node --test tools/catalog.test.mjs`
Expected: PASS, 2 tests.

- [ ] **Step 5: Commit**

Run: `git add tools/catalog.mjs tools/catalog.test.mjs && git commit -m "feat(catalog): sqlite index with idempotent upsert and vector storage"`

### Task 5: Сидинг каталога из Deezer

**Files:**
- Create: `tools/catalog-seed.mjs`
- Test: `tools/catalog-seed.test.mjs`

**Interfaces:**
- Consumes: `upsertTrack`, `openCatalog` из Task 4.
- Produces: `searchSeeds(db, {queries: string[], perQuery: number}) -> {added, skipped}`; CLI `node tools/catalog-seed.mjs --queries seeds.txt --per-query 25 --limit 3000`.

- [ ] **Step 1: Написать падающий тест**

`test('tracks without preview are skipped')`: фейковый `fetchJson`, отдающий один трек с `preview: ""` и один с url → `added === 1`, в базе одна строка.

- [ ] **Step 2: Тест падает**

Run: `node --test tools/catalog-seed.test.mjs`
Expected: FAIL.

- [ ] **Step 3: Реализовать `catalog-seed.mjs`**

`https://api.deezer.com/search/track?q=&limit=50` без ключа, пауза 200 мс между запросами, ретрай 3× на 429/5xx. Строки `seeds.txt` (по одной на строку: артист или `артист - трек`), список начальных сидов — артисты из `data/listen.json` + 8 названий кластеров из локальных станций. Отбрасывать `preview === ""`, `duration < 30`, `readable === false`. Прогресс в stdout каждые 100 треков.

- [ ] **Step 4: Тест проходит, живой прогон**

Run: `node --test tools/catalog-seed.test.mjs` → PASS.
Run: `node tools/catalog-seed.mjs --queries seeds.txt --per-query 10 --limit 100` → в каталоге 100 строк, `count` растёт, ни одной пустой `preview_url`.

- [ ] **Step 5: Commit**

Run: `git add tools/catalog-seed.mjs tools/catalog-seed.test.mjs seeds.txt && git commit -m "feat(catalog): seed tracks from Deezer previews"`

### Task 6: Пакетное заполнение векторов

**Files:**
- Create: `tools/catalog-embed.mjs`
- Test: `tools/catalog-embed.test.mjs`

**Interfaces:**
- Consumes: `getVector`/`setVector`/`countWithVectors` (Task 4), `POST /embed` (Task 3).
- Produces: `embedMissing(db, {batch: number, concurrency: number}) -> {done, failed, remaining}`; CLI `node tools/catalog-embed.mjs --batch 50 --concurrency 2`.

- [ ] **Step 1: Написать падающий тест**

`test('embedMissing skips already embedded and survives 422')`: три трека, один уже с вектором, `embedFn` возвращает `{dim:512, vec:[...]}` для первого и бросает ошибку для второго → `done === 1`, `failed === 1`, `remaining === 0`.

- [ ] **Step 2: Тест падает**

Run: `node --test tools/catalog-embed.test.mjs`
Expected: FAIL.

- [ ] **Step 3: Реализовать `catalog-embed.mjs`**

Выбирает `tracks` без вектора лимитом `batch`, гоняет `concurrency` параллельных запросов, пишет вектор и `model` в БД, печатает `done/failed/remaining`, при `422` пишет `preview_url = NULL` (трек выпадает из волны, повторно не долбится).

- [ ] **Step 4: Тест проходит, живой прогон на 200 треках**

Run: `node --test tools/catalog-embed.test.mjs` → PASS.
Run: `node tools/catalog-embed.mjs --batch 50` → `remaining` убывает, ни одного зависшего процесса.

- [ ] **Step 5: Commit**

Run: `git add tools/catalog-embed.mjs tools/catalog-embed.test.mjs && git commit -m "feat(catalog): batch embed previews via local service"`

### Task 7: `/wave` читает каталог

**Files:**
- Modify: `tools/hub-server.mjs` (ветка `/wave`, рядом с текущим `rankMix`)
- Test: `tools/wave.test.mjs`

**Interfaces:**
- Consumes: `openCatalog`, `getVector`, `countWithVectors` (Task 4); профиль вкуса из существующего `data/listen.json`.
- Produces: `GET /wave?limit=20&seed=<trackId>` → `200 {tracks:[{id, artist, title, album, cover, preview, score, reason, source:"catalog|local"}], ready: bool, source: "catalog"|"local"}`. `seed` запускает радио от трека: вектор этого трека подменяет профиль вкуса.

- [ ] **Step 1: Написать падающий тест**

`test('wave falls back to local when catalog is empty')`: каталог с `countWithVectors === 0` → ответ `200`, `source === "local"`, `tracks.length > 0`.
`test('wave uses catalog and honours seed')`: 5 векторов, `seed` задан → `source === "catalog"`, первый трек с максимальным косинусом к вектору `seed`, `tracks` не содержит треков библиотеки.

- [ ] **Step 2: Тест падает**

Run: `node --test tools/wave.test.mjs`
Expected: FAIL.

- [ ] **Step 3: Реализовать ветку в `/wave`**

Правило: `countWithVectors(db) >= 500` И профиль не пуст → каталог; иначе существующий `rankMix`. Ранжирование: `0.75*cos(профиль, v) + 0.25*(1 - max cos к уже выбранным)` (MMR), ≤2 трека на артиста, минус прослушанное за 14 дней и дизлайки. `reason`: `похоже на твой вкус` / `новое для тебя` / `радио от трека`.

- [ ] **Step 4: Тесты проходят, смоук на живых данных**

Run: `node --test tools/wave.test.mjs` → PASS.
Run: `curl -s "127.0.0.1:4540/wave?limit=20"` → `source: "catalog"` при прогретом каталоге, 20 уникальных треков, обложки отдаются через `/img`.

- [ ] **Step 5: Проверить, что старое не сломалось**

Run: `npm --prefix web run build` (сборка проходит) и вручную: библиотека, поиск, плейлисты, EQ — без ошибок в консоли.
Expected: build `✓ built in`, UI работает как до фазы.

- [ ] **Step 6: Commit и тег**

Run: `git add -A && git commit -m "feat(wave): catalog-backed recommendations with local fallback" && git tag v1-catalog`

---

## После этой фазы

- Онбординг (плитки кластеров + поиск артистов + `seed`-радио) — отдельный план, `docs/plans/`, зависит от Task 7.
- Дизайн-проход — отдельный план: удалить `App.tsx` и 8 CSS-файлов, оставить `mango/tokens.css` единственным источником токенов.
- Если MuQ-MuLan не стартует на Windows — STOP после Task 2, а не замена модели на ручные признаки.
