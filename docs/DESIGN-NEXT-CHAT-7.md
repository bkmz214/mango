# Чат дизайна №7: коммит, чистка хвостов, следующий слой

Этот файл — для агента в следующем чате. Читать целиком перед первым ответом.

---

## Главное правило этого чата

**Первое сообщение — только вопросы. Ноль правок.**

1. Прочитай этот файл.
2. **Не** правь `web/src/**`, **не** запускай `npm run build`, **не** коммить.
3. Задай **один** вопрос. Дождись ответа. Потом следующий. Максимум три.
4. После ответов — короткий план. Жди «делай».
5. Только после «делай» — код.

---

## Состояние на 2026-11-29, 17:00

Ветка `master`. Последний коммит — `96fc15c docs: инструкция для чата №6`.

**Рабочее дерево ГРЯЗНОЕ: 26 файлов не закоммичены.** Это работа чата №6, она
проверена, но живёт только на диске. Первая задача нового чата — разложить её
на коммиты (см. «Задача этого чата», часть 0).

| Изменено | Новые файлы |
|---|---|
| `tools/catalog.mjs` | `tools/taste-seeds.mjs` + тест |
| `tools/grow-sources.mjs` | `tools/wave-ladder.mjs` + тест |
| `tools/hub-server.mjs` | `tools/trending.mjs` + тест |
| `tools/vector-cache.mjs` | `tools/lang.mjs` + тест |
| `tools/wave-catalog.mjs` | `tools/trend-store.test.mjs` |
| `web/src/api.ts` | `tools/trend-boost.test.mjs` |
| `web/src/mango/App2.tsx` | `tools/translit.test.mjs` |
| `web/src/mango/tokens.css` | `docs/design-audit/after-90…96.png` (7 шт.) |

**Проверки, которые должны проходить:**

```bash
cd web && npm run build          # tsc -b + vite, ~1 с
cd .. && node --test tools/*.test.mjs   # 370 тестов, 0 fail
```

**Данные:** `data/catalog.db` — 4854 трека, 4854 с векторами (без векторов 0),
130 с живым `trend_rank`.

---

## Что уже работает (не переделывать)

### Из чатов №5–6

- **Волна не кончается**: за 3 трека до конца догрузка тем же источником.
- **Затравка волны** переживает заход в приложение (`localStorage` → `mango.waveSeed`).
- **Скип отменяется возвратом** (`cancelSkips` в `rank.mjs`).
- **`heardIds` решает по последнему событию трека**, а не по любому.
- **Соль** (`?salt=`) сдвигает окно по рангу.
- **Доля направления — по чистому сигналу**, не по модулю (баг чата №5, не возвращать).

### Сделано в чате №6

**1. `/grow` берёт сигналы, а не только историю** — `tools/taste-seeds.mjs`
- Поиски (`data/searches.json`), артисты из плейлистов, лайки, онбординг, история.
- Веса: `SEED_WEIGHTS = { search: 3, playlist: 2, like: 2, onboarding: 3, history: 1 }`.
- Дедуп по нормализованному имени, имя для показа — самое полное написание.
- Если artist-поиск пуст и сигнал «осмысленный» (search/playlist) — фолбэк на
  треки по тексту запроса (`growTracksByText`). Для истории и онбординга фолбэк
  **выключен намеренно**: он давал мусор (`infinitygrain` → мультсериал
  «Infinity Train» в каталоге).
- Кап **150 строк за прогон** (`GROW_CAP`), считается по `GROW.rows` (вставки),
  а не по векторам — иначе без эмбеддера кап не работал.

**2. Лестница деградации волны** — `tools/wave-ladder.mjs`
- `waveAttempts(scope)` → шаги: профиль → фильтр услышанного 14→7→0 →
  без профиля (`rankCatalog(profile:null)`) → локальная библиотека → сообщение.
- Для `own` первым идёт библиотека, для `new` — «ничего не повторять».
- `/wave` отдаёт `degraded: {step, label}` либо `error` с советом.
- Фронт показывает пометку в `hero-kicker` (класс `.kicker-deg`).

