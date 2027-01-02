# Отдать приложение другому человеку

Одна команда собирает всё, что установщик кладёт рядом с exe, и проверяет
результат на «чистой машине». Без неё релиз собирался руками по памяти, и
пропущенный файл всплывал уже у человека.

```bash
node tools/build-release.mjs            # собрать и проверить
node tools/build-release.mjs --skip-ui  # без пересборки фронта (быстро)
```

---

## Что должно лежать в поставке

Все 10 ресурсов перечислены в `web/src-tauri/tauri.conf.json` → `bundle.resources`.
Скрипт сверяет их наличие **до** сборки: `cargo`/`tauri` на отсутствующем файле
падает невнятно, а человек получает установщик без библиотеки.

| Файл | Размер | Откуда берётся |
|---|---|---|
| `build/mango-hub.exe` | ~100 МБ | `node tools/build-hub-exe.mjs` |
| `build/embedder/mango-embedder/` | ~106 МБ | `node tools/build-embedder-exe.mjs` |
| `embedder/models/audio.onnx*` | 1.2 ГБ | `scripts/get-model-weights.ps1` |
| `bin/` (ffmpeg, ffprobe, python) | 263 МБ | `node tools/fetch-runtime.mjs` |
| `navidrome.exe` | 71 МБ | `node tools/fetch-navidrome.mjs` |
| `navidrome-seed.db` | — | в git |
| `catalog-seed.db` | ~22 МБ | `node tools/make-catalog-seed.mjs` из `data/catalog.db` |
| `seeds.txt`, `data/tempo.json` | — | в git |
| `embedder/requirements-torch.txt`, `tools/yt-extract.py` | — | в git |

**Чего в git нет:** `bin/`, `build/`, `embedder/models/`, `data/` — всё в
`.gitignore`. Свежий клон установщик собрать не может, пока не скачает рантайм.
Это не забывчивость: 1.5 ГБ бинарников в репозитории дороже, чем один скрипт.

---

## Порядок, если собираешь вручную

```bash
# 1. Рантайм (один раз на машине)
node tools/fetch-runtime.mjs        # bin/python + yt-dlp
node tools/fetch-navidrome.mjs      # navidrome.exe

# 2. Свои бинарники
node tools/build-hub-exe.mjs        # ~40 с
node tools/build-embedder-exe.mjs

# 3. Фронт и приложение
cd web && npm run build
cd web/src-tauri && cargo build --release
cp target/release/mango-music.exe ../../MangoMusic.exe

# 4. Проверка «как после установки»
node tools/check-installed.mjs
```

`src-tauri` лежит **внутри `web/`** — в прошлых доках путь был записан неверно.

---

## Что проверяет `check-installed.mjs`

Собирает раскладку установщика в `.tmp/fake-install`, подменяет `LOCALAPPDATA`
на временную папку и запускает приложение **без системных Node и Python**:

- три сервиса поднялись (Navidrome 4533, хаб 4540, эмбеддер 8090);
- данные ушли в `%LOCALAPPDATA%\MangoMusic\data`, а не рядом с exe;
- `config.json`, `navidrome.toml`, `navidrome.db` созданы;
- пароль сгенерирован и принят Navidrome (`/rest/ping` → status ok);
- хаб отвечает `/health`, эмбеддер в состоянии `ok`;
- мастер первого запуска не требует пароль.

Прогонять перед каждой выдачей exe. Он уже ловил «всё собралось, но не
запускается».

---

## Чего в поставке нет и почему

- **Сертификат подписи.** Сейчас самоподписанный (`tools/sign-app.ps1`), корень
  не доверенный → SmartScreen покажет предупреждение. Платный сертификат решает
  это деньгами, а не кодом.
- **Автообновление.** `tauri-plugin-updater` не подключён: каждая правка — это
  новая разноска exe руками. Пока людей мало, дешевле так.
- **Модели MuQ/torch (2.5–4 ГБ).** Скачиваются `scripts/get-model-weights.ps1` только под
  VPN с HuggingFace. В поставке идёт ONNX-путь (`embedder/models/audio.onnx`),
  его хватает для векторов.
- **Системный Node и Python.** Не нужны: `mango-hub.exe` и `mango-embedder.exe`
  собраны со своим рантаймом.

---

## После выдачи

Человек при первом запуске:

1. видит мастер с полем «Папка с музыкой» — папка по умолчанию уже создана
   (`%USERPROFILE%\Music\MangoLibrary`), но если музыка лежит в другом месте,
   её указывают здесь;
2. мастер можно закрыть, ничего не меняя: пустая библиотека — норма, музыка
   докачается сама;
3. если какой-то сервис не поднялся, вверху окна будет строка «Не запустилось —
   …», а не пустой список.

Логи: `%LOCALAPPDATA%\MangoMusic\data\tmp\` (`navidrome-app.log`, `hub-app.log`,
`embedder-app.log`). Состояние сервисов: `data\services.json`.
