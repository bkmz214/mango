# Mango Music 2.3.19 — SoundCloud в волне, онлайн вместо каталога, быстрый каталог

Дата: 01.01.2027.

## Проблемы после 2.3.18

1. **Долгий старт каталога.** `TOKYOPHILE — MTG ARC FUNK` (`cat:5673`, 86 с):
   от скипа предыдущего трека в 07:29:07 UTC до звука в 07:29:44 — **37 секунд**.
   В `data/tmp/hub-app.log`:
   - 07:29:08–07:29:16 (7,7 с): `EXTRACT_FAILED` за 2001 мс, yt-dlp
     «Sign in to confirm you're not a bot» / «Video unavailable», SoundCloud
     пусто → `502` (трейс `87ea6fc25ce8dbf1bf17433a`);
   - 07:29:31–07:29:44: `cached-m4a` → `headers-timeout` (2,0 с), `resolve-hit`,
     затем `m4a timeout 8606ms`, `ESLOWNODE` «CDN не ответил за 2000 мс»,
     `yt-reserve timeout 3003ms`, ошибка на 10,99 с; повтор браузера
     (`request retry=false`) пошёл `progressive-cold`: `firstByte` 1080 мс,
     total 1488 мс, `playing` на +12,65 с (трейс `1542d01e7ba82e2b43a4958d`).
2. **Каталожные треки пошли подряд.** В 07:39 UTC подряд включились
   `XTC` (`cat:2491`), `underscores — Tell Me` (`cat:1028`), `Bassvictim — Air
   on a G String` (`cat:3875`), `Enmity — Hot & Cold` (`cat:5437`) — 4
   каталожных слота в ряд после онлайна.
3. **Онлайн-пул схлопывался после активного прослушивания.** Cooldown артиста
   (2 прослушивания за сутки → пауза 24 ч) применялся к онлайну жёстким
   фильтром. На живых событиях за 24 ч: 60 `finish`/`like` у 43 артистов,
   `artistCooldowns` помечает 17 артистов как `short/2`. Из 225 яндекс-кандидатов
   после фильтров оставалось **4** (язык −31, недавний скип −2, cooldown −188),
   и `selectOnline` отдавал 1 трек → волна 21 каталог + 1 Яндекс, 19 соседних
   каталожных пар.

Дополнительно проверено и **не является багом**:
- «Растают» дважды (07:21:45 `ym:128171671:32110560` и 07:25:04
  `h:Илья Содеролов|Растают`): второе включение с `selected:true`, без
  `personalWave` — ручной выбор из истории/поиска, не волна.
- `playlistIds` в `onboarding.json` — реальные ID 33 треков (Arctic Monkeys,
  Franz Ferdinand, Rushex, GoldZoro, Dan Korshunov ×3, NCTS ×4, UdieNnx ×3,
  chipbagov ×3, TEENWXVE ×2, Wilee и др.). Dan Korshunov в волне — законная
  затравка из онбординг-плейлистов, не случайный артист.

4. **ПКМ в нижнем плеере работает только по блоку «сейчас играет».** На пустом
   месте панели (вокруг кнопок, прогресса, громкости) контекстное меню трека
   не открывалось: обработчик `onContextMenu` висел только на `.now`.

5. **Волна держала каталог фоном и знала только Яндекс.** Даже когда онлайн-пул
   полон, четверть очереди (6 из 24) занимали каталожные треки; SoundCloud в
   проекте был только поиском и фолбэком `/yt-audio`, а не источником радио.

## Что изменено

`tools/taste-guards.mjs`:
- **`artistCreditKeys(name)`** — ключи всех участников кредита (`A, B & C`,
  `feat.`, `ft.`, `vs`, `x`, `with`; части короче 2 символов отбрасываются).
- **`skippedArtistCooldowns`** регистрирует скип по каждому соавтору: коллаб
  `tontrader, Maskid` теперь охлаждает и Maskid, а не только первого артиста.
- **`isCooledArtistName(cooldowns, artist)`** — проверка, охлаждён ли артист
  или любой из соавторов трека.

