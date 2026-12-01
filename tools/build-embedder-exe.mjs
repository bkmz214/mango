// tools/build-embedder-exe.mjs — сервис эмбеддингов в один exe.
//
// Зачем: собранное приложение запускало uvicorn из embedder/.venv на 5.1 ГБ
// (torch 4.2 ГБ). Здесь сервис упаковывается PyInstaller'ом на ONNX-пути:
// без torch, без muq и transformers, модель — отдельным файлом рядом с exe.
//
//   node tools/build-embedder-exe.mjs              # собрать и проверить
//   node tools/build-embedder-exe.mjs --no-verify
//   node tools/build-embedder-exe.mjs --onefile    # один файл вместо папки
//
// Почему по умолчанию onedir: onefile распаковывает ~150 МБ в %TEMP% на каждом
// старте (3–5 с и лишняя запись на диск) ради одного файла. Папка стартует
// мгновенно, а установщик всё равно кладёт её рядом с приложением.
//
// Проверка поднимает собранный сервис на 8091, требует /healthz со state=ok
// и реальный вектор размерности 512 на локальный mp3 (без сети).

import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const EMBEDDER = path.join(ROOT, 'embedder')
export const VENV_BUILD = path.join(EMBEDDER, '.venv-build')
export const TMP = path.join(ROOT, '.tmp', 'embedder-exe')
export const DIST = path.join(ROOT, 'build', 'embedder')
export const MODELS = path.join(EMBEDDER, 'models')
export const VERIFY_PORT = 8091
const FIXTURE_PORT = 8092

// Всё, что тянет torch или тянется за ним. В бандл не должно попасть ничего
// из этого списка: иначе exe вырастает на 4 ГБ и сборка идёт часами.
export const EXCLUDES = [
  'torch', 'torchaudio', 'torchvision', 'torch._dynamo', 'torch._inductor',
  'muq', 'transformers', 'librosa', 'numba', 'llvmlite', 'scipy', 'sklearn',
  'sympy', 'networkx', 'matplotlib', 'PIL', 'tkinter', 'pandas', 'IPython',
  'onnxruntime_gpu', 'onnxruntime.transformers', 'onnx', 'onnxscript',
]

// PyInstaller видит импорты внутри функций, но не умеет выводить, какие
// подмодули uvicorn и onnxruntime нужны динамически.
export const COLLECT = ['onnxruntime']

export function pyinstallerArgs({ onefile = false, dist = DIST, work = TMP } = {}) {
  const args = [
    '--noconfirm',
    '--clean',
    '--name', 'mango-embedder',
    '--distpath', dist,
    '--workpath', path.join(work, 'build'),
    '--specpath', work,
    '--paths', EMBEDDER,
    onefile ? '--onefile' : '--onedir',
    // uvicorn подтягивает протоколы и циклы событий по строкам, статически их не видно
    '--hidden-import', 'uvicorn.logging',
    '--hidden-import', 'uvicorn.loops',
    '--hidden-import', 'uvicorn.loops.auto',
    '--hidden-import', 'uvicorn.protocols',
    '--hidden-import', 'uvicorn.protocols.http',
    '--hidden-import', 'uvicorn.protocols.http.auto',
    '--hidden-import', 'uvicorn.protocols.websockets',
    '--hidden-import', 'uvicorn.protocols.websockets.auto',
    '--hidden-import', 'uvicorn.lifespan',
    '--hidden-import', 'uvicorn.lifespan.on',
  ]
  for (const m of COLLECT) args.push('--collect-all', m)
  for (const m of EXCLUDES) args.push('--exclude-module', m)
  args.push(path.join(EMBEDDER, 'main.py'))
  return args
}

function fail(msg) {
  console.error('ОШИБКА: ' + msg)
  process.exit(1)
}

function step(msg) {
  console.log('• ' + msg)
}

function py(...args) {
  return spawnSync(path.join(VENV_BUILD, 'Scripts', 'python.exe'), args, {
    cwd: EMBEDDER,
    encoding: 'utf8',
  })
}

export function ensureBuildEnv() {
  const exe = path.join(VENV_BUILD, 'Scripts', 'python.exe')
  if (!fs.existsSync(exe)) {
    fail(
      'нет ' + path.relative(ROOT, VENV_BUILD) + '. Создай и поставь сборщик:\n' +
        '  python -m venv embedder/.venv-build\n' +
        '  node tools/fetch-wheels.mjs --dir embedder/_wheels fastapi uvicorn numpy onnxruntime httpx pydantic pyinstaller\n' +
        '  embedder/.venv-build/Scripts/python.exe -m pip install --no-index --find-links embedder/_wheels fastapi uvicorn numpy onnxruntime httpx pydantic pyinstaller',
    )
  }
  const r = py('-c', 'import PyInstaller, onnxruntime, fastapi, numpy; print("ok")')
  if (r.status !== 0) {
    fail('в .venv-build нет PyInstaller/onnxruntime/fastapi:\n' + (r.stderr || r.stdout || '').trim())
  }
}

