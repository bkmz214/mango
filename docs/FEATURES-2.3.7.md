# Mango Music 2.3.7 — скачанный трек появляется в библиотеке

Дата: 31.12.2026. Продолжение 2.3.6.

## Проблема

После скачивания `akkiemi — paranoia (mega slowed)` файл лёг в
`Music/Mango Music/Import`, `downloads.json` записался, но во вкладке
«Библиотека» оставалось «Альбомы 0 / Все треки 0».

Разбор живого профиля и логов показал две причины:

1. **В базе Navidrome не было ни одной библиотеки.** В `library` 0 строк,
   сканер на каждом запуске (с 03:28) писал
   `no libraries available for scanning`; `LastScanError` — та же ошибка.
   Шаблон `navidrome-seed.db` был собран до того, как `make-navidrome-seed.mjs`
   научился добавлять строку библиотеки, и остался без неё. Navidrome 0.63.x
   берёт список папок для скана из таблицы `library`, а не из `MusicFolder`.
2. **Хаб обращался к скану по неверному адресу.** В `config.json` адрес
   Navidrome хранится как `http://127.0.0.1:4533/rest`, а `startAndWaitScan`
   добавлял ещё и `/rest/startScan` → запрос уходил на
   `/rest/rest/startScan` и получал 404.

## Исправления

- `tools/library-scan.mjs`: `startAndWaitScan` нормализует `base` — принимает
  и корень `http://host:4533`, и готовый `http://host:4533/rest`; двойного
  `/rest` больше нет.
- `tools/navidrome-library.mjs` (новый): `ensureNavidromeLibrary` проверяет
  таблицу `library`; если она пуста — добавляет строку с реальным путём
  библиотеки, если путь пустой — заполняет его. Идемпотентно, с
  `busy_timeout=5000`, не трогает существующие библиотеки.
- `tools/hub.mjs`: `scanLibrary()` перед сканом вызывает
  `ensureNavidromeLibrary` — любой скан (скачивание, удаление, ручной)
  починит старую базу.
- `tools/hub-server.mjs`: при старте (не в тестовом режиме) проверяет запись
  библиотеки; если она восстановлена — запускает скан с повторами (до 5 раз
  с интервалом 2.5 с), чтобы не проиграть гонку с запуском Navidrome.
- `navidrome-seed.db` пересобран из текущей базы через
  `makeSeed`: содержит ровно одну строку `library` (`id=1`, `path=''`,
  `default_new_users=1`). При старте Navidrome сам подставляет путь из
  `MusicFolder` (проверено на 0.63.2). Файл игнорируется git и попадает в
  установщик как ресурс Tauri.
- `tools/make-navidrome-seed.test.mjs`: тест проверяет, что поставляемый
  шаблон содержит библиотеку по умолчанию (пропускается, если шаблон не
  собран в этом чекауте).

## Проверка

- Юнит-тесты `library-scan` (включая base с `/rest`), `navidrome-library`,
  `make-navidrome-seed`: 14/14.
- End-to-end на временном Navidrome 0.63.2 (порт 4637/4638, временная папка):
  - старая база без `library` → `ensureNavidromeLibrary` (`changed:true`) +
    `startAndWaitScan` с base `/rest` → `ok:true, count:1`,
    `getAlbumList2` вернул альбом с треком `paranoia (mega slowed)`;
  - новый `navidrome-seed.db` → скан сразу после старта → `count:1`.
- `node --test --test-concurrency=2 tools/*.test.mjs`: 1686 тестов, 1671 pass,
  0 fail, 15 skip. Тайминговый `yt-cold` («cold delivery: fast») при большой
  нагрузке изредка флейкует; изолированно 6/6 трижды подряд.
- `npm --prefix web test -- --run`: 63 файла, 541/541.
- `npm --prefix web run build`: успешно.