`tools/wave-online.mjs`:
- **`orderCatalogByReadiness(list, levelOf)`** — стабильная сортировка только
  каталожных слотов (`source==='catalog'` или `cat:…`, не `songId`) по
  готовности: 0 — уже закэшированный `m4a`, 1 — непроверенный, 2 — два и более
  провала прогрева. Онлайн и локальные слоты остаются на своих местах.
- **`isCatalogWaveRow(it)`** и **`spreadCatalogInWave(list, { start: 2 })`** —
  равномерно разводят каталожные слоты среди остальных: первая каталожная
  позиция не раньше 3-й (индекс 2), две каталожные подряд не ставятся; порядок
  онлайн- и локальных слотов сохраняется. При нехватке места — добор в конец.
- **`relaxCooledOnline(list, isCooled, { minFresh: 16 })`** — cooldown мягкий:
  если свежих (неохлаждённых) кандидатов меньше 16, пул добирается
  охлаждёнными (свежие идут первыми). Незнакомые треки любимых артистов —
  всё ещё новое, а прослушанное за 14 дней отсекает `selectOnline`.
- **`scArtistMatches(seedName, track)`** — SoundCloud-выдача шумная, поэтому
  трек берётся только если затравка реально в кредите (`artist`/`uploader`)
  или в фичеринге названия (`feat.`, `ft.`, `with`, `при уч.`).
- **`soundcloudOnlineWaveItem(track, seedInfo, score)`** — элемент волны
  SoundCloud: `id:'sc:…'`, `url` (permalink, нужен фронту для `/sc-audio`),
  `source:'soundcloud'`, `online:true`, `duration`, `cover`, `seed`,
  `onlineScore`.
- **`interleaveOnlineSources(list, { head: 3, target, cloudShare: 0.3 })`** —
  первые `head` слотов занимает только Яндекс (быстрый поток), дальше
  SoundCloud равномерно встраивается в первые `target` онлайн-слотов;
  порядок внутри источников сохраняется, лишние треки уходят в хвост.
  Если `selectOnline` поставил SC выше Яндекса, первые слоты всё равно
  достаются Яндексу.

`tools/hub-server.mjs`:
- `isCooledArtist(cooldowns, item)` переведён на `isCooledArtistName` —
  коллаб с охлаждённым соавтором не проходит.
- **`onlineWaveCandidates`**: затравки предварительно фильтруются по
  `skippedArtistCooldowns`: на живых событиях отсеиваются 5 из 22 затравок
  (`Maskid`, `NTLXSQ?`, `Илья Содеролов`, `NX!ZE`, `ISAXV`).
- **`warmFile`**: счётчик неудач прогрева `globalThis.__ytWarmFails`
  (Map, максимум 600 записей; успех удаляет ключ). Ключ берётся через
  `trackKey`, если он доступен (важно для `yt-hybrid.test.mjs`, который
  вырезает `warmFile` в vm без полного окружения хаба).
- **`ytMirrorUrls(base)`**: соседние rr-хосты `[2,6,1,3]` для той же
  подписанной ссылки `googlevideo`. В ветке `/yt-audio` `cached-m4a` при
  `headers-timeout` / `ECONNRESET` / `ESLOWNODE` после `ytUrlCache.delete(ckey)`
  пробуются до 2 зеркал с `headerTimeout: 1400`; стрим идёт через
  `streamToResponse`, лог `progressive-mirror`. Успешное зеркало возвращает
  ответ сразу, не уходя в холодное извлечение и полную закачку.
- **`/wave`**: перед `scheduleListenBrainzEnrich()`:
  `waveList = orderCatalogByReadiness(...)` (уровень 0 — `cacheFileOk` для
  `yt`-файла, 2 — `__ytWarmFails >= 2`, иначе 1; качество `eco`/`high` по
  параметру запроса), затем `waveList = spreadCatalogInWave(waveList, { start: 2 })`.