**3. Тренды «популярно сейчас»** — `tools/trending.mjs`
- Чарты Apple RU+KZ (русское) + US+GB (мировое), слияние в один список.
- Трек из двух чартов весит больше, чем топ-1 в одном. `TREND_TTL_DAYS = 7`.
- Хаб: `refreshTrending` → `trend_rank`/`trend_at` в каталоге, превью и вектор.
- Автообновление раз в 6 часов (`autoTrendTick`), отдельно от `/grow`.
- Эндпоинты: `GET /trending`, `POST /trending?regions=ru,kz,us,gb`.
- В волне — **аддитивная добавка +0.05** (`TREND_BOOST`), не отдельная выдача.
- Фронт: пометка **«в топе»** в списке «Дальше в волне» (`.trend-tag`).

**4. Язык** — `tools/lang.mjs`
- Определение по алфавиту: ru, ko, ja, zh, el, ar, he, th, hi — точно.
- Латиница: подсказки по диакритике (de/fr/es/pt/pl/tr), иначе `en`.
- **Формула: дефицит относительно каталога, а не равномерности.**
  `дефицит = доля_в_профиле / доля_в_каталоге`, множитель `min(1.15, дефицит^0.3)`,
  только если дефицит > 1.05 (`LANG_DEAD_ZONE`).
- **Только поднимает, никогда не штрафует.** Аддитивная добавка, не умножение
  (косинус бывает отрицательным — умножение сработало бы как наказание).
  Потолок `LANG_BONUS_MAX = 0.02` при шаге между соседями ~0.002.
- Замер: русскоязычный слушатель 1/24 → 15/24 русских; меломан не меняется.
- `/wave` отдаёт `langs: [{lang, label, share}]`.

---

## Задача этого чата

### Часть 0. Закоммитить работу чата №6 (сначала, до всего остального)

26 файлов, разложить на **три коммита**, чтобы откатывались по отдельности:

1. `feat(taste): /grow по поискам, плейлистам и лайкам`
   `tools/taste-seeds.mjs` + тест, `tools/grow-sources.mjs` (+транслит),
   `tools/translit.test.mjs`, правки `tasteSeeds`/`GROW_CAP`/`growTracksByText`
   в `hub-server.mjs`.
2. `feat(wave): лестница деградации вместо пустой волны`
   `tools/wave-ladder.mjs` + тест, правки `/wave` и `catalogWave`
   (`heardDays`, `noProfile`), `api.ts` (`hubWaveDetail`/`WaveReply`),
   `App2.tsx` + `tokens.css` (`.kicker-deg`).
3. `feat(wave): тренды и язык как мягкие добавки к вкусу`
   `tools/trending.mjs`, `tools/lang.mjs` + тесты, `catalog.mjs`
   (`setTrend`/`liveTrends`), `vector-cache.mjs` (`trend_rank` в meta),
   правки `rankCatalog`/`catalogWave`, `.trend-tag`.

Скриншоты `after-90…96.png` — в третий коммит (или отдельным `docs:`).

**Проверка после каждого коммита:** `node --test tools/*.test.mjs` — 370, 0 fail.

### Часть 1. Хвосты, которые остались от чата №6

**1а. 22–25 трендов из 150 не в каталоге** (число плавает: чарты обновляются). Deezer по ним отдаёт каверы и karaoke,
iTunes из этой сети — битый JSON. Список воспроизводится так:

```bash
node -e "
const R='./tools/';
(async()=>{
const {fetchChart}=await import(R+'charts.mjs');
const {mergeTrends}=await import(R+'trending.mjs');
const {openCatalog,findByKey}=await import(R+'catalog.mjs');
const db=openCatalog('data/catalog.db');
const charts={};
for(const c of ['ru','kz','us','gb']){const {items}=await fetchChart(c,{limit:50});if(items.length)charts[c]=items}
const merged=mergeTrends(charts,{perChart:50,max:150});
for(const t of merged.filter(t=>!findByKey(db,t.artist,t.title))) console.log(t.artist,'|',t.title,'|',t.regions.join('+'));
})()"
```

Что делать: попробовать третий источник (Яндекс/YouTube-метаданные через
`tools/hub.mjs`), либо честно оставить — они догонятся следующим прогоном.

**1б. `/charts` — витрина.** Вкладка «Популярное» отдаёт чарт Apple во фронт,
но в каталог и волну не попадает. При этом тренды ходят в те же данные своим
путём. Два механизма на одних данных — либо свести к одному, либо оставить
и написать почему.

**1в. Немецкий от английского по тексту не отличается.** Только подсказка по
диакритике. Настоящее определение языка по звуку — отдельный сервис и деньги.

