# Сравнение: torwin-job/musik vs Mango Music 2.2.2

Дата: 2026-12-31. Метод: `git clone --depth 1 https://github.com/torwin-job/musik .tmp/compare-musik`
(HEAD `86a3541`, 15.12.2026), метаданные — `gh api`, статическое чтение исходников/README/тестов/CI.
Код и сборка кандидата НЕ запускались; Mango не изменялся (только этот отчёт и клон в `.tmp`).

## 1. Кандидат: что это

- **Продукт**: self-hosted «личный Spotify» для своей папки MP3/FLAC — веб-плеер, поиск, избранное,
  персональное радио, миксы, профили. «Музыку проект не скачивает и не продаёт» (README.md:3-14).
  Пользователь — владелец библиотеки на сервере/VPS, готовый к Docker/Python/Go.
- **GitHub**: создан 15.08.2026, последний push 15.12.2026 (живой, не заброшен), 95 коммитов, 51★,
  9 форков, 4 открытых issue (#38 «пустой список альбома», 03.12), MIT, 11 МБ. Релизов и тегов НЕТ,
  версия в `pyproject.toml` 0.1.0, CHANGELOG «[Не выпущено]». Co-author «Grok Build», в контрибьюторах
  `claude` (5) — AI-ассист, но код, тесты и доки содержательные.
- **Стек и объём**: Go 1.26 (`player/`, :8787: API, стрим, Web UI, радио, share-радио) + Python 3.11+
  (`src/musik/`, воркер :8790: скан, CLAP, миксы, Alembic) + SQLite/PostgreSQL, ffmpeg, OIDC. 583 файла.
  Go 42,7 тыс. строк (236 файлов; 291 `func Test*`, 13,7 тыс. строк тестов), Python 21,7 тыс. (136;
  ~226 pytest-функций, 4,3 тыс. тестов), Swift 3,2 тыс. (17), `app.js` 9,6 тыс. (vanilla JS без сборки),
  CSS 7,6 тыс., HTML 5,6 тыс., 25 md (3,8 тыс. строк).

## 2. Как устроен кандидат

- **Рекомендации/волна** — сильнейшее место. Единый путь `BuildCore` (`queue/core.go:29-46`), 32 признака
  в `queue/ranker_spec.json` (taste/current/session/daypart/contexts/transition/BPM/LUFS/key/energy/
  repeat/plays/skips/likes/dislikes/impression-fatigue/position) и квоты exploit/transition/adjacent/
  resurface/new/wildcard; модель переходов A→B (`transition_model.go`), negative-прототипы отдельно от
  вкуса, до 6 центроидов, контексты mood/place/activity, правила block/downrank/cooldown (`rules/rules.go`),
  MMR, главы сессии (`playback/chapter.go`), радио от трека/артиста/альбома/«забытого» («ближе/шире»).
  Обучение — `brain/train_ranker.py`: time-split логистический ранкер, guardrails (MIN_LABELS=1500,
  MIN_HOLDOUT=200, MIN_PER_CLASS=200), атомарная публикация, общий feature-контракт v3 у Go и Python;
  Thompson sampling (`queue/explore.go`, MinSourceOutcomes=40, decay 0.97). Lifecycle «request→impression→
  track_start→finished/partial/early_skip/superseded/abandoned» и этапы 0A–4 — в `docs/ROADMAP.md`;
  объяснения — `brain/explain.py` и UI («похоже на тебя», «часто после этой», README.md:530-545).
  Полка — `playback/mixes.json` (13 полок, включая 7 дней недели); Python-воркер генерирует
  Daily/Radio/Weekly/Mood (`brain/generators.py`, `mixes.py`).
- **Поиск/каталог**: только своя библиотека; серверного полнотекстового поиска нет — `/api/library`
  отдаёт весь каталог (`limit`=0, `api/library.go:33`), UI фильтрует в браузере (`app.js:8443`).
  Умные плейлисты — DSL all/any (tag/artist/album/liked/plays/last_played/year/bpm/lufs/duration;
  eq/in/gt/between/older_than_days, `playlist/smart.go`). Обслуживание: CUE-split, дедуп, обложки,
  фото артистов (Deezer), тексты (lrclib/ovh), ZIP/TAR-загрузка до 2000 файлов/8 ГиБ (CHANGELOG).
- **Источники/доставка**: локальные файлы по HTTP Range + транскод для мобильных (`api/stream.go`);
  share-радио — непрерывный MP3 через ffmpeg (`playback/share.go`, лимит слушателей 4, `config.go:104`).
  Внешние источники — только локальные плагины, которых НЕТ в поставке: executable, JSONL, без shell,
  `library.import_url/library.search/account.auth`, таймауты/kill grace 5с (`sdk/plugin/v1/README.md`).
- **Офлайн/клиенты**: PWA-манифест, мобильная вёрстка, Media Session, продолжение на другом устройстве
  (`/api/playback/state`, README.md:477-489). iOS (SwiftUI, 17 файлов, 3,2 тыс. строк) — CI собирает
  unsigned IPA (`ios.yml`); офлайн-скачивания нет, только `URLCache` 256 МБ (`APIClient.swift:37`).
  Flutter — в отдельном репо; `make test-flutter` ведёт в несуществующий `mobile/flutter` (stale).
- **UI**: один vanilla-JS SPA + 3 раскладки (основная, Mozgolika, RaineDev, README.md:312-318), темы,
  рекап месяца/года, «паспорт трека», недельные метрики. JS-тестов нет.
- **Права/мультиюзер**: пароль/cookie/Bearer, аккаунты, приглашения, OIDC, device tokens, профили, CSRF,
  rate-limit 5/мин, scope-таблица маршрутов (`api/server.go:65-160`), PostgreSQL, read-only replica, Alembic head.
- **Тесты/CI/доки**: `ci.yml` — gitleaks + pytest и `go test ./...` на SQLite И PostgreSQL + сборка;
  `images.yml` — 3 Docker-образа в GHCR; `ios.yml` — iOS. Доки: API.md, openapi.yaml, DEPLOY, UPGRADE,
  CONFIG, CAPACITY (50k: ~100 МБ RAM, GPU желателен, CPU-embed «сутки+»), ROADMAP, PUBLISHING, MOBILE;
  комментарии объясняют причины (`embed/segments.py` — 10-сек окна из-за `rand_trunc`). TODO/FIXME — 0.
- **Зрелость/слоп**: не слоп — 291+226 тестов на реальной схеме БД, simulator (`scripts/sim_listener.py`),
  benchmark 50k×512 (56,5 мс, ROADMAP), smoke/bench, толковые комментарии. Слабости: без релизов, нет
  серверного поиска/пагинации и офлайна, 3 UI-раскладки и плагины при 51★, AI-co-author, открытый баг #38.

## 3. Mango 2.2.2: что есть (для честного сравнения)

- **Суть**: Windows-десктоп «включил и слушаешь» для человека без готовой библиотеки. Tauri 2 + React 19/TS
  (`web/`: ~16 тыс. строк TS/TSX + 7,6 тыс. тестов, 61 test-файл), Rust 5,8 тыс. строк, Node-хаб
  `tools/hub-server.mjs` 8 624 строки + 308 `.mjs` (33,3 тыс. кода + 20,8 тыс. тестов, 183 test-файла),
  Python-эмбеддер ONNX (MuQ-MuLan-large, 512-мерный, 10-сек клипы по всему треку; torch/GPU опционально), GPL-3.0, 414 коммитов с 19.11.2026.
- **Каталог/источники**: seed-каталог ~4,7–5 тыс. треков (`data/catalog.db` 24 МБ; `tools/rank.mjs`:
  «каталог 4705»), поиск Deezer/iTunes/Яндекс.Музыка + YouTube + SoundCloud (`/search`), скачивание
  yt-dlp (встроенный runtime), Яндекс (токен), SoundCloud напрямую, Navidrome/Subsonic как локальная
  библиотека, импорт яндекс-плейлистов, «Скачать всё», проверки импорта, громкость, LRC, клипы, чарты.
- **Доставка**: `/yt-audio` — прогрессивная отдача пока качается (`yt-stream.mjs`), 8 параллельных Range-потоков
  (2,2→3,4 МБ/с, `yt-fetch.mjs`), прогрев следующих треков, LRU-кэш, бюджеты/фолбэки, in-flight lock 503, демон-экстрактор, `/stream-url` Яндекса.
  QA-агент (`tools/mango-agent.mjs`, `docs/MANGO-AGENT.md`): `.tmp/agent-full.log` (30.12 21:32 UTC) — **FAIL: PASS 27 · WARN 2 · FAIL 5**:
  русский сид→волна 0.2 (≥0.7), покрытие плейлиста «муз» 3,1%, онлайн-добор 0, дослушивание перс. волны 0 (31 старт/18 скипов), волна по треку 0.8 (≥0.85), TTFB p50 4,4 с / p90 6,5 с.
- **Волна/вкус**: `wave-catalog.mjs` (1396 строк) — профиль по событиям (start/finish/skip/like/dislike,
  затухание 21 д), мягкие скипы (1-й −0.05, 2-й −0.2, 3-й −0.6; скип <5 с не считается прослушиванием;
  калибровка на живой истории, `rank.mjs:6-38`), штраф/бан артиста за дизлайки, MMR λ=0.72, ≤2 трека
  артиста, бонусы за язык/год/версию, граф аффинити, cap доли артиста 0.12, core-genre share, новизна,
  seed-centered волна, лестница деградации; станции (`station-selection.mjs`, 15 профилей настроений
  + станции Яндекса); онбординг по жанрам — k-means++ (12 кластеров, `onboarding.mjs`), профиль-приор
  смешивается с живым (half=12 д).
- **Оформление/гигиена**: Tauri-упаковка (`tauri.conf.json`: NSIS, ресурсы hub/embedder/Navidrome/
  models, updater на GitHub releases), Big Player, LRC, клип, 10-полосный EQ, Discord presence.
  59 документов в `docs/` (43 МБ, из них 35 МБ скриншотов аудита и десятки DESIGN-NEXT-CHAT-*), гора
  handoff в корне, 3 незакоммиченных файла. **CI в репозитории нет.** README — только системные
  требования и инструкция про Zapret/SoundCloud, а не описание продукта. В `CONSTRAINTS.md` цифры
  прогонов (1030 tools-тестов, 44 web) уже расходятся со статикой (183 test-файла, ~1460 test()/it()
  в tools и ~419 в web — я не запускал, только подсчитал). `docs/PLAN-READY-FOR-OTHERS.md` сам
  признаёт: «приложение собрано под машину владельца»; handoff 22.12: «У Mango один локальный профиль».

## 4. Итог

### (а) Где кандидат лучше нас
1. **Инженерия рекомендаций и измеримость**: lifecycle впечатлений/исходов, единое ядро Go↔Python с
   версионируемой спецификацией 32 признаков, модель переходов A→B, квоты (exploit/transition/adjacent/
   resurface/new/wildcard), negative-прототипы, обучаемый ранкер с guardrails, Thompson sampling, метрики.
   У Mango — богатая эвристика, но нет журнала решений/исходов, обученного ранкера и учёта «показан, но не сыгран».
2. **Мультиюзерский self-hosted**: аккаунты/профили/OIDC/приглашения/device tokens, SQLite+PostgreSQL,
   миграции с проверкой head, read-only replica, admin-scope, share-радио по ссылке.
3. **Чистота источников и лицензии**: только своя библиотека, MIT, нет зависимости от YouTube/токенов
   Яндекса; плагины — опциональные внешние процессы с внятным протоколом, не входят в поставку.
4. **Дисциплина тестов/CI/доков**: 291 Go + 226 pytest, CI на двух БД, gitleaks, Docker-образы, iOS-сборка,
   OpenAPI/API/DEPLOY/UPGRADE/CONFIG/CAPACITY; 0 TODO/FIXME; комментарии объясняют «почему».
5. **Масштаб и мобильность**: exact scan под 50k×512 (~57 мс), бенчмарки/симулятор, iOS-клиент (LRC,
   фон, share-радио), PWA/Media Session, продолжение на другом устройстве.

### (б) Где Mango лучше
1. **Каталог и доставка «чего угодно»**: поиск по Deezer/iTunes/Яндекс/YouTube/SoundCloud, скачивание
   и импорт плейлистов, онлайн-добор. У кандидата нет поиска вне библиотеки и скачивания: пользователь
   без своей библиотеки получит пустой плеер (плагины не входят в поставку).
2. **UX слушателя**: онбординг по жанрам с k-means++, станции настроений, мягкие скипы по живой истории,
   язык/год/версия, объяснения «почему» в волне, Tauri-приложение с NSIS-установщиком, встроенными
   hub/embedder/Navidrome/моделью, автообновлением; Big Player, LRC, клип, EQ, чарты, импорт
   Яндекс-плейлистов, «Скачать всё», тексты, громкость, проверка подмен версий.
3. **Низкий порог входа для embeddings**: MuQ-MuLan-large в ONNX на CPU, 10-сек клипы по всему треку,
   без 5 ГБ torch; у кандидата CLAP через torch, GPU «сильно желателен» (50k на CPU — «сутки+»).
4. **Реальный «включи и играет» на Windows**: один установщик сам поднимает сервисы; кандидату нужны
   Git, Python 3.11+, Go, ffmpeg, venv/сборка или Docker + GPU для embed.
5. **Свой QA-контур с планкой**: `mango-agent.mjs` гоняет волну по треку/плейлисту/персонам и живые
   пробы доставки, exit 1 при FAIL. У кандидата есть симулятор и метрики, но нет такого приёмочного агента.

### (в) Что реально стоит перенять (объём — человеко-дни)
1. **Lifecycle впечатлений/исходов + «почему выбран» + метрики** (S–M, 2–4 д): в `/wave` присваивать
   `impression_id` каждому слоту, писать снимок решения, отличать `finished/partial/early_skip/
   superseded/abandoned`, не считать непрослушанное негативом; расширить `/wave/quality` и QA-агент.
2. **Квоты «давно не звучало» и «новинки» + impression fatigue** (S–M, 1–3 д): в `wave-catalog.mjs`
   слоты resurface (≥1 дослушивание, >336 ч), new-in-library (≤720 ч, ≤2 прослушивания), штраф за частые
   показы без дослушивания — идеи из `ranker_spec.json` на текущих данных.
3. **Модель переходов A→B** (S–M): сначала матрица «часто после этой» по `listen.json` (1–2 д), затем
   логистическая модель по образцу `brain/train_ranker.py` (4–7 д, порог MIN_LABELS); ярлык в выдаче.
4. **Правила block/downrank/cooldown отдельно от дизлайка** (S, 1–2 д): по образцу `rules/rules.go` —
   «не играть сейчас» с TTL, не смешивая с вкусом.
5. **CI и единая проверка** (S, 1 д): GitHub Actions на `node --test tools/*.test.mjs`, `npm --prefix web test`,
   `pytest embedder`, сборку; убрать дрейф цифр в CONSTRAINTS.md, дать README описание продукта.
6. **НЕ переносить**: Go-переписывание, мультиюзер/OIDC/Postgres/плагины/share-радио (другая ниша),
   Thompson sampling/обучаемый ранкер сейчас (L, 1–2 недели, нужны ≥1500 исходов — сначала п.1), 3 UI-раскладки.

### (г) Общий вывод
- **Кандидат инженерно сильнее в рекомендациях, масштабе и self-hosted-эксплуатации**, но это сырой
  (без релизов, v0.1.0) продукт для технического пользователя с уже собранной библиотекой на 50k треков
  и сервером; в одиночку на Windows «из коробки» он не заменяет Mango.
- **Mango сильнее как массовый продукт для слушателя**: находит и доставляет музыку, онбордит, учится
  на живой истории, упакован в установщик и уже используется; но зависит от серых источников
  (YouTube/Яндекс/SoundCloud), однопользовательский, без CI, с беспорядочной документацией и
  5 провалами собственного QA-прогона (язык, покрытие плейлиста, удержание персональной волны).
- Итог: **кандидат — «лаборатория рекомендаций и эталон инженерной гигиены», Mango — «готовый продукт с
  широким каталогом и живым UX»**; забирать не код, а контур измерения рекомендаций и 2–3 идеи ранжирования (п. 1–4).
