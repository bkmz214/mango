# Онбординг «Премьера» Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Заменить онбординг Mango Music на кинематографическую «Премьеру» с равноправным выбором на старте, сохранив все прежние сценарии, запросы и тесты.

**Architecture:** Бизнес-логика остаётся в `Onboarding.tsx`; новые презентационные компоненты и чистый помощник выбора обложек выносятся в `web/src/mango/premiere/`. Старый `onboarding.css` остаётся для `ProfileBackup` и шага Яндекса, новый стиль подключается отдельным `premiere.css` с классами `.pr-*` и токенами темы.

**Tech Stack:** React + TypeScript, Vite, Vitest + Testing Library, CSS/SVG без новых зависимостей.

**Spec:** `docs/superpowers/specs/2026-12-30-premiere-onboarding-design.md`

## Global Constraints

- Не менять `App2.tsx`, `ProfileBackup.tsx`, `FirstRunHardware.tsx`, `tools/*`, API, формат профиля и версии до релизного шага.
- Не менять существующие запросы, `requestId`, тела `/onboarding/choice`, логику импорта и опроса; все прежние сценарии `Onboarding.test.tsx` должны остаться покрытыми.
- Реальные обложки из `cover_url` и `picks[].cover`, без выдуманных названий альбомов; битые изображения и пустые данные дают процедурный fallback.
- Тема/акцент: использовать `--bg`, `--txt`, `--line`, `--accent`, `--accent-2`, `--accent-ink`; не хардкодить оранжевый как единственный акцент.
- Никаких новых зависимостей, звука, canvas/WebGL и блокирующих анимаций; `prefers-reduced-motion: reduce` отключает движение.
- Никаких изменений живых сервисов и пользовательских данных; тесты и сборка — без звука.
- Версия новой сборки — **2.1.0** (не 3.0.0); тег и публикация — только после отдельного «выкладывай».

## Review Focus

- Первый экран без Tauri: ссылка восстановления скрыта, обе карточки выбора работают, пропуск вызывает `onDone(null)`.
- Битые/пустые обложки: `onError` и отсутствие данных дают процедурный fallback без сломанной иконки и сдвига сетки.
- Кнопка «Собрать волну» на шагах жанров/артистов: скрыта без выбора, при выборе шлёт тот же `choice`, не запускает второй запрос при повторном клике и не ломает повтор после ошибки.
- Минимальное окно 980×640 и `prefers-reduced-motion`: все действия доступны, основная область прокручивается, декор не перекрывает фокус.
- Прогресс/статус анализа: доступные имена `progressbar`, живой статус, кнопка перехода и потеря ответа работают как до редизайна.

---

### Task 1: помощник реальных обложек

**Files:**
- Create: `web/src/mango/premiere/premiereCovers.ts`
- Test: `web/src/mango/premiere/premiereCovers.test.ts`

**Interfaces:**
- Produces: `pickDeckCovers({ clusters, selected, picks, limit }): string[]` — уникальные непустые URL в порядке: выбранные жанры → обложки выбранных песен → остальные жанры; `limit` ограничивает длину; ключ жанра `cluster.tag || cluster.id`.

- [ ] **Step 1: Написать падающие тесты** на приоритет, дедупликацию, пустые/битые значения, `limit: 0`, `limit` больше числа обложек.
- [ ] **Step 2: Запустить** `npm --prefix web test -- premiereCovers` и убедиться, что модуль ещё не существует.
- [ ] **Step 3: Реализовать `pickDeckCovers`** без сети и без генерации URL; типы `DeckCluster { id:number; tag?:string; cover_url?:string|null }`, `DeckPick { cover?:string }`, `DeckSelected = (string|number)[]`.
- [ ] **Step 4: Запустить тест** и убедиться, что все кейсы проходят.
- [ ] **Step 5: Commit** `feat: выбор реальных обложек для «Премьеры»`.

### Task 2: оболочка «Премьеры» и стартовый экран

**Files:**
- Create: `web/src/mango/premiere/PremiereShell.tsx`
- Create: `web/src/mango/premiere/premiere.css`
- Create: `web/src/mango/premiere/CoverDeck.test.tsx`
- Modify: `web/src/mango/Onboarding.tsx`
- Test: `web/src/mango/Onboarding.test.tsx`

**Interfaces:**
- Consumes: `pickDeckCovers`.
- Produces: `PremiereBackdrop`, `PremiereBrand`, `PremiereTopbar`, `PremiereDock`, `CoverDeck`; `CoverDeck` принимает `{ covers, limit, layout: 'hero'|'finale' }`, рисует `<img src>` для URL и процедурный `.pr-proc-*` при отсутствии/ошибке.

- [ ] **Step 1: Написать тесты `CoverDeck`** на реальные `img` и fallback при `onError`, и обновить стартовые тесты `Onboarding` под копию «Выбрать жанры и артистов» / «Пропустить и слушать»; добавить проверки скрытия восстановления вне Tauri и двух равноправных кнопок.
- [ ] **Step 2: Запустить тесты** и зафиксировать падение.
- [ ] **Step 3: Реализовать `PremiereShell.tsx` и `premiere.css`**: атмосфера, SVG-волны, винил, обложки, верхняя панель, степпер, dock, кнопки, фокус, `prefers-reduced-motion`, адаптив.
- [ ] **Step 4: Переписать стартовый экран `Onboarding.tsx`** на `PremiereShell`, подключить `pickDeckCovers` по `clusters` (`limit:5`), сохранить `ProfileBackup` и `onDone(null)`, `onDone` не менять.
- [ ] **Step 5: Запустить** `npm --prefix web test -- Onboarding CoverDeck` и добиться зелёного.

