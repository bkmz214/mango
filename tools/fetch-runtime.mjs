// tools/fetch-runtime.mjs — бинарники, которые едут вместе с приложением.
//
// Зачем: другу не нужен ни ffmpeg, ни Python с yt-dlp, поставленные руками.
// Но 250 МБ в git не место, поэтому они докачиваются сами.
//
// ГДЕ ЛЕЖАТ: `%LOCALAPPDATA%\MangoMusic\runtime`, а НЕ внутри папки приложения.
// Установщик обновления перезаписывает папку программы, и бинарник, лежащий
// там, терялся бы при каждом апдейте (а если python.exe в этот момент запущен —
// замена падала бы на блокировке файла). В LOCALAPPDATA обновление их не трогает.
//
// КОГДА КАЧАЕМ: только того, чего нет. Есть рабочая система — берём её
// (см. config.mjs), качать 250 МБ незачем. Своя копия появляется, только если
// в системе ничего пригодного нет.
//
//   node tools/fetch-runtime.mjs            # докачать недостающее
//   node tools/fetch-runtime.mjs --check    # только показать состояние
//   node tools/fetch-runtime.mjs --force    # перекачать всё

import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { ROOT, runtimeDir, detectFfmpeg, detectPython, bundledPython } from './config.mjs'

const WIN = process.platform === 'win32'

/** Встроенный Python: yt-dlp живёт на 3.13. */
export const PY_VERSION = '3.13.7'
const PY_URL = `https://www.python.org/ftp/python/${PY_VERSION}/python-${PY_VERSION}-embed-amd64.zip`
/** ffmpeg: статическая сборка без внешних DLL — иначе на чужой машине не стартует. */
const FFMPEG_URL = 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip'

/** Куда ставим: LOCALAPPDATA. Без него (не Windows) — bin/ рядом с проектом. */
export function installDir({ root = ROOT, dir = null } = {}) {
  return dir || runtimeDir() || path.join(root, 'bin')
}

export const paths = (dir) => ({
  dir,
  ffmpeg: path.join(dir, WIN ? 'ffmpeg.exe' : 'ffmpeg'),
  ffprobe: path.join(dir, WIN ? 'ffprobe.exe' : 'ffprobe'),
  python: path.join(dir, 'python', WIN ? 'python.exe' : 'bin/python3'),
  ytDlp: path.join(dir, 'python', 'Lib', 'site-packages', 'yt_dlp'),
  ytMusic: path.join(dir, 'python', 'Lib', 'site-packages', 'ytmusicapi'),
  manifest: path.join(dir, '.runtime.json'),
})

const isFile = (p) => { try { return fs.statSync(p).isFile() } catch { return false } }
const isDir = (p) => { try { return fs.statSync(p).isDirectory() } catch { return false } }

/** Что уже стоит и какой версии. Манифест отвечает на «а не пора ли обновить». */
export function readManifest(dir) {
  try { return JSON.parse(fs.readFileSync(paths(dir).manifest, 'utf8')) || {} } catch { return {} }
}

function writeManifest(dir, patch) {
  const next = { ...readManifest(dir), ...patch, updatedAt: new Date().toISOString() }
  try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(paths(dir).manifest, JSON.stringify(next, null, 2)) } catch { /* не критично */ }
  return next
}

/** Версия yt_dlp внутри указанного Python. Пусто — пакета нет или он сломан. */
export function ytDlpVersion(python) {
  if (!python || !isFile(python)) return ''
  try {
    return String(execFileSync(python, ['-c', 'import yt_dlp; print(yt_dlp.version.__version__)'], { encoding: 'utf8', timeout: 60000, windowsHide: true }) || '').trim()
  } catch { return '' }
}

/**
 * Состояние комплекта. Ничего не качает — только смотрит.
 * `source` говорит, чья копия используется: своя или системная.
 */