- **`cleanOnline`** в основном `/wave`: вместо жёсткого отсева
  `autoLangOk` + `!isRecentSkip` + `!tasteFilterBlocks` + `!isCooledArtist`
  использует `relaxCooledOnline(base, …)`: сначала свежие, при нехватке —
  охлаждённые.
- **SoundCloud в волне.** `startOnlineRefresh` параллельно с Яндексом запускает
  `scSearch(seed, 10, 5500)`; результат проходит `scSeedTracks` (только
  `source==='soundcloud'`, id `sc:\d+`, http-url, не `SNIP`, длительность
  ≥45 с, не праздничный трек, `scArtistMatches`, дедуп, до 10). Оценка
  `scoreOnlineTrack(...) * 0.99`: при равной позиции Яндекс остаётся ведущим,
  а SoundCloud во втором проходе обгоняет вторые треки Яндекса. В
  `artistCache` добавлено поле `scTracks`, попадание в кэш тоже подмешивает SC.
  iTunes-радио запускается только если не нашлось ни Яндекса, ни SoundCloud.
- **`onlineWaveCandidates`**: `selectOnline` берёт `ceil(limit*ratio)+10`
  кандидатов (запас для вторых треков Яндекса), затем
  `interleaveOnlineSources(picked, { head: 3, target: ceil(limit*ratio) })`.
- **`/wave` для готовой персональной волны**: `share = 1` (вместо 0.75) —
  каталог теперь **только запас**, если онлайна (Яндекс + SoundCloud) не
  хватило на `limit`. `pruneGuarded` не удаляет `online === true` по
  cooldown: онлайн уже прошёл мягкий `relaxCooledOnline`, иначе после бленда
  исчезали Яндекс/SoundCloud и оставался каталог.
- **`scDownloadOnce` + `scDownload`**: один повтор через 250 мс с
  `resetScClientCache()` (лечит разовый 502/устаревший `client_id`).
  `scDownloading` вынесен на верхний уровень модуля рядом с `ytDownloading`
  (раньше `warmScWave`-таймер падал `ReferenceError` и ронял хаб).
- **`warmScWave(rows, max = 3)`**: после ответа `/wave` в фоне прогревает
  первые 3 SoundCloud-трека через `ensureScFile` (600 + i*900 мс), чтобы к
  моменту их включения файл уже лежал в кэше.
- **`MANGO_SC_WAVE=0`**: отключает SoundCloud в `startOnlineRefresh`
  (используется офлайн-фикстурами тестов, чтобы не запускался реальный
  yt-dlp; в приложении флаг не задан).

`tools/wave-online.test.mjs`, `tools/taste-guards.test.mjs`:
- тесты на `orderCatalogByReadiness`, `spreadCatalogInWave`,
  `relaxCooledOnline`, соавторов в `skippedArtistCooldowns`,
  `artistCreditKeys` / `isCooledArtistName`.
- тесты на `scArtistMatches`, `soundcloudOnlineWaveItem` и
  `interleaveOnlineSources` (включая случай, когда `selectOnline` поставил
  SoundCloud первым — первые слоты всё равно Яндекс).

`tools/wave-seed-http.test.mjs`, `tools/wave-lab-http.test.mjs`:
- офлайн-хабы фикстур получили `MANGO_SC_WAVE: '0'` — иначе новый
  SC-поиск в harvest уходил в реальный yt-dlp/лог и тесты падали по
  `ECONNRESET`/таймауту. Проверки языка/онлайн-добора не ослаблялись.

`web/src/mango/App2.tsx`:
- `onContextMenu={e => current && openCtx(e, current)}` добавлен на весь
  `<footer className="player">`. Теперь ПКМ по любому пустому месту нижней
  панели (центр с кнопками и прогрессом, правая зона, фон) открывает меню
  текущего трека; обработчик `.now` сохранён, вложенные вызовы гасятся
  `stopPropagation` в `openCtx`. Если трек не выбран, меню не открывается.