### Часть 2. Следующий слой (выбрать с владельцем, не делать всё)

- **Похожие артисты.** `data/artist-graph.json` уже есть, но в волне не участвует.
- **Дизлайк языка/артиста как отдельный сигнал** (сейчас дизлайк трека).
- **«Почему этот трек»** — расширить `buildWhy` на тренд и язык.
- **Станции по языку** — «русское», «только английское» как станции, а не фильтр.

---

## Что НЕ делать

- **Не возвращать долю направления по модулю** (баг чата №5).
- **Не возвращать `/grow` как «продолжение очереди»** — он наполняет каталог.
- **Не добавлять счётчик «сколько осталось»** — владелец запретил, волна живая.
- **Не трогать направление C** (`--bg`, `--card`, `--accent`, `--accent-2`,
  `--txt`, `--txt-2`, `--txt-3`, `--line`). Принято, не менять.
- **Не убирать счётчики в рейлах** («8 станций», «20 треков»).
- **Не возвращать «Радио от трека»** и кнопку «Новая волна» в топбар.
- **Не включать `repeat === 'one'` в догрузку.**
- **Не делать язык жёстким фильтром.** Он только поднимает. Жёсткий фильтр
  убивает меломана — это решение владельца, зафиксировано.
- **Не ставить языковой буст от «равномерности».** Первая версия так делала и
  придавливала русское 2→1. Правильно — дефицит относительно каталога.
- **Не передавать `heardDays: null`** как «снять фильтр». В `heardIds()` `null` =
  исключить всю историю (самый строгий фильтр). Снятие — это `0`.

---

## Как запустить и посмотреть

