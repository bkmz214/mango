// tools/library-repair.mjs — перекачать файлы, которые не те, что написано.
//
// Зачем. Аудит (`library-audit.mjs --audio`) нашёл файлы, где звук не
// соответствует имени: 21 подмена и 4 «не та версия» из 48. Причина закрыта
// в импорте, но уже скачанное само не исправится.
//
// Главное правило: настоящая библиотека не трогается, пока новый файл не
// прошёл проверку по звуку. Сначала качаем в отдельную папку, проверяем,
// и только потом меняем — старый уходит в `*.bad-<дата>`.
//
// Почему именно так. Первая версия переименовывала файл ДО загрузки. Процесс
// убили по таймауту между шагами, и в библиотеке осталась дыра (файл лежал
// рядом как .bad, но плеер его не видел). Окна «файла нет» быть не должно.
//
//   node tools/library-repair.mjs                 # показать план, ничего не менять
//   node tools/library-repair.mjs --apply         # перекачать всё из отчёта
//   node tools/library-repair.mjs --apply --only "ENIGMA"   # один файл
//
// Отчёт по умолчанию — `_tmp/library-audit/report.json` (его пишет аудит).

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
// versionKind нужен pickReference на уровне модуля, поэтому статически:
// динамический импорт внутри main() до туда не дотягивается.
import { versionKind } from './track-verify.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)
const APPLY = argv.includes('--apply')
const only = argv.filter((a) => !a.startsWith('--') && argv[argv.indexOf(a) - 1] !== '--source')
// Откуда брать замену. YouTube по умолчанию висит без VPN (замер 2026-12-11:
// один трек не скачался за 20 минут), а Яндекс отдаёт 200 и без него.
const srcArg = argv.indexOf('--source')
const SOURCE = srcArg >= 0 && argv[srcArg + 1] ? String(argv[srcArg + 1]) : 'yandex'
const reportArg = argv.indexOf('--report')
const REPORT = reportArg >= 0 && argv[reportArg + 1]
  ? path.resolve(argv[reportArg + 1])
  : path.join(ROOT, '_tmp', 'library-audit', 'report.json')

// Куда качаем. Настоящую библиотеку не трогаем до проверки, поэтому импорту
// подсовываем временный корень: он пишет в <временный>/Import.
const STAGE_ROOT = path.join(ROOT, '_tmp', 'repair-lib')
const STAGE_LIB = path.join(STAGE_ROOT, 'Import')

function fail(msg) {
  console.error('✖ ' + msg)
  process.exit(1)
}

/** Дата для имени бэкапа: 20261211. */
function stamp() {
  return new Date().toISOString().slice(0, 10).replace(/-/g, '')
}

/**
 * Имя файла -> артист и название.
 *
 * Импорт пишет «Артист - Название.mp3», поэтому делим по первому « - ».
 * Если разделителя нет, всё считается названием: так же поступает аудит.
 */
export function splitName(base) {
  const i = base.indexOf(' - ')
  if (i > 0) return { artist: base.slice(0, i).trim(), title: base.slice(i + 3).trim() }
  return { artist: '', title: base.trim() }
}

/** Что в отчёте подлежит перекачке. */
export function repairable(rows) {
  return rows.filter((r) => r.verdict === 'ПОДМЕНА' || r.verdict === 'не та версия')
}

/**
 * Какой трек Яндекса брать за замену.
 *
 * Сначала — совпадение версии: файл назван slowed, значит и качать надо slowed,
 * а не оригинал. Потом уже близость длительности. Без этого «не та версия»
 * превратится в «та же не та версия».
 *
 * @param {string[]} kinds  какие версии вообще бывают
 */
export function pickReference(candidates, base) {
  const want = versionKind(base)
  const withKind = candidates.map((c) => ({ c, kind: versionKind(c.title) }))
  const exact = withKind.filter((x) => x.kind === want)
  // Точная версия есть — берём самый длинный вариант из неё (slowed обычно
  // длиннее оригинала, и это лишний признак, что версия настоящая).
  if (exact.length) {
    exact.sort((a, b) => b.c.duration - a.c.duration)
    return { track: exact[0].c, matched: true }
  }
  // Точной нет — отдаём лучшего из остальных, но помечаем, что версия не та.
  withKind.sort((a, b) => b.c.duration - a.c.duration)
  return { track: withKind[0].c, matched: false }
}