- `web/src/mango/playback.test.tsx`: тест «ПКМ по пустому месту панели
  открывает меню текущего трека» (`.center` и сам `footer`, закрытие по Esc).

## Замеры на изолированной копии живого профиля

Копия `data` + кэш `yt`/`sc` в `.tmp/live-319-test` (после теста удалена),
отдельный `hub-server.mjs` на порту 4597, `EMBEDDER_URL=http://127.0.0.1:9`,
`YT_WARM_MAX=0`, `YT_AUDIO_BUDGET=12000`; живые данные не менялись.
`limit=24`, `novelty=0.3`.

| Состояние | Состав | Время ответа `/wave` |
|---|---|---|
| До правок 2.3.19 (жёсткий cooldown, без мягкого fallback) | 21 каталог + 1 Яндекс, `onlineCount=1`, соседних каталожных пар **19** | 5,17 с (холодный пул) |
| 2.3.19, первый запрос после старта хаба (SC-урожай ещё собирается) | 24 трека: **18 Яндекс + 6 каталог**, `onlineCount=18`, соседних пар **0** | 3,1–3,8 с |
| 2.3.19, прогретый пул, `salt=777001` | 24 трека: **18 Яндекс + 6 SoundCloud**, каталога **0**, `onlineCount=24` | 0,5–0,9 с |
| 2.3.19, прогретый пул, `salt=424242` | 24 трека: **18 Яндекс + 6 SoundCloud**, каталога **0**, `onlineCount=24` | 0,5–1,8 с |

Порядок источников в прогретой волне (пример): `Y Y Y Y S Y Y S Y Y Y S Y Y Y S Y Y S Y Y Y Y S` —
первые слоты занимает быстрый Яндекс, SoundCloud равномерно подмешан дальше
(6 из 24), каталожных слотов нет вовсе: каталог подключается только если
онлайна не хватило на `limit`. Холодный первый запрос успевает до
завершения SC-урожая, поэтому в нём 18 Яндекс + 6 каталога; на прогретом
пуле состав стабильно 18 + 6.

SoundCloud-воспроизведение (`/sc-audio?u=<permalink>`):
- холодный `Range: bytes=0-2047` — **206 `audio/mp4`** за **7,9 с**
  (yt-dlp качает HLS-поток целиком; прямой API SoundCloud отдаёт только HLS,
  progressive-транскодинга нет);
- повторный запрос того же трека — **206 за 6 мс** (файл уже в кэше);
- до добавления повтора первый холодный запуск давал 502 за 1,5 с (устаревший
  `client_id`/разовый сбой HLS), теперь `scDownload` повторяет один раз со
  свежим `client_id` и отдаёт 206;
- `warmScWave` прогревает первые 3 SC-трека волны, поэтому ранние SC-слоты
  обычно уже в кэше к моменту включения.

## Spotify — разведка и следующий этап

В 2.3.19 Spotify **не подключён**: без авторизации/ключей Web API закрыт
(`api.spotify.com/v1/playlists/…` → 401), а полный звук Spotify защищён DRM
(прямого аудиопотока нет). Проверено с хоста в РФ: публичный embed
`open.spotify.com/embed/playlist/<id>` отвечает HTTP 200, но
`pageProps.status=451` (geo-block), треклиста нет; `open.spotify.com/oembed`
даёт только название/обложку/iframe, без треков и превью. `get_access_token`
/ `api/token` без аккаунта не работают (403/400). Превью-URL `p.scdn.co`
(30-секундные MP3 96 kbps) играют, но вне РФ их неоткуда получить; обложки
`i.scdn.co` из РФ дают TCP reset. Вне РФ embed-снимок отдаёт до 50 треков
плейлиста, у 49 из 50 есть `audioPreview.url` — то есть импорт публичных
плейлистов Spotify возможен только вне РФ (или через прокси/VPN), а лайки и
приватные плейлисты — только через OAuth пользователя.

