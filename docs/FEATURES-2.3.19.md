# Mango Music 2.3.19 — быстрый старт каталога и онлайн снова в начале волны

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

`tools/wave-online.test.mjs`, `tools/taste-guards.test.mjs`:
- тесты на `orderCatalogByReadiness`, `spreadCatalogInWave`,
  `relaxCooledOnline`, соавторов в `skippedArtistCooldowns`,
  `artistCreditKeys` / `isCooledArtistName`.

`web/src/mango/App2.tsx`:
- `onContextMenu={e => current && openCtx(e, current)}` добавлен на весь
  `<footer className="player">`. Теперь ПКМ по любому пустому месту нижней
  панели (центр с кнопками и прогрессом, правая зона, фон) открывает меню
  текущего трека; обработчик `.now` сохранён, вложенные вызовы гасятся
  `stopPropagation` в `openCtx`. Если трек не выбран, меню не открывается.
- `web/src/mango/playback.test.tsx`: тест «ПКМ по пустому месту панели
  открывает меню текущего трека» (`.center` и сам `footer`, закрытие по Esc).

## Замеры на изолированной копии живого профиля

Копия `data` + кэш `yt` в `.tmp/live-319-test` (после теста удалена), отдельный
`hub-server.mjs` на порту 4597, `EMBEDDER_URL=http://127.0.0.1:9`,
`YT_WARM_MAX=0`, `YT_AUDIO_BUDGET=12000`; живые данные не менялись.
`limit=24`, `novelty=0.3`.

| Состояние | Состав | Время ответа `/wave` |
|---|---|---|
| До исправления (в тестовой копии, с новым cooldown соавторов, без fallback) | 21 каталог + 1 Яндекс, `onlineCount=1`, соседних каталожных пар **19** | 5,17 с (холодный пул), 1,44 с |
| 2.3.19, первый запрос (пул собирается) | **17 Яндекс + 1 локальный + 5 каталог** (`n=23`), `onlineCount=18`, соседних каталожных пар **0** | 2,71 с |
| 2.3.19, прогретый пул, `salt=424242` | 24 трека: **18 Яндекс + 5 каталог + 1 локальный**, `onlineCount=18`, соседних пар **0**, первый каталог — слот 4 | 0,60 с |
| 2.3.19, прогретый пул, `salt=777001` | то же; первый каталог — слот 4 | 0,47 с |
| 2.3.19, прогретый пул, `salt=99123` | то же; первый каталог — слот 4 | 0,56 с |

Порядок источников в прогретой волне (salt 777001):
`Y Y Y Y C Y Y Y C L Y Y Y C Y Y Y C Y Y Y C Y Y` — 5 каталожных слотов
разведены по 4, 9, 13, 17, 21, ни одного соседнего; локальный слот встал
на 10-е место, порядок онлайна сохранён.

Замечание: в копии профиля онлайн-пул холодный и собирается 17 затравками,
поэтому 17–18 яндекс-слотов; на прогретом живом пуле состав будет 18/6
(доля 0.75) при том же равномерном разведении каталога.

## Прочие источники (ВК и другие) — разведка

- **ВКонтакте.** Установленный `yt-dlp 2026.10.26` (`C:/ffmpeg/bin/yt-dlp.exe`)
  имеет только `vk`, `vk:uservideos`, `vk:wallpost` — это видео и посты, а не
  музыкальный каталог. ВК-аудио закрыто: нужен токен/логин пользователя и
  неофициальные методы; в проект его подключать без согласия пользователя и
  проверенного способа нельзя.
- **SoundCloud** уже есть в проекте: `scSearch` (прямой API + fallback yt-dlp)
  используется в поиске и как фолбэк `/yt-audio`; `sc-audio` отдаёт полный
  файл. В волну как радио-источник по затравкам он пока не входит — это
  главный кандидат на 2.3.20 (жанр phonk/hardtekk/slowed богат ремиксами,
  slowed-версиями и андеграундом).
- **YouTube** уже используется как основной фолбэк каталога и фолбэк для
  iTunes-треков (`yt-audio`), а `ytSearch` есть в `hub.mjs`; как отдельный
  онлайн-источник волны (поиск по артисту) он не подключён и добавляет
  задержку/бот-чек.
- **iTunes / Deezer** в проекте дают только 30-секундные превью (полный звук
  для них берётся через YouTube); как полноценный источник полных треков не
  подходят.
- **Вывод:** без ВК расширять онлайн можно SoundCloud-радио (поиск по
  затравкам → `sc-audio`) и YouTube-поиском для артистов, которых нет в
  Яндексе. Это следующий этап (2.3.20), в 2.3.19 не входит.

## Проверки

- `node --check tools/hub-server.mjs tools/wave-online.mjs tools/taste-guards.mjs` — ок.
- Целевые: `node --test tools/wave-online.test.mjs tools/taste-guards.test.mjs
  tools/yt-hybrid.test.mjs` — **79 pass, 0 fail**.
- Полный бэкенд: `node --test --test-concurrency=2 tools/*.test.mjs` —
  **1751 тест, 1736 pass, 15 skip, 0 fail**, `EXIT=0` (лог
  `.tmp/full-backend-tests-2.3.19.out`, длительность ~81 с).
- Фронтенд: `node node_modules/vitest/vitest.mjs run src/mango/playback.test.tsx
  src/mango/search.test.tsx` — **2 файла, 165 тестов, 165 pass, 0 fail**
  (`playback.test.tsx` — 127, включая новый тест ПКМ в плеере).
- Волна на изолированной копии профиля: см. таблицу выше, 3 соли, 0 соседних
  каталожных пар, 17–18 яндекс-слотов.
- Отладочные логи `MANGO_ONLINE_DEBUG` из `hub-server.mjs` удалены.
- Копия `.tmp/live-319-test` (включая копию токена) удалена; порт 4597 закрыт.

## Сборка 2.3.19

- `node tools/build-hub-exe.mjs` — `build/mango-hub.exe` 97 МБ, встроенная
  проверка: `/health ok`, `/stations — 46 станций`, `/wave — трек выдан`;
  SHA-256 `1176BF02F8E9EE2ECB86249C620D216B57CDE6287F3A2A6FDF75F62DE9787124`.
  Хэш совпадает с `web/src-tauri/target/release/mango-hub.exe` (тот же файл).
- Tauri-сборка из `web`: `Mango Music_2.3.19_x64-setup.exe` (217 648 494 байт,
  FileVersion и ProductVersion `2.3.19`), SHA-256
  `59E09C04ED046CAD8AF95EC33473385DF1EB85BBC03CDC06F8D0A09481297283`;
  `mango-music.exe` (15 453 184 байт, ProductVersion `2.3.19`), SHA-256
  `03C7F11BE9D567EAED34038A463277AB0E3944B434385D01AAABC73C84B359CB`.
  Сборка завершилась с `EXIT=1` только на шаге подписи (нет
  `TAURI_SIGNING_PRIVATE_KEY` — ожидаемо, подпись делает пользователь через
  `Sign-Mango.cmd`).
- Релизная папка:
  `C:/Users/bkmz214/Desktop/deep/mango-release-2.3.19/` —
  `Mango-Music_2.3.19_x64-setup.exe`, `MangoMusic.exe`, `Release-Notes.md`,
  `Sign-Mango.cmd` (1076 байт, CRLF; проверяет SHA-256 и версию 2.3.19).
