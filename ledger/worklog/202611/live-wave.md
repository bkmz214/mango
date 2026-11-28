# live-wave: Live wave: signals, catalog growth, first-run, packaging

- **Tags**: wave, signals, first-run
- **Status**: doing · 2026-11-28 13:23:45 · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57
- **Created**: 2026-11-27 11:14:33 · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57

<!-- Header lines are maintained by the script, fixed order: Tags → Status → Created → Sealed.
     The `- **Tags**: …` line is inserted at the top by new --tags; omitted when there are no tags
     (category goes to the ledger and history only, never into this document).
     The `- **Sealed**: …` line is appended on close. -->

## Background

<!-- What this is for: the words that triggered it / the symptom / a link -->

## To Do

<!-- Not done yet, not verified, waiting on somebody -->

## Next

<!-- The next concrete action (file:line level), never "keep going" -->

## Process

<!-- Pitfalls and evidence: with revision + file:line or symbol names -->

## Conclusion

<!-- What got done, what got left behind -->

## Execution Log

<!-- Maintained by the script: appended by new / claim / set / release / log / close. Do not edit.
     Backfill with: progress log --id live-wave --note "...". -->
- 2026-11-27 11:14:33 · new · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · created
- 2026-11-27 11:32:46 · claim · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · claimed → doing
- 2026-11-27 11:32:47 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · hub-server.mjs: warmTrackVector — вектор по artist+title для не-библиотечных треков; /listen досчитывает их. Побочно: CATALOG_FILE/CATALOG_MIN/catalogDb перенесены выше createServer (TDZ при фоновом вызове). Бэкфилл: library-vectors 47->71, события с вектором 14->70 из 84, evidence -0.28->15.4, priorShare 100%->28%. Тесты 74/74.
- 2026-11-27 11:47:13 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · wave-catalog.mjs: rankCatalog принимает genres (фильтр по meta.genre, которого раньше не было). hub-server.mjs: /wave?genre=, /station?id=genre:*|activity:*, catalogGenreStations() (14 жанров каталога >=20 треков), activityStations() (7 пресетов занятий, только существующие жанры), list = mood+genre+activity. App2.tsx: уточнён hint настроений. Станции: 29 (8 mood + 14 genre + 7 activity), local:N индексы сохранены. Тесты 74/74, web собран.
- 2026-11-27 12:18:21 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · Настроения переведены на каталог: catalogMoodStations (k-means по 1200 векторам каталога, имена по преобладающему жанру, уникализация через второй жанр), /station?id=mood:N играет от центроида, локальные кластеры — фолбэк. Добавлен /grow (добор каталога по вкусу: топ-треки Deezer для артистов из онбординга+лайков, сразу с векторами). НЕ РАБОТАЕТ: /grow возвращает нулевой статус после запуска — 5 попыток, причина не установлена. Тесты 74/74.
- 2026-11-27 13:07:31 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · embedder/server.py: OnnxEmbedder — аудио-башня MuQ-MuLan в ONNX, без torch и без текстовой башни. Экспорт локально (torch.onnx.export, opset 17), 1.2 ГБ вместо 2.5 ГБ. Проверено на 5 реальных треках: cosine с torch-векторами из БД = 1.0000000, база валидна. Нарезка клипов как в оригинале (_get_all_clips: хвост добивается началом трека, не нулями — иначе 0.99988). Выбор бэкенда: EMBEDDER_BACKEND=onnx|torch, дефолт ONNX если файл есть. Скорость: модель 1.82 с/трек на CPU (было 0.04 с на GPU). onnxruntime-gpu поставлен, но CUDA-провайдер не грузится без DLL torch. .gitignore: +embedder/models/. Тесты: node 74/74, python 6/6.
- 2026-11-27 13:35:34 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · embedder/server.py: torch-бэкенд теперь без текстовой башни (mulan.text=None) — VRAM 4→1.35 ГБ, 591 трек/мин; pick_backend() auto (GPU→torch, иначе onnx, иначе torch CPU); прогрев на старте (torch 15.3с, onnx); download_audio с 3 повторами и отказом на 4xx; /healthz отдаёт backend. Замеры после прогрева: некэшированный трек 0.62с модель / 0.72с всего (ONNX было 6.5с). 2 битых превью Deezer (4845,4846) обнулены — seed для них 2.38с и 0.17с вместо 19с. Тесты 74/74 + 6/6.
- 2026-11-27 13:45:14 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · docs/HANDOFF-2026-11-27.md: передача состояния в новый чат — правила, ledger, что сделано (волна/жанры/настроения/модель), замеры, 9 нерешённых пунктов, архитектура ПК-сервер+телефон-клиент, грабли (HF CDN блок, pip, CRLF, TDZ), команды проверки.
- 2026-11-27 14:35:15 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · hub-server.mjs: /grow починен — GROW был объявлен внутри тела обработчика (новая копия на каждый запрос), теперь globalThis.__grow
- 2026-11-27 14:35:16 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · hub-server.mjs: /grow — разбор коллабораций artistQueries, deezerJson с 3 повторами, growTracksFor (top+search с проверкой артиста), досчёт вектора для уже существующих треков; /audio?noMark=1
- 2026-11-27 17:24:10 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · onboarding.mjs: холодный старт — buildStyleTiles без каталога отдаёт 16 базовых жанров вместо пустого списка; buildOnboardingProfile больше не выбрасывает векторы артистов при пустом каталоге (dim выводится из artistExtras/styleExtras); resolveChoiceTags вынесен; styleExtras — жанровые векторы из сети
- 2026-11-27 17:24:13 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · hub-server.mjs: styleVectors() — векторы жанров из iTunes-превью, кэш library-vectors; /onboarding/clusters без каталога отдаёт плитки, а не 503. start-all.ps1: Rotate-Log вызывался до объявления функции — при ErrorActionPreference=Stop валил весь старт. Проверено на изолированном пустом каталоге (порт 4599): 16 плиток, выбор фонка дал профиль evidence 4. Тесты 74/74.
- 2026-11-27 18:00:43 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · rank.mjs: playedRatio() — доля прослушивания как отдельный сигнал; eventWeight учитывает ratio (ранний скип бьёт сильнее, скип после половины не сигнал, finish масштабируется). Дизлайк по треку: dislikedTracks + dislikedArtistCounts, артист штрафуется (0.6) и банится только с 3 дизлайков (ARTIST_DISLIKE_BAN).
- 2026-11-27 18:00:44 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · wave-catalog.mjs: READY_EVIDENCE=3 (общий порог), rankCatalog принимает novelty — softmax-сэмплинг с квадратичной температурой (0.3 слегка раздвигает, 1 уходит в хвост), пул шире на новизну. hub-server.mjs: /listen хранит ratio, /wave?novelty= (дефолт 0.3), ready по порогу + threshold в ответе.
- 2026-11-27 18:00:45 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · web: api.ts waveNovelty/setWaveNovelty + novelty в hubWave; App2.tsx ползунок новизны (range 0..1, шаг 0.1) рядом с источником волны; tokens.css .wave-novelty. tools/rank.test.mjs — 12 тестов (ratio, дизлайк по треку, новизна). Итого node 86/86, python 6/6, web собран.
- 2026-11-27 18:16:05 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · vector-cache.mjs: центрирование матрицы по среднему каталога (CENTER, WAVE_CENTER=0 отключает), centerVector() для профиля на границе. Замер на 4705x512: медиана косинуса случайных пар 0.4614 -> -0.0338, разброс p10-p90 0.5134 -> 0.7391, норма среднего 68% от типичной. Конус выдачи: в пределах 0.05 от топ-1 было 101 трек (2.1%), стало 14 (0.3%); разрыв топ-1..топ-100 0.0496 -> 0.1338.
- 2026-11-27 18:16:05 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · wave-catalog.mjs: профиль центрируется в rankCatalog (centerVector, откат на сырой при вырождении). vector-cache.test.mjs переписан под центрированную семантику + тесты centerVector и 'медиана случайных пар ~0'. Тесты node 88/88, станции 29 живы, mood:1 играет.
- 2026-11-27 18:27:12 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · UI «Моя волна по треку» подключён: api.ts hubWaveSeed (seedArtist+seedTitle+novelty); App2.tsx waveSeed-состояние, startWaveByTrack, плашка затравки со снятием, hero-kicker 'волна по треку', строка 'Моя волна по треку' в контекстном меню; tokens.css .seed-pill. Старый .tmp/patch-wave-ui.mjs был неприменим (2 якоря устарели) и содержал 2 бага: hubWaveSeed терял novelty, а cover оборачивался в coverUrl (cover уже готовый hubImg-URL) — переписан. Тесты 88/88, web собран.
- 2026-11-27 18:56:50 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · 7.1 конфиг вместо хардкода: tools/config.mjs (env -> data/config.json -> автопоиск -> дефолты), пароль убран из кода и из бандла фронта (GET /config), пути/ffmpeg/python/токен в настройках. Заменено в hub.mjs, hub-server.mjs, embed.mjs, ym-import.mjs, fix-covers.mjs, gen-icons.mjs, catalog-artists.mjs, embedder/server.py. Python ищется проверкой import yt_dlp (embedder/.venv его НЕ содержит — наивный автопоиск сломал бы скачивание), кэш в .tmp/config-probe.json: 1065мс -> 20мс. Тесты 98/98 (+10 config), python 6/6, /config отдаёт missing:[], волна и станции живы, в бандле пароля нет.
- 2026-11-27 19:09:29 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · Техдолг buildProfile унифицирован: weightedEvidence в rank.mjs (взвешенная сумма с затуханием), один READY_EVIDENCE=3 (wave-catalog реэкспортирует), evidence копится только по событиям с вектором. Найден и исправлен скрытый дефект: evidence был знаковым, лайк и дизлайк гасились в 0 — теперь по модулю. tools/profile-consistency.test.mjs (9 тестов) доказывает совпадение evidence до 1e-6 на синтетике. Осталось: rankMix читает features.json (49 треков от 18.11), волна — каталог (4705); масштаб evidence расходится, это смена источника, а не формулы. Тесты 107/107, python 6/6.
- 2026-11-27 20:25:18 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · docs/HANDOFF-2026-11-28.md: передача в новый чат — правила, ledger, таблица сделанного (пункты 1-5, 7.1, техдолг), числа, три оставшиеся задачи (приоритет: /mix на матрицу каталога вместо features.json 49 треков; мастер первого запуска; sidecar Node), грабли окружения (CRLF/LF, bash ломает шаблонные строки, yt_dlp только в C:/Python313, Deezer флапает).
- 2026-11-27 20:50:14 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · tools/rank.mjs: rankMix принимает внешний profile и daySalt (суточный сдвиг); buildFeatureIndex терпит Float32Array; SIMILAR_HI 0.96 -> 0.45 (калибровка под центрированное 512-мерное пространство, старое значение недостижимо)
- 2026-11-27 20:50:24 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · tools/hub-server.mjs: новый localMix (пул = локальные файлы с вектором, профиль = buildProfile по каталогу, добор rankCatalog при нехватке); /mix и /wave?scope=own переведены на него; data/library-vectors.json: +29 записей (покрытие локальных 15/49 -> 44/49), бэкап .bak-20261128
- 2026-11-27 20:55:55 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · git: 8373c8d (код, 23 файла) + 02467bb (handoff, §5.1 закрыт). Дерево чистое. Проверено: node 107/107, web build 1.16s
- 2026-11-27 21:05:02 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · Мастер первого запуска (вариант А): tools/config.mjs applyConfigPatch + POST /config + web/src/mango/Setup.tsx. node 114/114, web build ok. Коммит d10dc9a
- 2026-11-27 21:23:53 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · Вкладка Популярное: tools/charts.mjs (Apple RSS, 42 страны, кэш 1ч) + /charts, /charts/countries + App2 charts tab. node 124/124. Коммит 20862aa
- 2026-11-27 21:26:32 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · App2: заголовок вкладки Популярное -> Топ песен сегодня, упоминание источника убрано из UI. Коммит 2cdf770
- 2026-11-27 21:40:32 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · Хвосты микса закрыты: покрытие векторами 49/49 (лимит эмбеддера 8->24 МБ, EMBEDDER_MAX_BYTES), обложки в карточках (MixTrack.cover + artUrl). Handoff обновлён: функционал закрыт, дальше дизайн. Коммиты 236be7f, eb46033
- 2026-11-27 22:09:53 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · Аудит перед дизайном: 8 багов починено (d16104f) — падение хаба на async-ошибке, фантомы в /mix, дизлайки в /wave, кэши на globalThis, таймауты чартов. Разведка 18 конкурентов. docs/AUDIT-2026-11-28.md (e892001). node 127/127, python 7/7
- 2026-11-28 13:23:45 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · UI-аудит живой сборки: 25 замечаний, закрыты все P0/P1 и почти весь P2. Подсказки why вынесены в fixed-слой (useTipLayer), меню получило kind track/album/playlist + переименование и удаление плейлиста, общий useDismiss (Esc/фокус/скролл), .field вместо .btn на input, плашка офлайн-Navidrome, hero в два ряда, скроллбар рейла. Коммит a8c037d; build ok, 202/202, автоаудит 0 замечаний на 1440/1280/980. Отчёт docs/DESIGN-AUDIT-UI-2026-11-28.md
