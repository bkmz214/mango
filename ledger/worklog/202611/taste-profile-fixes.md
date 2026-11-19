# taste-profile-fixes: Профиль вкуса: веса жанр/артист, смешивание с поведением, стабильные кластеры

- **Tags**: профиль вкуса, волна, онбординг, векторы
- **Status**: doing · 2026-11-19 21:04:08 · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57
- **Created**: 2026-11-19 18:52:09 · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57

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
     Backfill with: progress log --id taste-profile-fixes --note "...". -->
- 2026-11-19 18:52:09 · new · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · created and claimed
- 2026-11-19 18:56:29 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · Веса 0.6/0.4 + blendProfiles(prior, live, half=12) + снимок центроидов в choice (tools/onboarding.mjs, tools/wave-catalog.mjs, tools/hub-server.mjs); тесты 29/29, коммит 7b14271, ждёт проверки в UI
- 2026-11-19 19:06:39 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · Плитки-жанры: 50 подборок + поиск по подписи/тегу (Onboarding.tsx, onboarding.css, hub limit 60); exe пересобран и скопирован; проверено в UI «фонк» → Фонк+Дрифт-фонк; коммит 3a57844
- 2026-11-19 19:38:16 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · Фоновый досчёт профиля + полоска прогресса (hub /onboarding/progress, globalThis.__onbJob, Onboarding.tsx); проверено в UI 5 артистов/evidence 148; коммит d0c8dfe
- 2026-11-19 19:53:49 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · Качество фонда: tools/catalog-artists.mjs (сидинг по артистам, фильтры, --clean), -142 мусора, +188 треков к 46 артистам, тесты 34/34; коммит fefd9e9
- 2026-11-19 20:09:53 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · Связка контуров: переключатель С новым/Только моё, /wave?scope=own, localStorage; проверено в UI; коммит 2bb1b1f
- 2026-11-19 20:17:25 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · Метки в волне по месту в выдаче (rankCatalog), тесты 35/35; коммит db118ad
- 2026-11-19 20:27:14 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · Пункты 4-5: ensure_embedder в приложении, итог сборки «N из M артистов», бюджет 120с; проверено автостарт 8090 и 1/2 артиста; коммит c90d428
- 2026-11-19 21:04:08 · log · @bkmz214 · e8cf3d5a-d4d5-40d5-9d8a-f62a863d1f57 · Локальные треки в профиле вкуса: buildProfile принимает libVectors (data/library-vectors.json), catalogWave передаёт кэш, /listen досчитывает вектор в фоне (warmLibraryVector). Проверено вживую: лайк локального трека поднял evidence 1.45→3.45, верхний результат — совпавший трек; незекэшированный трек досчитался в фоне (кэш 44). Тесты 36/36, коммит e701e10.
