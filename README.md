# Mango Music

Локальный музыкальный плеер для Windows: свой каталог, свои рекомендации,
никаких подписок и облаков.

Ставится одним установщиком, работает без интернета после первого запуска.
Данные — каталог, история прослушиваний, вкус, векторы — лежат в
`%LOCALAPPDATA%\MangoMusic` и переживают обновление.

## Что внутри

| Слой | Что делает |
|---|---|
| `web/` | Интерфейс: React + TypeScript + Vite, оболочка на Tauri 2 |
| `web/src-tauri/` | Нативное приложение: поднимает сервисы, трей, окно |
| `tools/` | Хаб на Node: каталог, волна, онбординг, засев, API |
| `embedder/` | Векторы треков: ONNX на CPU, опционально torch+MuQ на GPU |
| Navidrome | Отдача звука и сканирование библиотеки |

Три сервиса на localhost: `4533` — Navidrome, `4540` — хаб, `8090` — эмбеддер.

## Установка

Готовый установщик — в [релизах](../../releases/latest). Один файл, ~1.2 ГБ:
внутри уже лежат ffmpeg, встроенный Python с yt-dlp, Navidrome и модель.

Установщик не подписан сертификатом, поэтому SmartScreen покажет
«Windows защитила ваш компьютер». Это ожидаемо: **Подробнее → Выполнить всё
равно**. Подпись стоит денег ежегодно и не убирает предупреждение полностью,
пока не накопится репутация.

Первый запуск: мастер спрашивает вкус, каталог наполняется в два прохода —
первые ~100 векторов за 10–12 минут, дальше глубина в фоне. Приложение живёт
в трее: крестик прячет окно, выход — в меню иконки.

## Сборка из исходников

Нужны Node 22+, Rust (MSVC toolchain), Python 3.13 для эмбеддера.

```bash
npm --prefix web install
node tools/build-hub-exe.mjs        # хаб в exe
node tools/build-embedder-exe.mjs   # эмбеддер в exe
cd web && npx tauri build           # установщик
```

Модель (`embedder/models/audio.onnx`, 1.2 ГБ) и бинарники (`bin/`, `build/`)
в репозитории не лежат — они собираются и докачиваются локально. Перед сборкой
погасить запущенные `mango-music.exe`, `mango-hub.exe`, `mango-embedder.exe`,
`navidrome.exe`: иначе ошибка 1224 (файл занят).

## Разработка

```bash
node --test tools/*.test.mjs                                    # 638 тестов
cd embedder && ./.venv/Scripts/python.exe -m pytest test_server.py -q
cd web && npm run build
```

Хаб отдельно, не трогая рабочий профиль:

```bash
export MSYS2_ARG_CONV_EXCL="*"
MANGO_DATA_DIR='C:\...\_tmp\testprofile' MANGO_HUB_PORT=4599 node tools/hub-server.mjs
```

Конфиг — `data/config.json` (не в git). Шаблон: `config.example.json`.
Версия формата данных — `schemaVersion` в том же файле, миграции только вперёд.

## Лицензия

GPL-3.0. В поставку входит [Navidrome](https://www.navidrome.org) (GPL-3.0),
поэтому проект наследует ту же лицензию.
