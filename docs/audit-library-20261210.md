# Аудит библиотеки: 2026-12-10, перепроверен 2026-12-11

**Инструмент:** `tools/library-audit.mjs --audio`
**Библиотека:** `D:/Music/library/Import`, 48 mp3
**Эталон:** полный трек из Яндекса, до трёх кандидатов на файл
**Пороги:** `DUR_SUSPECT_SEC = 3`, `AUDIO_MATCH_MIN = 0.70`

**Итог: 25 файлов из 48 не то, что написано (52%).**
21 подмена (другая музыка) + 4 «не та версия» (тот же трек, но не slowed).

| Вердикт | Сколько |
|---|---|
| ПОДМЕНА | **21** |
| не та версия | **4** |
| нет в источнике | 1 |
| ок | 22 |

---

## Первый прогон врал, и вот почему — три бага подряд

### 1. Битый URL эталона выглядел как блокировка

Ссылка собиралась из тега `<p>`, **которого в XML download-info нет**.
Подставлялось `undefined`, nginx отвечал **410**. Это списали на троттлинг
Яндекса — и инструмент полдня не мог скачать ни один эталон. Правильный тег —
`<path>`, как в `ym-import.mjs:110`, где скачивание работало всегда.

### 2. Звук сверялся только при расхождении секунд

`if (audio && row.verdict === 'подозрение')` — то есть файлы с совпавшей
длительностью **не проверялись по звуку вовсе**. А дыра была именно там:
`GoldZoro - BLOW HARDSTYLE` (182.1 против 183.1) получил «ок» без единого
сравнения, хотя это подмена с сходством **0.019**.

Первый отчёт на этом и построен: 19 «подмен» (где секунды не сошлись) и
27 «ок», из которых звук не смотрели ни у одного.

### 3. Один кандидат вместо всех версий

`ymSearch()` брал первый результат выдачи. У трека бывает четыре версии
(оригинал, slowed, super slowed, sped up) — если первой стоит не та, верный
трек объявляется подменой. Плюс само имя файла сужало выдачу: на
«DXNOHU - destiny (Super Slowed)» приходил **1** кандидат, на «DXNOHU destiny»
— четыре. Та же болезнь, что суффикс ` audio` в чате №27.

---

## Что теперь делает инструмент

1. `searchVariants()` — несколько запросов (полный, без скобок, без дефисов,
   первые три слова), результаты объединяются по id.
2. Кандидаты сортируются по близости длительности; качаются до трёх,
   с остановкой на уверенном совпадении (≥ 0.85).
3. Звук сверяется **всегда**, а не только при расхождении секунд.
4. `versionKind()` сравнивает версию из названия файла с версией эталона:
   назван slowed — внутри должен быть slowed.

---

## Подмены (21)

| # | Файл | наш, с | источник, с | Сходство |
|---|---|---|---|---|
| 1 | `auragrinderrr - brooklynbloodpop x vacation bible school slow` | 224.6 | 251.0 | 0.006 |
| 2 | `GoldZoro - BLOW HARDSTYLE` | 182.1 | 183.0 | 0.019 |
| 3 | `floorage - ЕСЛИ ТЫ МЕНЯ НЕ ЛЮБИШЬ X HARDTEKK (Super Slowed) @floorage` | 144.3 | 169.0 | 0.023 |
| 4 | `Late Night Drive - b2b (best part only)` | 208.7 | 218.0 | 0.030 |
| 5 | `brxzilec - лепестками слёз (mylancore)` | 260.2 | 194.0 | 0.032 |
| 6 | `Gritos - Trust Me` | 227.4 | 229.0 | 0.033 |
| 7 | `PLAYA SSK - exhale` | 93.6 | 111.0 | 0.038 |
| 8 | `zatmenie - сайт` | 160.0 | 163.0 | 0.040 |
| 9 | `RONVXER - SO SOO FUNK (Ultra Slowed)` | 114.8 | 138.0 | 0.043 |
| 10 | `случайность - Topic - Ты ТАК КРАСИВА` | 110.9 | 130.0 | 0.054 |
| 11 | `dabbackwood - заново` | 96.3 | 90.0 | 0.077 |
| 12 | `NIGHTFXRCE - MONTAGEM ESTRELA POLAR HARDSTYLE (SLOWED)` | 112.7 | 113.0 | 0.087 |
| 13 | `slxughter - fatalism` | 133.4 | 138.0 | 0.097 |
| 14 | `fortexe - Tous les mêmes - Slowed + Bass Boost` | 260.4 | 132.0 | 0.104 |
| 15 | `Astxr - CONGASYATINA` | 89.0 | 100.0 | 0.107 |
| 16 | `nashi - SENTIMENTO` | 106.4 | 118.0 | 0.109 |
| 17 | `foreveryaho - Max Don't Have Sex With Your Ex - Slowed` | 264.2 | 158.0 | 0.133 |
| 18 | `VLNCRSH - LOVEGAME HARDTEKK` | 92.1 | 84.0 | 0.188 |
| 19 | `tienanh109 - X-COOL!` | 103.4 | 115.0 | 0.195 |
| 20 | `Virtuals - Monster - Hardtekk` | 130.4 | 134.0 | 0.274 |
| 21 | `NTLXSQ_ - MONTAGEM POLYCHROME` | 157.6 | 169.0 | 0.424 |