```bash
cd /c/Users/bkmz214/Desktop/deep/musichub

# 0. Эмбеддер (нужен для /grow и /trending — без него треки вставляются без векторов)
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

Порты: хаб `4540`, Navidrome `4533`, dev-фронт `5199`, эмбеддер `8090`.

**Перед запуском хаба проверь, что порт свободен.** Старый процесс держит 4540
и отвечает старым кодом — выглядит как «правка не работает»:

```bash
node -e "const{execSync}=require('child_process');const o=execSync('netstat -ano | findstr :4540',{shell:'cmd.exe'}).toString();const pid=(o.match(/LISTENING\s+(\d+)/)||[])[1];if(pid)execSync('taskkill /PID '+pid+' /F',{shell:'cmd.exe'})"
```

**Стенд после проверки убирать**: dev-сервер, headless-браузер, Navidrome, хаб,
эмбеддер. Проверять все пять портов.

---

## Как проверять

1. `npm run build` — обязательно, `tsc -b` ловит типы.
2. `node --test tools/*.test.mjs` — **370 тестов**.
3. **Живой прогон через CDP**, не только скриншот:

```bash
CH="/c/Users/bkmz214/AppData/Local/ms-playwright/chromium_headless_shell-1254/chrome-headless-shell-win64/chrome-headless-shell.exe"
"$CH" --headless --no-sandbox --disable-gpu --hide-scrollbars \
  --window-size=1440,900 --remote-debugging-port=9333 \
  --user-data-dir="C:/Users/bkmz214/AppData/Local/Temp/cdp-profile8" about:blank
```

Скрипт на `node` (WebSocket есть в Node 26 из коробки, playwright не нужен):
`Page.navigate` → `Runtime.evaluate` → `Page.captureScreenshot`.
Для замеров запросов — хук на `window.fetch` через `Page.addScriptToEvaluateOnNewDocument`.

4. **Автоаудит вёрстки** на 1440 / 1280 / 980: клип, выход за вьюпорт, цели < 32 px,
   шрифт < 11 px.
5. Скриншоты — в `docs/design-audit/`, номера продолжать с `after-97`.

**Правила проверки, которые вывели кровью:**

- **Ждать анимации перед скриншотом** (1.5–2 с).
- **Проверять факт на сервере, а не плашку в UI.** Сравнивай ответ `/wave`
  с тем, что в DOM.
- **Элементы ниже фолда — не «выход за вьюпорт»**: проверять, есть ли у предка скролл.
- **Синтетический `.click()` из CDP не передаёт координаты** — `clientX/Y` нули.
  Для кликов — `Input.dispatchMouseEvent` с координатами из `getBoundingClientRect()`.
- **Карточки станций** ищутся по `.st-card`, а не `.card`.
- **Счётчики рейлов** — `.rail-head` → `.rail-more`; сам рейл — следующий
  `.rail-wrap` после `.rail-head`, а не `closest()`.
- **Кикер в hero рендерится в верхнем регистре** через CSS `text-transform`.
- **Эмбеддер отвечает 503, когда на паузе** (после воспроизведения). В фоновых
  вызовах нужен `POST /resume` перед `/embed`, иначе треки вставляются без векторов.

---

## Грабли, на которые уже наступали

- **`hub-server.mjs` — CRLF**, `web/src/*` — LF. Правка файла целиком через `edit`
  нормализует EOL и раздувает дифф: правь через node-скрипт, который читает
  `\r\n` и пишет обратно.
- **`heardIds(db, events, null)` = исключить всю историю**, а не снять фильтр.
  Снятие — `0`. На этом уже был баг в лестнице.
- **`upsertTrack` не считает вставки**, `GROW.added` растёт только при векторе.
  Кап считай по `inserted`, а не по `added`.
- **Deezer флапает**: ~12% запросов падают ConnectTimeout ~10 с. Нужен повтор
  и второй проход по провалам.
- **iTunes режет серию запросов** и отдаёт битый JSON. Нужна пауза и Deezer первым.
- **iTunes отдаёт русские треки транслитом** («Дора» → «Dora»). Сверка артиста
  через `sameName`/`translitRu` в `grow-sources.mjs`, иначе весь русский чарт
  отбрасывается.
- **Subsonic не умеет менять порядок треков** — оверлей на хабе.
- **Кнопка внутри кнопки**: `.pl-acts` рядом с `.card`, а не внутри.
- **`useDismiss(focusFirst=true)` забирает фокус** у `autoFocus`-поля.
- **Меню позиционируется от `getBoundingClientRect()` кнопки**, не от точки клика.
- **`playlistSongs(id)` вместо `plItems`**, если действие для неоткрытого плейлиста.
- **Navidrome: `getAlbumList2` понимает только `type=alphabeticalByName`.**
- **Пометка деградации в `.wave-bar` ломает полосу в два ряда** на 980/1280.
  Живёт в `hero-kicker` (`.kicker-deg`) — не возвращать в полосу.

---

## Где что лежит

| Что | Файл |
|---|---|
| Весь UI | `web/src/mango/App2.tsx` (~3274 строки, один компонент) |
| Стили и токены | `web/src/mango/tokens.css` |
| Клиент API | `web/src/api.ts` |
| Хаб (сервер) | `tools/hub-server.mjs` (~3730 строк, CRLF) |
| Источники (Яндекс, yt-dlp, Deezer, iTunes) | `tools/hub.mjs` |
| Ранжирование и профили | `tools/wave-catalog.mjs` |
| Веса событий, скипы | `tools/rank.mjs` |
| Затравки пополнения | `tools/taste-seeds.mjs` |
| Лестница деградации | `tools/wave-ladder.mjs` |
| Тренды и чарты | `tools/trending.mjs`, `tools/charts.mjs` |
| Язык | `tools/lang.mjs` |
| Пополнение из iTunes | `tools/grow-sources.mjs` |
| Матрица векторов | `tools/vector-cache.mjs` |
| Каталог (SQLite) | `tools/catalog.mjs` |
| Исключение сыгранного | `tools/wave-exclude.mjs` |
| Тесты | `tools/*.test.mjs` (40 файлов, 370 тестов) |
| Скриншоты | `docs/design-audit/` |

Данные: `data/catalog.db` (SQLite, 4854 трека + векторы), `data/listen.json`
(события), `data/history.json`, `data/searches.json`, `data/catalog-playlists.json`,
`data/library-vectors.json`, `data/seed-vectors.json`.

---

## Хвосты, которые остались (не блокируют)

- **Remote у репозитория нет** — только локальный `master`. Push невозможен.
- **22–25 трендов из 150 не в каталоге** (см. 1а).
- **`/charts` не связан с трендами** (см. 1б).
- **Немецкий/французский по тексту не определяются** (см. 1в).
- **Каталог: 91.8% английского, 6% русского.** Языковой буст выравнивает
  выдачу, но не пополняет каталог — если владелец слушает русское, каталог
  надо растить русскими артистами (затравки из поисков и плейлистов это умеют).