export function runtimeStatus({ dir = null } = {}) {
  const d = installDir({ dir })
  const p = paths(d)
  const own = {
    ffmpeg: isFile(p.ffmpeg) && isFile(p.ffprobe),
    python: isFile(p.python),
    ytdlp: isDir(p.ytDlp),
  }
  const manifest = readManifest(d)
  return {
    dir: d,
    ffmpeg: { installed: own.ffmpeg, version: own.ffmpeg ? manifest.ffmpeg || '' : '' },
    python: { installed: own.python, version: own.python ? manifest.python || PY_VERSION : '' },
    ytdlp: { installed: own.ytdlp, version: own.ytdlp ? ytDlpVersion(p.python) : '' },
    // Чего не хватает для «всё из комплекта»: это и есть список на докачку.
    missing: [
      !own.ffmpeg ? 'ffmpeg' : '',
      !own.python ? 'python' : '',
      own.python && !own.ytdlp ? 'ytdlp' : '',
    ].filter(Boolean),
  }
}

/**
 * Что имеет смысл докачивать. Пустой список — человеку ничего делать не нужно.
 *
 * Правило владельца: «если Python есть на ПК — не качать». Поэтому своя копия
 * нужна, только когда в системе нет ничего пригодного. Пригодность Python —
 * не наличие файла, а рабочий `import yt_dlp`: без него играть чужие треки нельзя.
 */
export function downloadPlan({ dir = null } = {}) {
  const d = installDir({ dir })
  const st = runtimeStatus({ dir: d })
  const plan = []
  if (st.missing.includes('ffmpeg')) {
    const sys = detectFfmpeg()
    const own = sys && path.resolve(sys).startsWith(path.resolve(d))
    if (!sys || own) plan.push('ffmpeg')
  }
  if (st.missing.includes('python')) {
    // bundledPython уже смотрит runtime и bin; пусто — значит своей копии нет.
    const sys = bundledPython() || detectPython()
    if (!sys) plan.push('python')
  }
  // yt-dlp: качаем только вместе со своим Python — систему не трогаем никогда.
  if (st.missing.includes('ytdlp') && st.python.installed && !ytDlpVersion(paths(d).python)) plan.push('ytdlp')
  // Каталог: нужен только там, где уже есть рабочий Python с yt-dlp.
  const py = paths(d).python
  if (st.python.installed && ytDlpVersion(py) && !isDir(paths(d).ytMusic)) plan.push('ytmusic')
  return { dir: d, plan, status: st }
}

async function download(url, file) {
  const r = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'musichub-setup' } })
  if (!r.ok) throw new Error(`${url} → HTTP ${r.status}`)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()))
  return file
}