### Task 3: жанры, артисты и быстрый сбор

**Files:**
- Modify: `web/src/mango/Onboarding.tsx`
- Modify: `web/src/mango/premiere/premiere.css`
- Test: `web/src/mango/Onboarding.test.tsx`

**Interfaces:**
- Consumes: `PremiereBackdrop`, `PremiereTopbar`, `PremiereDock`.
- Produces: шаги 1–2 в новой оболочке; быстрый вызов `submitChoice` из dock при `hasChoice`; чипы выбранных жанров; титры артистов с удалением.

- [ ] **Step 1: Добавить тесты**: «Собрать волну» скрыта без выбора на шаге жанров/артистов; с выбором вызывает `/onboarding/choice` один раз; подсказка артиста показывает реальный счётчик; на шаге есть «К артистам»/«К песням»; переходы и сохранение выбора работают.
- [ ] **Step 2: Реализовать шаг жанров** на `cover_url` + `genreTone` fallback, выбранное состояние, dock, поиск и все прежние состояния загрузки/ошибки; обновить копию на «К артистам».
- [ ] **Step 3: Реализовать шаг артистов**: поле, подсказки, реальные счётчики, «уже в волне», правые титры и удаление, адаптивный компактный список; обновить копию на «Кого ты слушаешь?», «К песням».
- [ ] **Step 4: Запустить** `npm --prefix web test -- Onboarding` и исправить падения, не ослабляя старые проверки.
- [ ] **Step 5: Commit** `feat: кинематографический онбординг — выбор, жанры, артисты`.

### Task 4: песни, Яндекс, «Премьера» и адаптив

**Files:**
- Modify: `web/src/mango/Onboarding.tsx`
- Modify: `web/src/mango/premiere/premiere.css`
- Test: `web/src/mango/Onboarding.test.tsx`

**Interfaces:**
- Consumes: `PremiereShell`, `pickDeckCovers`.
- Produces: оболочку для шагов песен/Яндекса, финальный кадр `busy==='profile'` с 4 обложками и кнопкой перехода; компактный `busy==='import'`; сохранённые `progressbar` имена и `role=status`.

- [ ] **Step 1: Добавить тесты** на финальные обложки (выбранные жанры → песни → остальные), фолбэк, сохранение доступных имён прогресса и кнопки перехода; обновить текстовые селекторы существующих тестов на новую копию.
- [ ] **Step 2: Обернуть шаг песен и Яндекс** в новую оболочку, сохранив их логику, запросы, aria-метки и тексты действий; исправить стили выбора/полей в `premiere.css`, не ломая `ProfileBackup`.
- [ ] **Step 3: Сделать финальный кадр** `busy==='profile'`: заголовок «Премьера начинается.», live `stage`, прогресс с прежними именами, `build`, кнопка `onDone(null)`, 4 обложки; `busy==='import'` — компактный статус. Убрать дублирующий пропуск в `busy`/`restoring`.
- [ ] **Step 4: Проверить адаптив 980×640** (прокрутка main, видимый dock, скрытие декоративных чипов), reduced-motion и фокус-кольца.
- [ ] **Step 5: Запустить** тесты `Onboarding`, `CoverDeck`, `premiereCovers`, затем `npm --prefix web run build`.

### Task 5: полная проверка и сборка 2.1.0

**Files:**
- Modify: `web/package.json`, `web/src-tauri/tauri.conf.json`, `web/src-tauri/Cargo.toml`, `web/src-tauri/Cargo.lock`
- Create: release notes / `Sign-Mango.cmd` / installer в новой папке `mango-release-2.1.0` (по образцу 2.0.60).

**Interfaces:**
- Consumes: готовую сборку фронтенда и `tools/build-release.mjs`.
- Produces: установщик 2.1.0, `MangoMusic.exe`, `Release-Notes.md`, `Sign-Mango.cmd`; подписанный `.sig` проверяется ассистентом после запуска пользователем.

- [ ] **Step 1: Прогнать полный набор** `npm --prefix web test -- --reporter=dot` (учесть известный плавающий `downloaded.test.tsx`), `npm --prefix web run build`.
- [ ] **Step 2: Поднять версии** до 2.1.0 в четырёх файлах, `node tools/version-check.mjs`.
- [ ] **Step 3: Собрать установщик** `node tools/build-release.mjs` после остановки Mango пользователем; проверить `check-installed` и комплект поставки.
- [ ] **Step 4: Подготовить `mango-release-2.1.0`** с `MangoMusic.exe`, установщиком, русскими `Release-Notes.md`, `Sign-Mango.cmd`; попросить пользователя запустить подпись, затем проверить `.sig`, SHA-256 и ProductVersion.
- [ ] **Step 5: Коммит релиза** (код + версии + спека/план), без тега и публикации до «выкладывай»; сообщить пути и остаток.
