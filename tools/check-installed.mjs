// tools/check-installed.mjs — проверка «как после установки».
//
// Собирает рядом с собранным exe ровно ту раскладку, которую кладёт установщик
// (без tools/, без node_modules, без venv), подменяет LOCALAPPDATA на временную
// папку и запускает приложение. Смысл: убедиться, что данные уходят в
// %LOCALAPPDATA%\MangoMusic\data, а не рядом с exe, и что все три сервиса
// поднимаются без системных Node и Python.
//
//   node tools/check-installed.mjs [--dir .tmp/fake-install] [--keep]

import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const RELEASE = path.join(ROOT, 'web', 'src-tauri', 'target', 'release')
const argv = process.argv.slice(2)
const dirArg = argv.indexOf('--dir')
const BASE = path.resolve(dirArg >= 0 && argv[dirArg + 1] ? argv[dirArg + 1] : path.join(ROOT, '.tmp', 'fake-install'))
const KEEP = argv.includes('--keep')

const APP = path.join(BASE, 'app')
const LOCALAPPDATA = path.join(BASE, 'localappdata')

// Что установщик кладёт рядом с exe. tools/ здесь принципиально нет:
// именно по его отсутствию приложение понимает, что оно установлено.
const LAYOUT = [
  ['mango-music.exe', 'mango-music.exe'],
  ['mango-hub.exe', 'mango-hub.exe'],
  ['navidrome.exe', 'navidrome.exe'],
  ['navidrome-seed.db', 'navidrome-seed.db'],
  ['catalog-seed.db', 'catalog-seed.db'],
  ['seeds.txt', 'seeds.txt'],
  ['bin', 'bin'],
  ['embedder', 'embedder'],
]

const PORTS = { navidrome: 4533, hub: 4540, embedder: 8090 }

function step(msg) {
  console.log('• ' + msg)
}

function fail(msg) {
  console.error('\nОШИБКА: ' + msg)
  cleanup()
  process.exit(1)
}

function copy(src, dst) {
  fs.mkdirSync(path.dirname(dst), { recursive: true })
  fs.cpSync(src, dst, { recursive: true })
}

