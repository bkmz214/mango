# Mango Music 2.3.20 — исправлены обложки SoundCloud

Дата: 01.01.2027.

## Проблема

После перехода поиска SoundCloud на прямой `api-v2.soundcloud.com` (2.3.19)
обложки SoundCloud-треков в плеере стали мыльными, а у части треков
показывались чужие фото:

1. `mapScCollection` (`tools/sc-direct.mjs`) брал `artwork_url` как есть. API
   SoundCloud отдаёт его в размере `-large.jpg` — это **100×100 px**
   (например, `artworks-yo4V5y4rwz9x6nYr-zC0dcQ-large.jpg`, 4,5 КБ). В плеере
   обложка растягивается примерно до 400–430 px, поэтому выглядела размытой.
   Проверено на треке `Eternxlkz — SENTE MAIS`: `-large` 100×100 (4 538 байт),
   `-t300x300` 300×300 (30 493 байта), **`-t500x500` 500×500 (71 046 байт)**,
   `original` 736×736 (86 255 байт) — все отдают HTTP 200.
2. Если `artwork_url` у трека `null`, подставлялся `user.avatar_url` —
   аватар загрузчика, а не обложка трека (часто случайное лицо или
   `default_avatar_large.png`).

## Что изменено

- `tools/sc-direct.mjs`:
  - добавлена `scArtworkUrl(raw)`: для ссылок `…/artworks-…-large.jpg`
    (также `badge`, `tiny`, `small`, `crop`, `mini`, `original`, `tNxN`)
    подставляет размер `-t500x500`, сохраняя расширение и query; чужие
    ссылки и пустые значения не трогает;
  - `mapScCollection`: `cover: scArtworkUrl(t.artwork_url)` — без fallback на
    `user.avatar_url`. Если обложки нет, фронт показывает своё место-заглушку.
- `tools/hub.mjs`: fallback-путь `scSearch` через yt-dlp также нормализует
  `cover` через `scArtworkUrl(...)` (раньше брал последний thumbnail как есть).
- `tools/sc-direct.test.mjs`: +2 теста — `scArtworkUrl` (large/badge/query/
  уже t500x500/чужие/пустые) и `mapScCollection` (обложка апгрейдится, при
  `null` аватар не подставляется).
- Версия поднята до `2.3.20` (`web/package.json`, `web/src-tauri/Cargo.toml`,
  `web/src-tauri/Cargo.lock`, `web/src-tauri/tauri.conf.json`).

## Проверки

- Живой запрос `scSearchDirect('Eternxlkz SENTE MAIS')` вернул
  `https://i1.sndcdn.com/artworks-yo4V5y4rwz9x6nYr-zC0dcQ-t500x500.jpg`
  (500×500) — совпадает с обложкой, которая была в плеере, но теперь чёткая.
- `node --test tools/sc-direct.test.mjs tools/wave-online.test.mjs` — **48 pass, 0 fail**.
- Полный бэкенд: `node --test --test-concurrency=2 tools/*.test.mjs` —
  **1771 тест, 1756 pass, 15 skip, 0 fail**, `EXIT=0` (лог
  `.tmp/full-backend-tests-2.3.20.out`, ~74 с).
- `node tools/build-hub-exe.mjs` — `build/mango-hub.exe` 101 509 960 байт,
  `/health ok`, `/stations — 46`, `/wave — трек выдан`; SHA-256
  `4BCA2C1AA897AF63815F9A13E5965BBF55CD0F4090C863975D33D0B4BDCC6A81`.
- Tauri-сборка 2.3.20: `Mango Music_2.3.20_x64-setup.exe`,
  `ProductVersion`/`FileVersion = 2.3.20`; сборка завершается `EXIT=1` только
  на шаге подписи (нет `TAURI_SIGNING_PRIVATE_KEY` — ожидаемо).
- Релизная папка: `C:/Users/bkmz214/Desktop/deep/mango-release-2.3.20/`.
