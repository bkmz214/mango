# live-wave: Live wave: signals, catalog growth, first-run, packaging

- **Tags**: wave, signals, first-run
- **Status**: doing · 2026-11-27 12:18:21 · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57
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