function portBusy(port) {
  const r = spawnSync('netstat', ['-ano'], { encoding: 'utf8', windowsHide: true })
  return String(r.stdout || '')
    .split('\n')
    .some((l) => l.includes(':' + port) && l.includes('LISTENING'))
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function waitPort(port, secs) {
  const deadline = Date.now() + secs * 1000
  while (Date.now() < deadline) {
    if (portBusy(port)) return true
    await sleep(400)
  }
  return false
}

let child = null

function cleanup() {
  if (child) {
    try {
      child.kill()
    } catch { /* уже умер */ }
  }
  // Сервисы — отдельные процессы: гасим по портам, иначе следующий прогон
  // поднимется на старом коде и проверка ничего не покажет.
  for (const port of Object.values(PORTS)) {
    const r = spawnSync('netstat', ['-ano'], { encoding: 'utf8', windowsHide: true })
    const pids = [
      ...new Set(
        String(r.stdout || '')
          .split('\n')
          .filter((l) => l.includes(':' + port) && l.includes('LISTENING'))
          .map((l) => l.trim().split(/\s+/).pop()),
      ),
    ]
    for (const pid of pids) {
      spawnSync('taskkill', ['/PID', pid, '/F'], { windowsHide: true })
    }
  }
}

async function main() {
  console.log('проверка установленной раскладки')

  if (!fs.existsSync(path.join(RELEASE, 'mango-music.exe'))) {
    fail('нет собранного приложения: ' + RELEASE)
  }
  for (const port of Object.values(PORTS)) {
    if (portBusy(port)) fail(`порт ${port} занят — погаси запущенное приложение`)
  }

  fs.rmSync(BASE, { recursive: true, force: true })
  fs.mkdirSync(APP, { recursive: true })
  fs.mkdirSync(LOCALAPPDATA, { recursive: true })

  for (const [src, dst] of LAYOUT) {
    const from = path.join(RELEASE, src)
    if (!fs.existsSync(from)) fail('в сборке нет ' + src)
    copy(from, path.join(APP, dst))
  }
  step('раскладка собрана: ' + path.relative(ROOT, APP))

  if (fs.existsSync(path.join(APP, 'data'))) fail('в раскладке появилась папка data — она не должна ехать с приложением')
  if (fs.existsSync(path.join(APP, 'tools'))) fail('в раскладке есть tools/ — приложение решит, что это дерево разработчика')

  // Чистое окружение, а не окружение разработчика.
  //
  // Раньше здесь был `{ ...process.env, LOCALAPPDATA }`: PATH оставался
  // родительским, и на машине разработчика автопоиск находил C:\ffmpeg\bin и
  // C:\Python313. Мастер не просил ничего, проверка была зелёной — но это
  // доказывало работу на машине, где всё уже стоит, а не на чистой. Плюс
  // os.homedir() читает USERPROFILE, поэтому прогон мусорил в настоящей
  // %USERPROFILE%\Music\MangoLibrary. Оба пути теперь подменены.
  const HOME = path.join(BASE, 'userprofile')
  const SYSTEM_PATH = [
    path.join(process.env.SystemRoot || 'C:\\Windows', 'system32'),
    process.env.SystemRoot || 'C:\\Windows',
  ].join(';')
  const cleanEnv = {
    ...process.env,
    LOCALAPPDATA,
    USERPROFILE: HOME,
    HOMEDRIVE: path.parse(HOME).root.replace(/\\$/, ''),
    HOMEPATH: HOME.slice(path.parse(HOME).root.length - 1),
    PATH: SYSTEM_PATH,
    // Переменные, которыми можно случайно подсунуть бинарь из своей среды.
    // Имена — ровно те, что читает tools/config.mjs.
    FFMPEG: '',
    FFPROBE: '',
    MANGO_PYTHON: '',
  }
  // И все пути, которые config.mjs читает из окружения: иначе прогон писал бы
  // мимо подставленного профиля, и проверки «данные в LOCALAPPDATA» теряли смысл.
  for (const k of Object.keys(cleanEnv)) {
    if (/^MANGO_(DATA_DIR|LIBRARY|STAGING|AUDIO_CACHE|NAVI_|YM_TOKEN)/.test(k)) delete cleanEnv[k]
  }
  fs.mkdirSync(HOME, { recursive: true })

  child = spawn(path.join(APP, 'mango-music.exe'), [], {
    cwd: APP,
    env: cleanEnv,
    stdio: 'ignore',
    windowsHide: true,
  })

  const up = {}
  for (const [name, port] of Object.entries(PORTS)) {
    up[name] = await waitPort(port, name === 'navidrome' ? 90 : 60)
    step(`${name}: ${up[name] ? 'поднялся' : 'НЕ поднялся'} (${port})`)
  }

  // Данные должны оказаться в LOCALAPPDATA, а не рядом с exe.
  const dataDir = path.join(LOCALAPPDATA, 'MangoMusic', 'data')
  const strayData = path.join(APP, 'data')
  if (fs.existsSync(strayData)) fail('данные легли рядом с exe: ' + strayData)
  if (!fs.existsSync(dataDir)) fail('нет папки данных: ' + dataDir)
  step('данные в ' + path.relative(BASE, dataDir))

  for (const f of ['config.json', 'navidrome.toml', 'navidrome.db']) {
    const p = path.join(dataDir, f)
    if (!fs.existsSync(p)) fail('не создался ' + f + ' в папке данных')
    step('создан ' + f)
  }

  // Пароль должен быть записан и принят Navidrome.
  const cfg = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8'))
  const password = cfg?.navidrome?.password || ''
  if (!password) fail('пароль Navidrome не записан в config.json — приложение не подключится к библиотеке')
  step('пароль сгенерирован (' + password.length + ' символов)')

  if (!up.navidrome) fail('Navidrome не поднялся — библиотека будет пустой')
  const ping = await fetch(
    `http://127.0.0.1:${PORTS.navidrome}/rest/ping?u=admin&p=${encodeURIComponent(password)}&v=1.16.1&c=Mango&f=json`,
    { signal: AbortSignal.timeout(10000) },
  ).then((r) => r.json())
  if (ping?.['subsonic-response']?.status !== 'ok') {
    fail('Navidrome не принял пароль: ' + JSON.stringify(ping).slice(0, 200))
  }
  step('Navidrome принял пароль — status ok')

  const health = await fetch(`http://127.0.0.1:${PORTS.hub}/health`, { signal: AbortSignal.timeout(10000) }).then((r) => r.json())
  if (!health.ok) fail('хаб не отвечает /health')
  step('хаб отвечает /health')

  // Модель грузится в фоне: state идёт idle -> ok. Ждём, а не ругаемся сразу.
  let emb = null
  const embDeadline = Date.now() + 120000
  while (Date.now() < embDeadline) {
    emb = await fetch(`http://127.0.0.1:${PORTS.embedder}/healthz`, { signal: AbortSignal.timeout(15000) }).then((r) => r.json())
    if (emb.state === 'ok' || emb.state === 'error') break
    await sleep(1000)
  }
  if (emb?.state !== 'ok') fail('эмбеддер не в состоянии ok: ' + JSON.stringify(emb).slice(0, 200))
  step(`эмбеддер: ${emb.state}, ${emb.backend}`)

  // Мастер первого запуска не должен требовать пароль.
  const setup = await fetch(`http://127.0.0.1:${PORTS.hub}/config`, { signal: AbortSignal.timeout(10000) }).then((r) => r.json())
  const missing = setup.missing || []
  if (missing.includes('navidrome.password')) fail('мастер требует пароль, хотя он сгенерирован')
  step('мастер не спрашивает пароль; не хватает: ' + (missing.length ? missing.join(', ') : 'ничего'))

  console.log('\nвсё сходится: приложение ставится и работает без системных Node и Python')
  cleanup()
  if (!KEEP) fs.rmSync(BASE, { recursive: true, force: true })
}

main().catch((e) => fail(String((e && e.stack) || e)))
