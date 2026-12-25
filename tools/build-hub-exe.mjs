// tools/build-hub-exe.mjs — хаб в один exe.
//
// Зачем: собранный MangoMusic.exe запускал `node tools/hub-server.mjs`, то есть
// требовал системный Node и дерево репозитория рядом. Здесь хаб упаковывается
// в один исполняемый файл: Node внутрь (SEA), весь код — одним бандлом.
//
//   node tools/build-hub-exe.mjs            # собрать и проверить
//   node tools/build-hub-exe.mjs --no-verify
//   node tools/build-hub-exe.mjs --out build/mango-hub.exe
//
// Проверка поднимает собранный exe на отдельном порту (MANGO_HUB_PORT) и
// требует живые /health, /stations и непустой /wave. Порт 4540 не трогается,
// поэтому рядом может спокойно работать обычный хаб.

import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const TMP = path.join(ROOT, '.tmp', 'hub-sea')
export const ENTRY = path.join(ROOT, 'tools', 'hub-server.mjs')
export const DEFAULT_OUT = path.join(ROOT, 'build', 'mango-hub.exe')
export const VERIFY_PORT = 4599

// В бандле все CLI-модули лежат рядом, и их проверка `import.meta.url ===
// argv[1]` совпала бы с exe — тогда main() чужого модуля запустился бы вместе
// с хабом (так падал embed.mjs). Баннер гасит проверку до первого импорта.
export const BANNER = 'process.argv[1] = "";'

export function seaConfig({ main, output }) {
  return {
    main,
    mainFormat: 'module',
    output,
    disableExperimentalSEAWarning: true,
  }
}

function fail(msg) {
  console.error('ОШИБКА: ' + msg)
  process.exit(1)
}

function step(msg) {
  console.log('• ' + msg)
}

export async function bundle({ root = ROOT, tmp = TMP, entry = ENTRY } = {}) {
  const pkg = path.join(root, 'web', 'node_modules', 'rolldown', 'dist', 'index.mjs')
  if (!fs.existsSync(pkg)) fail('нет rolldown в web/node_modules — выполни `cd web && npm install`')
  const { build } = await import(pathToFileURL(pkg).href)
  fs.mkdirSync(tmp, { recursive: true })
  const file = path.join(tmp, 'hub-bundle.mjs')
  await build({
    input: path.join(root, 'tools', 'wave-rank-worker.mjs'),
    platform: 'node', external: [/^node:/],
    output: { file: path.join(tmp, 'wave-rank.mjs'), format: 'esm', codeSplitting: false, banner: BANNER },
  })
  await build({
    input: entry,
    platform: 'node',
    external: [/^node:/],
    output: {
      file,
      format: 'esm',
      codeSplitting: false,
      // Run before any bundled application initializer, including config migration.
      banner: BANNER + '\n' + fs.readFileSync(path.join(ROOT, 'tools', 'hub-test-mode.mjs'), 'utf8'),
    },
  })
  return file
}

export function sea(bundleFile, out, { root = ROOT, tmp = TMP } = {}) {
  const cfgFile = path.join(tmp, 'sea.json')
  fs.mkdirSync(path.dirname(out), { recursive: true })
  // Занятый exe (запущен старый хаб) даёт невнятное «resource busy or locked».
  if (fs.existsSync(out)) {
    try {
      fs.renameSync(out, out + '.old')
      fs.rmSync(out + '.old', { force: true })
    } catch {
      fail('exe занят: закрой запущенный ' + path.basename(out) + ' и повтори')
    }
  }
  const config = seaConfig({ main: bundleFile, output: out })
  config.assets = { 'wave-rank.mjs': path.join(tmp, 'wave-rank.mjs') }
  fs.writeFileSync(cfgFile, JSON.stringify(config, null, 2) + '\n')
  const r = spawnSync(process.execPath, ['--build-sea=' + cfgFile], { cwd: root, encoding: 'utf8' })
  if (r.status !== 0) fail('node --build-sea упал:\n' + (r.stderr || r.stdout || '').trim())
  if (!fs.existsSync(out)) fail('exe не появился: ' + out)
  return out
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function get(url, ms = 15000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(ms) })
  return { status: res.status, text: await res.text() }
}

async function waitHealth(base, secs) {
  const deadline = Date.now() + secs * 1000
  let last = ''
  while (Date.now() < deadline) {
    try {
      const r = await get(base + '/health', 2000)
      if (r.status === 200 && /"ok"\s*:\s*true/.test(r.text)) return true
      last = r.status + ' ' + r.text.slice(0, 120)
    } catch (e) {
      last = String((e && e.message) || e)
    }
    await sleep(250)
  }
  throw new Error('не поднялся за ' + secs + ' с: ' + last)
}

export async function verifyExe(out, { root = ROOT, tmp = TMP, port = VERIFY_PORT } = {}) {
  const base = 'http://127.0.0.1:' + port
  const logFile = path.join(tmp, 'verify.log')
  const log = fs.openSync(logFile, 'w')
  const child = spawn(out, [], {
    cwd: root,
    env: { ...process.env, MANGO_HUB_PORT: String(port) },
    stdio: ['ignore', log, log],
    windowsHide: true,
  })
  let exited = null
  child.on('exit', (code) => {
    exited = code
  })
  const res = { stations: 0, wave: 0, first: '' }
  try {
    await waitHealth(base, 40)
    const st = JSON.parse((await get(base + '/stations', 20000)).text)
    const stations = Array.isArray(st) ? st : st.results || st.stations || []
    if (!stations.length) throw new Error('/stations пуст')
    res.stations = stations.length
    const wv = JSON.parse((await get(base + '/wave?limit=3&novelty=0&salt=0', 40000)).text)
    const rows = wv.results || []
    if (!rows.length) throw new Error('/wave без треков')
    res.wave = rows.length
    res.first = rows[0].artist + ' — ' + rows[0].title
    return res
  } catch (e) {
    const text = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim() : ''
    fail(
      String(e.message) +
        (exited !== null ? ' (exe вышел с кодом ' + exited + ')' : '') +
        '\n--- лог exe ---\n' +
        text,
    )
  } finally {
    try {
      child.kill()
    } catch { /* уже умер */ }
    fs.closeSync(log)
    await sleep(300)
  }
}

async function main() {
  const argv = process.argv.slice(2)
  const verify = !argv.includes('--no-verify')
  const outArg = argv.indexOf('--out')
  const out = outArg >= 0 && argv[outArg + 1] ? path.resolve(ROOT, argv[outArg + 1]) : DEFAULT_OUT

  console.log('хаб в один exe')
  const file = await bundle()
  step(`бандл: ${path.relative(ROOT, file)} — ${(fs.statSync(file).size / 1024).toFixed(0)} КБ`)
  sea(file, out)
  step(`exe: ${path.relative(ROOT, out)} — ${(fs.statSync(out).size / 1048576).toFixed(0)} МБ`)
  if (!verify) return step('готово (без проверки)')
  const r = await verifyExe(out)
  step(`проверка: /health ok, /stations — ${r.stations} станций, /wave — «${r.first}»`)
  step('готово: exe работает без системного Node')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => fail(String((e && e.message) || e)))
}