export function build({ onefile = false, dist = DIST } = {}) {
  fs.mkdirSync(TMP, { recursive: true })
  const exe = path.join(VENV_BUILD, 'Scripts', 'pyinstaller.exe')
  const args = pyinstallerArgs({ onefile, dist })
  const r = spawnSync(exe, args, { cwd: EMBEDDER, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (r.status !== 0) {
    fail('PyInstaller упал:\n' + String(r.stderr || r.stdout || '').split('\n').slice(-40).join('\n'))
  }
  const out = onefile
    ? path.join(dist, 'mango-embedder.exe')
    : path.join(dist, 'mango-embedder', 'mango-embedder.exe')
  if (!fs.existsSync(out)) fail('exe не появился: ' + out)
  return out
}

function dirSize(dir) {
  let total = 0
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name)
    total += entry.isDirectory() ? dirSize(p) : fs.statSync(p).size
  }
  return total
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function get(url, ms = 15000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(ms) })
  return { status: res.status, text: await res.text() }
}

async function post(url, body, ms = 120000) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(ms),
  })
  return { status: res.status, text: await res.text() }
}

/// mp3 на 10 секунд: ровно один клип модели, без сети и без чужих файлов.
function makeFixture() {
  const dir = path.join(TMP, 'fixture')
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, 'tone.mp3')
  const ffmpeg = path.join(ROOT, 'bin', 'ffmpeg.exe')
  if (!fs.existsSync(file)) {
    if (!fs.existsSync(ffmpeg)) fail('нет bin/ffmpeg.exe — без него не сделать тестовый звук')
    const r = spawnSync(
      ffmpeg,
      ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=10',
        '-ac', '1', '-ar', '24000', '-c:a', 'libmp3lame', '-q:a', '9', file],
      { encoding: 'utf8' },
    )
    if (r.status !== 0) fail('ffmpeg не сделал тестовый mp3: ' + (r.stderr || '').trim())
  }
  return file
}

function serveFixture(file) {
  const server = http.createServer((req, res) => {
    if (!req.url || !req.url.startsWith('/tone')) {
      res.writeHead(404).end()
      return
    }
    const buf = fs.readFileSync(file)
    res.writeHead(200, { 'content-type': 'audio/mpeg', 'content-length': buf.length })
    res.end(buf)
  })
  return new Promise((resolve) => server.listen(FIXTURE_PORT, '127.0.0.1', () => resolve(server)))
}

export async function verifyExe(exe, { port = VERIFY_PORT, models = MODELS } = {}) {
  const base = 'http://127.0.0.1:' + port
  const logFile = path.join(TMP, 'verify.log')
  const log = fs.openSync(logFile, 'w')
  const fixture = makeFixture()
  const staticServer = await serveFixture(fixture)
  const child = spawn(exe, [], {
    cwd: path.dirname(exe),
    env: {
      ...process.env,
      EMBEDDER_PORT: String(port),
      EMBEDDER_MODELS: models,
      EMBEDDER_CACHE: path.join(TMP, 'cache'),
      EMBEDDER_BACKEND: 'onnx',
    },
    stdio: ['ignore', log, log],
    windowsHide: true,
  })
  let exited = null
  child.on('exit', (code) => {
    exited = code
  })
  try {
    const deadline = Date.now() + 90000
    let health = null
    while (Date.now() < deadline) {
      try {
        const r = await get(base + '/healthz', 3000)
        health = JSON.parse(r.text)
        if (health.state === 'ok') break
      } catch { /* ещё поднимается */ }
      if (exited !== null) throw new Error('exe вышел с кодом ' + exited)
      await sleep(400)
    }
    if (!health || health.state !== 'ok') {
      throw new Error('healthz не стал ok: ' + JSON.stringify(health))
    }
    if (health.backend !== 'onnx') throw new Error('бэкенд не onnx: ' + health.backend)

    const r = await post(base + '/embed', { url: 'http://127.0.0.1:' + FIXTURE_PORT + '/tone.mp3' }, 180000)
    if (r.status !== 200) throw new Error('/embed ' + r.status + ': ' + r.text.slice(0, 300))
    const body = JSON.parse(r.text)
    if (body.dim !== 512 || !Array.isArray(body.vec) || body.vec.length !== 512) {
      throw new Error('вектор не 512: ' + JSON.stringify(body).slice(0, 200))
    }
    const norm = Math.sqrt(body.vec.reduce((s, x) => s + x * x, 0))
    if (Math.abs(norm - 1) > 1e-3) throw new Error('вектор не нормирован: |v| = ' + norm.toFixed(6))
    return { dim: body.dim, model: body.model, norm, state: health.state, backend: health.backend }
  } catch (e) {
    const text = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim() : ''
    fail(String(e.message) + '\n--- лог сервиса ---\n' + text.split('\n').slice(-30).join('\n'))
  } finally {
    try {
      child.kill()
    } catch { /* уже умер */ }
    staticServer.close()
    fs.closeSync(log)
    await sleep(300)
  }
}

async function main() {
  const argv = process.argv.slice(2)
  const verify = !argv.includes('--no-verify')
  const onefile = argv.includes('--onefile')

  console.log('эмбеддер в exe' + (onefile ? ' (onefile)' : ' (onedir)'))
  ensureBuildEnv()
  const t0 = Date.now()
  const exe = build({ onefile })
  const size = dirSize(path.dirname(exe))
  step(`сборка ${((Date.now() - t0) / 1000).toFixed(1)} с, ${path.relative(ROOT, exe)}`)
  step(`размер папки ${(size / 1048576).toFixed(0)} МБ`)
  if (!verify) return step('готово (без проверки)')

  const r = await verifyExe(exe)
  step(`проверка: /healthz ok, backend ${r.backend}, /embed → ${r.dim} измерений, |v| = ${r.norm.toFixed(6)}`)
  step('готово: сервис работает без torch и без системного Python')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => fail(String((e && e.message) || e)))
}
