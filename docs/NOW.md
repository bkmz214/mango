# Сейчас

Одна страница состояния. Не история — история в `docs/DESIGN-NEXT-CHAT-*.md`.
Обновлять при смене курса, а не каждый чат.

**Обновлено:** 2026-12-10, 22:50 (чат №28)

---

## Главное

**Приложение готово к чужому ПК по коду: путь, порт и сервис больше не
литералы. Дыру «подделка с верной длительностью» закрыть дешёвым способом
нельзя — замерено, отказ от гейта обоснован.**

```
тесты 905 pass, 0 fail (+7 к 898)
check-installed  зелёный (три сервиса, без системных Node и Python)
check-ui-error   экран ошибки рисуется
```

### Что сделано в чате №28

| # | Что | Где |
|---|---|---|
| A1 | Путь библиотеки из конфига, а не литерал | `lib.rs` (`library_dir`), `config.mjs` (`insideLibrary`), `hub-server.mjs:4497` |
| A2 | Navidrome получает путь ДО сканирования | `lib.rs` `ensure_navidrome_toml` |
| A3 | Мастер показывается на пустой папке | `config.mjs` `suggest`, `Setup.tsx` |
| A4 | Белого экрана больше нет | `web/src/ErrorBoundary.tsx`, `tools/check-ui-error.mjs` |
| A5 | Состояние сервисов видно человеку | `lib.rs` `service_state` → `services.json` → `/health` → баннер |
| A6 | Порт проверяется по владельцу | `lib.rs` `probe_service` |
| D1 | Воспроизводимая сборка релиза | `tools/build-release.mjs`, `docs/BUILD-AND-SHIP.md` |

### Замер по дыре (не сделано намеренно)

`docs/AUDIO-FINGERPRINT-MEASUREMENT.md`. Коротко: сравнение с 30-секундным
превью Deezer/iTunes **не даёт чистого разделения**. У хардстайла два эталона
ОДНОГО трека не совпадают друг с другом (−0.05), а верный трек даёт 0.39–0.58.
Порог поставить нельзя → гейт в импорт не ставим: ложный отказ удалил бы
нормальный трек.

План из `DESIGN-NEXT-CHAT-28.md` (эталон из Яндекса) был верным: там полный
трек и зазор 0.90–0.98 против 0.03–0.09.

---

## Что осталось

| # | Что | Как |
|---|---|---|
| **1** | 6 файлов библиотеки | `node tools/library-audit.mjs --audio "<название>"` |
| **2** | Аудит всей библиотеки | `node tools/library-audit.mjs` |
| **3** | slowed/sped не той версии (7 из 12) | тот же инструмент |
| **4** | Дыра с подделкой | Яндекс-эталон фоном, `AUDIO-FINGERPRINT-MEASUREMENT.md`, раздел «если надо закрыть» |
| 5 | Без VPN | часть C плана: сначала перерезолв на 503 (это баг, а не блокировка) |

Битые файлы (старая копия рядом как `*.mp3.bad-20261210`):

```
fortexe - Tous les mêmes - Slowed + Bass Boost
Late Night Drive - b2b (best part only)
NTLXSQ_ - MONTAGEM POLYCHROME
PLAYA SSK - exhale
nashi - SENTIMENTO
RONVXER - SO SOO FUNK (Ultra Slowed)   ← ЕСТЬ на диске, 3 686 753 Б
```

---

## Проверки

```
node --test tools/*.test.mjs   905 pass, 0 fail
node tools/check-ui-error.mjs  ок
node tools/check-installed.mjs ок (без системных Node и Python)
node tools/build-release.mjs --only-check  ок
```

Сборка и выдача — `docs/BUILD-AND-SHIP.md`. Одна команда:
`node tools/build-release.mjs`.

**`wave-eval` без `--now` не годится как порог:** замер зависит от `Date.now()`
и от объёма истории. При 236 событиях было 62, при 290 стало 48 — другой вход,
не регрессия. С фиксированным `--now` воспроизводится.

Сборка приложения — **`src-tauri` внутри `web/`**, в прошлых доках путь был
неверный:

```bash
source tools/rust-env.sh
cd web && npm run build
cd web/src-tauri && cargo build --release
cp target/release/mango-music.exe ../../MangoMusic.exe
```

Хаб: `node tools/build-hub-exe.mjs` → `build/mango-hub.exe`.

---

## Отложено осознанно

- Мобильный брейкпоинт (ниже 980px адаптива нет).
- `reason` в API для внешних клиентов.
- Профиль по времени суток — мало данных.
- Коллаборативный сигнал — нет базы пользователей.
- `perArtist` × число направлений вкуса — на 2 направлениях не воспроизводится
  (30 волн, максимум 2 трека у артиста), достижимо при 4+.
- Прокси и без-VPN — часть C плана, владелец сказал «потом».
- Подпись и автообновление — `docs/BUILD-AND-SHIP.md`, «чего в поставке нет».

## Жёсткое ограничение

**Яндекс Музыка — только импорт библиотеки.** Не источник воспроизведения.
Решение владельца, проверено в чате №22 (сделал и откатил).

## Где что лежит

- Запреты и пороги — `CONSTRAINTS.md`.
- План на несколько частей — `docs/PLAN-READY-FOR-OTHERS.md`.
- Сборка и выдача — `docs/BUILD-AND-SHIP.md`.
- Замер по дыре — `docs/AUDIO-FINGERPRINT-MEASUREMENT.md`.
- История решений — `docs/DESIGN-NEXT-CHAT-28.md`, `27`, `26`.
- Инструмент аудита — `tools/library-audit.mjs` (+ `.test.mjs`).