async function main() {
  if (!fs.existsSync(REPORT)) fail('нет отчёта аудита: ' + REPORT + '\nСначала: node tools/library-audit.mjs --audio')
  const rows = JSON.parse(fs.readFileSync(REPORT, 'utf8'))

  let todo = repairable(rows)
  if (only.length) todo = todo.filter((r) => only.some((o) => r.base.toLowerCase().includes(o.toLowerCase())))
  if (!todo.length) {
    console.log('перекачивать нечего: в отчёте нет подмен и не тех версий')
    return
  }

  console.log(`${APPLY ? 'перекачка' : 'план (ничего не меняем, добавь --apply)'}: ${todo.length} файлов, источник ${SOURCE}\n`)
  for (const r of todo) {
    const why = r.verdict === 'ПОДМЕНА'
      ? 'подмена ' + (r.sim != null ? r.sim.toFixed(3) : '?')
      : `назван ${r.want}, внутри ${r.got}`
    console.log(`  ${r.base}  — ${why}`)
  }
  if (!APPLY) {
    console.log('\nничего не изменено. Запусти с --apply, когда решишь.')
    return
  }

  // Настоящий путь читаем ДО подмены корня: иначе будем искать файлы в staging
  // и получим «файла нет» на каждом (эта ошибка уже была).
  // loadConfig() не кэширует — кэш живёт в cfg(), а его вызовет hub.mjs уже
  // после подмены env, поэтому увидит временный корень.
  const { loadConfig } = await import('./config.mjs')
  const realCfg = loadConfig()
  fs.mkdirSync(STAGE_LIB, { recursive: true })
  process.env.MANGO_LIBRARY = STAGE_ROOT
  // Staging тоже уводим в проект. Причина: python-подпроцесс yt-dlp НЕ МОЖЕТ
  // писать в D:\Music (PermissionError), хотя node туда пишет. Из-за этого
  // загрузка с YouTube «висела» 20 минут и падала на .part-файле — сеть была
  // ни при чём. Проверено 2026-12-11: python пишет в проект и в %TEMP%,
  // не пишет в D:\Music\staging и D:\Music\library.
  const stageDir = path.join(ROOT, '_tmp', 'repair-stage')
  fs.mkdirSync(stageDir, { recursive: true })
  process.env.MANGO_STAGING = stageDir
  const [{ cfg }, hub, { readYmToken, verifyBySound, ymFindAll }] = await Promise.all([
    import('./config.mjs'),
    import('./hub.mjs'),
    import('./track-verify.mjs'),
  ])
  const { downloadTrack, ymDownload } = hub

  const libDir = path.join(realCfg.paths.library, 'Import')
  if (!fs.existsSync(libDir)) fail('нет папки библиотеки: ' + libDir)
  const token = readYmToken(realCfg, ROOT)
  if (!token) fail('нет токена Яндекса — без него новый файл нечем проверить, перекачка опасна')
  const ffmpeg = realCfg.paths.ffmpeg
  const day = stamp()
  const refDir = path.join(STAGE_ROOT, 'refs')

  let okCount = 0
  const failed = []

  for (const r of todo) {
    const real = path.join(libDir, r.base + '.mp3')
    if (!fs.existsSync(real)) {
      console.log(`\n— ${r.base}: файла нет, пропускаю`)
      failed.push({ base: r.base, why: 'файла нет' })
      continue
    }
    const backup = real + '.bad-' + day
    if (fs.existsSync(backup)) {
      console.log(`\n— ${r.base}: бэкап уже есть, пропускаю (разбери вручную)`)
      failed.push({ base: r.base, why: 'бэкап уже существует' })
      continue
    }

    console.log(`\n• ${r.base}`)
    const { artist, title } = splitName(r.base)
    try {
      // 1. Качаем во временную папку. Настоящий файл ещё на месте.
      let produced
      if (SOURCE === 'yandex') {
        const cands = await ymFindAll(token, artist, title, 6)
        if (!cands.length) throw new Error('в Яндексе не нашлось')
        const { track, matched } = pickReference(cands, r.base)
        if (!matched) {
          // Версии, которая названа, в Яндексе нет. Качать другую — значит
          // получить ровно то, от чего избавляемся.
          throw new Error('в Яндексе нет версии «' + versionKind(r.base) + '», есть только ' + cands.map((c) => versionKind(c.title)).filter((v, i, a) => a.indexOf(v) === i).join('/'))
        }
        console.log('    источник: ' + track.title + ' (' + track.duration + ' с)')
        produced = await ymDownload({ id: 'ym:' + track.id + ':' + track.albumId, artist, title }, (m) => console.log('    ' + m))
      } else {
        produced = await downloadTrack({ artist, title }, (m) => console.log('    ' + m))
      }
      // 2. Проверяем звук.
      const check = await verifyBySound({ file: produced, artist, title, token, ffmpeg, workDir: refDir })
      if (check.verdict !== 'same') {
        try { fs.rmSync(produced, { force: true }) } catch { /* уже нет */ }
        console.log(`    ✖ не прошло проверку: ${check.reason}`)
        failed.push({ base: r.base, why: check.reason })
        continue
      }
      // 3. Только теперь трогаем библиотеку: старый в бэкап, новый на место.
      fs.copyFileSync(real, backup)
      fs.copyFileSync(produced, real)
      fs.rmSync(produced, { force: true })
      console.log(`    ✓ звук совпал ${check.score.toFixed(3)}, старый -> ${path.basename(backup)}`)
      okCount += 1
    } catch (e) {
      // Библиотека не тронута: качали в сторону. Ничего возвращать не нужно.
      const why = String((e && e.message) || e).slice(0, 140)
      console.log(`    ✖ ${why}`)
      failed.push({ base: r.base, why })
    }
  }

  console.log(`\nготово: ${okCount} из ${todo.length}`)
  if (failed.length) {
    console.log('не удалось:')
    for (const f of failed) console.log(`  ${f.base} — ${f.why}`)
    console.log('\nБиблиотека не тронута для этих файлов. Повтори позже.')
    process.exit(1)
  }
}

if (process.argv[1] && process.argv[1].endsWith('library-repair.mjs')) {
  main().catch((e) => fail(String((e && e.stack) || e)))
}