/** Распаковать zip без внешних утилит: Expand-Archive есть в любой Windows. */
function unzip(zip, dir) {
  fs.mkdirSync(dir, { recursive: true })
  if (WIN) {
    execFileSync('powershell', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${zip}' -DestinationPath '${dir}' -Force`], { stdio: 'ignore' })
    return
  }
  execFileSync('unzip', ['-oq', zip, '-d', dir], { stdio: 'ignore' })
}

async function ensureFfmpeg(d, { force, log }) {
  const p = paths(d)
  if (!force && isFile(p.ffmpeg) && isFile(p.ffprobe)) return 'уже есть'
  log('качаю ffmpeg (~100 МБ)…')
  const tmp = path.join(d, '.tmp-ffmpeg.zip')
  await download(FFMPEG_URL, tmp)
  const out = path.join(d, '.tmp-ffmpeg')
  unzip(tmp, out)
  const inner = fs.readdirSync(out).map((n) => path.join(out, n, 'bin')).find((b) => isFile(path.join(b, WIN ? 'ffmpeg.exe' : 'ffmpeg')))
  if (!inner) { fs.rmSync(tmp, { force: true }); fs.rmSync(out, { recursive: true, force: true }); throw new Error('в архиве ffmpeg нет папки bin') }
  // Сначала в .new, потом переименовываем: оборванная копия не должна выглядеть готовой.
  for (const name of ['ffmpeg', 'ffprobe']) {
    const src = path.join(inner, WIN ? name + '.exe' : name)
    if (!isFile(src)) continue
    const dst = path.join(d, path.basename(src))
    const stage = dst + '.new'
    fs.copyFileSync(src, stage)
    fs.renameSync(stage, dst)
  }
  fs.rmSync(tmp, { force: true })
  fs.rmSync(out, { recursive: true, force: true })
  writeManifest(d, { ffmpeg: manifestVersionFile(p.ffmpeg) })
  return 'скачан'
}

/** Версия бинарника из его же вывода: «9.0.2». Нужна для манифеста. */
function manifestVersionFile(exe) {
  try {
    const out = String(execFileSync(exe, ['-version'], { encoding: 'utf8', timeout: 20000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }) || '')
    return (out.match(/version\s+([\w.\-+]+)/i) || [])[1] || ''
  } catch { return '' }
}

async function ensurePython(d, { force, log }) {
  const p = paths(d)
  if (!force && isFile(p.python)) return 'уже есть'
  log('качаю встроенный Python (~10 МБ)…')
  const tmp = path.join(d, '.tmp-python.zip')
  await download(PY_URL, tmp)
  const dir = path.join(d, 'python')
  const stage = dir + '.new'
  fs.rmSync(stage, { recursive: true, force: true })
  unzip(tmp, stage)
  fs.rmSync(tmp, { force: true })
  const pth = fs.readdirSync(stage).find((n) => /^python\d+\._pth$/.test(n))
  if (!pth) { fs.rmSync(stage, { recursive: true, force: true }); throw new Error('во встроенном Python нет ._pth') }
  // Без site-packages и import site встроенный Python не видит установленные пакеты.
  fs.writeFileSync(path.join(stage, pth), 'python313.zip\r\n.\r\nLib\\site-packages\r\n\r\nimport site\r\n')
  fs.mkdirSync(path.join(stage, 'Lib', 'site-packages'), { recursive: true })
  // Переключаемся только после того, как всё на месте.
  fs.rmSync(dir, { recursive: true, force: true })
  fs.renameSync(stage, dir)
  writeManifest(d, { python: PY_VERSION })
  return `Python ${PY_VERSION}`
}

/** yt-dlp: pip внутри встроенного Python нет, поэтому ставим --target чужим pip. */
function ensureYtDlp(d, { force, log }) {
  const p = paths(d)
  if (!isFile(p.python)) throw new Error('нет Python — сначала он')
  if (!force && isDir(p.ytDlp)) return 'уже есть'
  const candidates = [
    path.join(ROOT, 'embedder', '.venv', WIN ? 'Scripts/python.exe' : 'bin/python'),
    process.env.PYTHON || '',
    WIN ? 'C:\\Python313\\python.exe' : 'python3',
  ].filter(Boolean)
  const pip = candidates.find(isFile)
  if (!pip) throw new Error('не нашёл Python с pip, чтобы поставить yt-dlp')
  log('ставлю yt-dlp…')
  execFileSync(pip, ['-m', 'pip', 'install', '--no-input', '--no-cache-dir', '--target', path.join(p.dir, 'python', 'Lib', 'site-packages'), '--upgrade', 'yt-dlp', 'certifi'], { stdio: 'ignore', timeout: 600000 })
  const version = ytDlpVersion(p.python)
  if (!version) throw new Error('yt-dlp не импортируется после установки')
  writeManifest(d, { ytdlp: version })
  return `yt-dlp ${version}`
}

/**
 * ytmusicapi: каталог YouTube Music. Необязателен — без него хаб ищет по
 * видео, как раньше. Ставим отдельно от yt-dlp, чтобы уже установленное
 * приложение получило пакет без перекачки всего Python.
 */
function ensureYtMusic(d, { force, log }) {
  const p = paths(d)
  if (!isFile(p.python)) throw new Error('нет Python — сначала он')
  if (!force && isDir(p.ytMusic)) return 'уже есть'
  const candidates = [
    path.join(ROOT, 'embedder', '.venv', WIN ? 'Scripts/python.exe' : 'bin/python'),
    process.env.PYTHON || '',
    WIN ? 'C:\\Python313\\python.exe' : 'python3',
  ].filter(Boolean)
  const pip = candidates.find(isFile)
  if (!pip) throw new Error('не нашёл Python с pip, чтобы поставить ytmusicapi')
  log('ставлю ytmusicapi…')
  execFileSync(pip, ['-m', 'pip', 'install', '--no-input', '--no-cache-dir', '--target', path.join(p.dir, 'python', 'Lib', 'site-packages'), '--upgrade', 'ytmusicapi'], { stdio: 'ignore', timeout: 600000 })
  if (!isDir(p.ytMusic)) throw new Error('ytmusicapi не появился после установки')
  writeManifest(d, { ytmusicapi: 'installed' })
  return 'ytmusicapi'
}

/**
 * Докачать недостающее. Ничего не делает, если всё на месте (и не просили force).
 * Возвращает состояние после работы — тем же объектом, что runtimeStatus.
 */
export async function ensureRuntime({ dir = null, force = false, log = () => {} } = {}) {
  const d = installDir({ dir })
  const done = []
  try { fs.mkdirSync(d, { recursive: true }) } catch { /* не смогли — упадём ниже с понятной ошибкой */ }
  // Без force качаем только то, чего нет НИ у нас, НИ в системе.
  const need = force ? ['ffmpeg', 'python', 'ytdlp'] : downloadPlan({ dir: d }).plan
  if (need.includes('ffmpeg')) done.push(['ffmpeg', await ensureFfmpeg(d, { force, log })])
  if (need.includes('python')) done.push(['python', await ensurePython(d, { force, log })])
  if (need.includes('ytdlp')) done.push(['ytdlp', ensureYtDlp(d, { force, log })])
  // Каталог необязателен: его отсутствие не должно валить установку.
  if (need.includes('ytmusic')) {
    try { done.push(['ytmusicapi', ensureYtMusic(d, { force, log })]) }
    catch (e) { log('ytmusicapi не поставился: ' + String(e.message || e).slice(0, 120)) }
  }
  log(done.map(([k, v]) => `${k}: ${v}`).join(' · '))
  return runtimeStatus({ dir: d })
}

// --- CLI ---
const invokedDirectly = process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('tools/fetch-runtime.mjs')
if (invokedDirectly) {
  const argv = new Set(process.argv.slice(2))
  const status = runtimeStatus()
  console.log(`папка: ${status.dir}`)
  console.log(`ffmpeg: ${status.ffmpeg.installed ? 'есть ' + status.ffmpeg.version : 'нет'}`)
  console.log(`python: ${status.python.installed ? 'есть ' + status.python.version : 'нет'}`)
  console.log(`yt-dlp: ${status.ytdlp.installed ? 'есть ' + status.ytdlp.version : 'нет'}`)
  if (argv.has('--check')) {
    console.log(status.missing.length ? `\nне хватает: ${status.missing.join(', ')}` : '\nвсё на месте')
    process.exit(status.missing.length ? 1 : 0)
  }
  if (!status.missing.length && !argv.has('--force')) {
    console.log('\nвсё на месте — качать нечего')
    process.exit(0)
  }
  const { plan } = downloadPlan()
  console.log(plan.length ? `\nдокачать: ${plan.join(', ')}` : '\nбрать можно из системы — качать нечего')
  if (!plan.length && !argv.has('--force')) process.exit(0)
  const after = await ensureRuntime({ force: argv.has('--force'), log: (m) => console.log(m) })
  console.log(after.missing.length ? `\nне готово: ${after.missing.join(', ')}` : '\nвсё на месте')
  process.exit(after.missing.length ? 1 : 0)
}
