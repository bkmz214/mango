// tools/check-services.mjs — видно ли человеку, что сервис не поднялся.
//
// Зачем. «Navidrome не запустился» раньше было строкой в логе: окно
// открывалось, библиотека пустая, и отличить «нет музыки» от «сервис упал»
// было нельзя. Теперь состояние пишется в data/services.json, хаб отдаёт его
// в /health, фронт рисует баннером. Здесь проверяются две вещи, которые легко
// сломать молча:
//
//   1. /health действительно отдаёт services;
//   2. при занятом порту хаб говорит причину и выходит с кодом 2, а не умирает
//      молча с кодом 1.
//
//   node tools/check-services.mjs

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PORT = 4540
const svc = path.join(ROOT, 'data', 'services.json')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function fail(msg) {
  console.error('✖ ' + msg)
  process.exit(1)
}

async function waitHealth(ms = 16000) {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/health`, { signal: AbortSignal.timeout(1000) })
      if (r.ok) return r.json()
    } catch { /* ещё не поднялся */ }
    await sleep(300)
  }
  return null
}

// Чужой порт проверяем только на свободном порту: иначе проверка «занят»
// сработает на нашем же хабе и покажет ложный успех.
try {
  await fetch(`http://127.0.0.1:${PORT}/health`, { signal: AbortSignal.timeout(500) })
  fail(`порт ${PORT} уже занят — погаси запущенное приложение`)
} catch { /* свободен, это и нужно */ }

const had = fs.existsSync(svc)
const backup = had ? fs.readFileSync(svc, 'utf8') : null
fs.mkdirSync(path.dirname(svc), { recursive: true })
fs.writeFileSync(svc, JSON.stringify({ navidrome: { state: 'missing', detail: 'проверка' } }))

const child = spawn(process.execPath, [path.join(ROOT, 'tools', 'hub-server.mjs')], {
  cwd: ROOT,
  stdio: 'ignore',
  windowsHide: true,
})

try {
  const health = await waitHealth()
  if (!health) fail('хаб не поднялся на ' + PORT)

  const s = health.services
  if (!s || typeof s !== 'object') fail('/health не отдаёт services — баннер в UI останется пустым')
  if (s.navidrome?.state !== 'missing') {
    fail('services.navidrome не прочитан из data/services.json: ' + JSON.stringify(s))
  }
  console.log('✓ /health отдаёт состояние сервисов')

  // Второй экземпляр на занятом порту: причина в stderr и код 2.
  const second = spawn(process.execPath, [path.join(ROOT, 'tools', 'hub-server.mjs')], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  let err = ''
  second.stderr.on('data', (d) => { err += String(d) })
  const code = await new Promise((r) => second.on('exit', r))

  if (code !== 2) fail('при занятом порту код ' + code + ', ожидали 2 (молчаливая смерть)')
  if (!/занят/.test(err)) fail('в сообщении нет причины: ' + err.trim().slice(0, 120))
  console.log('✓ при занятом порту — понятная причина, код 2')
} finally {
  child.kill()
  if (had) fs.writeFileSync(svc, backup)
  else fs.rmSync(svc, { force: true })
}

console.log('✓ состояние сервисов доходит до человека')