Что уже подготовлено отдельным модулем (в 2.3.19 не подключён к UI и волне):
- `tools/spotify.mjs` — без секретов, сеть только через инжектируемый
  `fetchImpl`: `parseSpotifyUrl`, `parseSpotifyEmbed`, `fetchSpotifyEmbed`,
  `fetchSpotifyOembed`, `fetchSpotifyPlaylist`, `selectSpotifyTracks`,
  `parseSpotifyApiPlaylist`, `parseSpotifyApiSavedTracks`, `toCatalogTracks`,
  `spotifyTrackQueries`, `resolveSpotifyFullSound`, `SPOTIFY_CAPABILITIES`.
  При geo-block бросает `SpotifyError('geo-blocked', {status:451, meta})`.
- `tools/spotify.test.mjs` — 15 офлайн-тестов на фикстурах, **15 pass**.
- План подключения (импорт по ссылке в онбординге/приложении, generic-merge
  в каталог-плейлисты, полный звук через поиск SoundCloud/YouTube) —
  `.tmp/spotify-integration.md`. Spotify как источник волны с полноценным
  звуком невозможен; 30-секундные превью в волну не включаем.

## Проверки

- `node --check tools/hub-server.mjs tools/wave-online.mjs tools/taste-guards.mjs` — ок.
- Целевые: `node --test tools/wave-online.test.mjs tools/taste-guards.test.mjs
  tools/yt-hybrid.test.mjs` — **82 pass, 0 fail**.
- Полный бэкенд: `node --test --test-concurrency=2 tools/*.test.mjs` —
  **1754 теста, 1739 pass, 15 skip, 0 fail**, `EXIT=0` (лог
  `.tmp/full-backend-tests-2.3.19c.out`, длительность ~77 с).
- Фронтенд: `node node_modules/vitest/vitest.mjs run src/mango/playback.test.tsx
  src/mango/search.test.tsx` — **2 файла, 165 тестов, 165 pass, 0 fail**
  (`playback.test.tsx` — 127, включая новый тест ПКМ в плеере).
- Волна на изолированной копии профиля: см. таблицу выше, 3 соли, 0 соседних
  каталожных пар, 18 Яндекс + 6 SoundCloud на прогретом пуле, каталога 0.
- Отладочные логи `MANGO_WAVE_DEBUG`/`wave-debug` из `hub-server.mjs` и
  `wave-online.mjs` удалены.
- Копия `.tmp/live-319-test` (включая копию токена) удалена; порт 4597 закрыт.

## Сборка 2.3.19

- `node tools/build-hub-exe.mjs` — `build/mango-hub.exe` 101 509 448 байт,
  встроенная проверка: `/health ok`, `/stations — 46 станций`, `/wave — трек выдан`;
  SHA-256 `8719A0BF9FD6CC52B31BAC5C6930CE4CA805FD79CBB465E0CAE564679AE1D707`,
  совпадает с `web/src-tauri/target/release/mango-hub.exe`.
- Tauri-сборка из `web`: `Mango Music_2.3.19_x64-setup.exe` (217 648 088 байт,
  FileVersion и ProductVersion `2.3.19`), SHA-256
  `1C8F91F5CF44367D27E55D9097A33ED11457613C1AA3694657F7CAA58FCFABF7`;
  `mango-music.exe` (15 453 184 байт, ProductVersion `2.3.19`), SHA-256
  `0B1587ECC6EAF6DF6A0B1BC233237A9E721E9C7B7C87065C0E5510C3A4F71ECF`.
  Сборка завершилась с `EXIT=1` только на шаге подписи (нет
  `TAURI_SIGNING_PRIVATE_KEY` — ожидаемо, подпись делает пользователь через
  `Sign-Mango.cmd`).
- Релизная папка:
  `C:/Users/bkmz214/Desktop/deep/mango-release-2.3.19/` —
  `Mango-Music_2.3.19_x64-setup.exe` (новый установщик с SoundCloud),
  `MangoMusic.exe`, `Release-Notes.md`, `Sign-Mango.cmd` (обновлён под
  новый SHA-256 установщика; версия 2.3.19). Старые файлы и хэши заменены.

