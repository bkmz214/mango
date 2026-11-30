// tools/fetch-runtime.mjs — скачать бинарники, которые едут с приложением.
//
// Зачем: ffmpeg и Python с yt-dlp внутри дают другу рабочее приложение без
// ручной установки. Но 247 МБ бинарников в git не место, поэтому они лежат в
// bin/ (папка в .gitignore) и докачиваются этой командой.
//
//   node tools/fetch-runtime.mjs            # чего нет — скачать
//   node tools/fetch-runtime.mjs --force    # перекачать всё
//   node tools/fetch-runtime.mjs --check    # только сказать, что на месте
//
// Ничего не устанавливает в систему: всё распаковывается в bin/ рядом с проектом.

import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..')
const BIN = path.join(ROOT, 'bin')
const WIN = process.platform === 'win32'

/** Версия Python для встроенной сборки: yt-dlp работает на 3.13. */
const PY_VERSION = '3.13.7'
const PY_ZIP = `python-${PY_VERSION}-embed-amd64.zip`
const PY_URL = `https://www.python.org/ftp/python/${PY_VERSION}/${PY_ZIP}`
/** ffmpeg: статическая сборка, без внешних DLL — иначе на чужой машине не стартует. */
const FFMPEG_URL = 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip'
const YT_DLP_TARGET = path.join(BIN, 'python', 'Lib', 'site-packages')

const args = new Set(process.argv.slice(2))
const force = args.has('--force')
const checkOnly = args.has('--check')

const ffmpegExe = path.join(BIN, WIN ? 'ffmpeg.exe' : 'ffmpeg')
const ffprobeExe = path.join(BIN, WIN ? 'ffprobe.exe' : 'ffprobe')
const pyExe = path.join(BIN, 'python', WIN ? 'python.exe' : 'bin/python3')

const has = (p) => { try { return fs.statSync(p).isFile() } catch { return false } }
const hasDir = (p) => { try { return fs.statSync(p).isDirectory() } catch { return false } }

const report = []
const note = (name, ok, detail) => { report.push({ name, ok, detail }); console.log(`${ok ? 'ok  ' : 'нет '} ${name}${detail ? ' — ' + detail : ''}`) }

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

async function ensureFfmpeg() {
  if (has(ffmpegExe) && has(ffprobeExe) && !force) return note('ffmpeg', true, 'уже есть')
  const tmp = path.join(BIN, '.tmp-ffmpeg.zip')
  console.log('качаю ffmpeg (~100 МБ, статическая сборка)…')
  await download(FFMPEG_URL, tmp)
  const out = path.join(BIN, '.tmp-ffmpeg')
  unzip(tmp, out)
  // В архиве вложенная папка ffmpeg-<версия>-essentials_build/bin/*.
  const inner = fs.readdirSync(out).map((n) => path.join(out, n, 'bin')).find((p) => has(path.join(p, WIN ? 'ffmpeg.exe' : 'ffmpeg')))
  if (!inner) throw new Error('в архиве ffmpeg нет папки bin')
  for (const name of ['ffmpeg', 'ffprobe']) {
    const exe = path.join(inner, WIN ? name + '.exe' : name)
    if (has(exe)) fs.copyFileSync(exe, path.join(BIN, path.basename(exe)))
  }
  fs.rmSync(tmp, { force: true })
  fs.rmSync(out, { recursive: true, force: true })
  note('ffmpeg', has(ffmpegExe) && has(ffprobeExe), 'скачан')
}

async function ensurePython() {
  if (has(pyExe) && !force) return note('python', true, 'уже есть')
  const tmp = path.join(BIN, '.tmp-python.zip')
  console.log('качаю встроенный Python (10 МБ)…')
  await download(PY_URL, tmp)
  const dir = path.join(BIN, 'python')
  fs.rmSync(dir, { recursive: true, force: true })
  unzip(tmp, dir)
  fs.rmSync(tmp, { force: true })
  // Без site-packages встроенный Python не видит установленные пакеты.
  const pth = fs.readdirSync(dir).find((n) => /^python\d+\._pth$/.test(n))
  if (!pth) throw new Error('во встроенном Python нет ._pth')
  fs.writeFileSync(path.join(dir, pth), 'python313.zip\r\n.\r\nLib\\site-packages\r\n\r\nimport site\r\n')
  fs.mkdirSync(YT_DLP_TARGET, { recursive: true })
  note('python', has(pyExe), PY_VERSION)
}

/** yt-dlp ставим в site-packages встроенного Python: pip внутри него нет. */
function ensureYtDlp() {
  if (hasDir(path.join(YT_DLP_TARGET, 'yt_dlp')) && !force) return note('yt-dlp', true, 'уже есть')
  // pip нужен любой рабочий: берём системный или venv эмбеддера.
  const candidates = [
    path.join(ROOT, 'embedder', '.venv', WIN ? 'Scripts/python.exe' : 'bin/python'),
    process.env.PYTHON || '',
    WIN ? 'C:\\Python313\\python.exe' : 'python3',
  ].filter(Boolean)
  const pip = candidates.find(has)
  if (!pip) throw new Error('не нашёл Python с pip, чтобы поставить yt-dlp')
  console.log('ставлю yt-dlp во встроенный Python…')
  execFileSync(pip, ['-m', 'pip', 'install', '--no-input', '--no-cache-dir', '--target', YT_DLP_TARGET, '--upgrade', 'yt-dlp', 'certifi'], { stdio: 'inherit' })
  note('yt-dlp', hasDir(path.join(YT_DLP_TARGET, 'yt_dlp')), 'установлен')
}

function verify() {
  if (!has(pyExe)) return note('yt-dlp работает', false, 'нет python')
  try {
    const out = execFileSync(pyExe, ['-c', 'import yt_dlp; print(yt_dlp.version.__version__)'], { encoding: 'utf8', timeout: 60000 })
    note('yt-dlp работает', true, out.trim())
  } catch (e) {
    note('yt-dlp работает', false, String(e.message).slice(0, 80))
  }
}

if (checkOnly) {
  note('ffmpeg', has(ffmpegExe) && has(ffprobeExe))
  note('python', has(pyExe))
  note('yt-dlp', hasDir(path.join(YT_DLP_TARGET, 'yt_dlp')))
  verify()
} else {
  await ensureFfmpeg()
  await ensurePython()
  ensureYtDlp()
  verify()
}

const bad = report.filter((r) => !r.ok)
console.log(bad.length ? `\nне готово: ${bad.map((b) => b.name).join(', ')}` : '\nвсё на месте: bin/ffmpeg.exe, bin/python/python.exe с yt-dlp')
process.exit(bad.length ? 1 : 0)