## Не та версия (4)

Тот же трек, но не та версия. Для человека это отдельная беда: он искал
замедленную версию, а внутри оригинал.

| Файл | Названо | Внутри | Сходство | Эталон |
|---|---|---|---|---|
| `DJ TÖRKE - WECK DIE NACHBARN AUF - Slowed` | slowed | original | 0.873 | `WECK DIE NACHBARN AUF / DJ TÖRKE, Lokimitdermaske, DJ FENT` |
| `DXNOHU - destiny (Super Slowed)` | super-slowed | slowed | 0.984 | `destiny (Slowed) / DXNOHU, brxshi` |
| `Moonshine - Illusionary Daytime x Trackmaker - Slowed` | slowed | original | 0.929 | `Illusionary Daytime / Trackmaker / Moonshine, CSVZX` |
| `Sei Lean - NO REPLY (красный флаг) (Slowed)` | slowed | original | 0.976 | `NO REPLY (красный флаг) / Sei Lean, sonnaya.x, NTPV, phonk king` |

## Нет в источнике (1)

`arapovv - Addicted` — в Яндексе не нашлось ни по одному варианту запроса.
Не приговор: возможно, трека там просто нет.

## В порядке (22)

`ANDONIS - YOU DONT KNOW ME HARDTEKK - SUPER SLOWED`, `BONES - TheOceanDoesntCareAboutSwimmingLessons`, `DJ SENSX - zany - slowed`, `DeLoit - DARKNESS`, `Dylan Blake - The sexy you is out uh... Push the feeling on x Hotel room`, `Franz Ferdinand - Take Me Out`, `Human Resource 404 - CAN’T STOP ME`, `KILAKILL - Butterfly Effect`, `Natsajk - Зачем___`, `Rushex - TRAKELLA`, `SH3TLVIZ - Sunset (Slowed)`, `SXLSH - NBA x MYLANCORE`, `SXLSH - panamera x hoodtrap`, `UdieNnx - PURE _ UTOPIA`, `VELER - 2 0 0 1`, `YungMeechy - Дофамин`, `infinitygrain - I kissed a girl hardstyle slow`, `lightprey - Целоваться`, `mightymason - champain`, `nashi - ENIGMA`, `paradoxx1337 - slabost.`, `АДЛИН - Зачем`

---

## Ложных срабатываний нет

Четыре самых спорных случая проверены отдельно по всем кандидатам выдачи —
лучшее сходство 0.276 при пороге 0.70. Ни один не перешёл порог:
`Virtuals - Monster - Hardtekk` (0.276), `slxughter - fatalism` (0.097),
`VLNCRSH - LOVEGAME HARDTEKK` (0.189), `dabbackwood - заново` (0.102).

---

## Что делать

Перекачать 25 файлов. Гейт по звуку (`tools/track-verify.mjs`) встроен в
импорт: каждая загрузка проверяется и при расхождении не попадает в
библиотеку — копируется в `*.mp3.bad-<дата>`.

Бэкапы `*.mp3.bad-20261210` (5 файлов) не трогать: это единственная копия
того, что было.

---

## Как повторить

```bash
node tools/library-audit.mjs --audio            # вся библиотека, ~40 минут
node tools/library-audit.mjs --audio "ENIGMA"   # один трек
```

Код выхода 1, если есть подмены или не та версия — годится для проверки в CI.
