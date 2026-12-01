// tools/fetch-wheels.mjs — скачать колёса с PyPI напрямую через node fetch.
//
// Зачем: `pip install` на этой машине зависает на метаданных индекса (pypi.org
// отвечает, а загрузка встаёт намертво). node fetch качает те же файлы за
// секунды, после чего `pip install --no-index --find-links` работает офлайн.
//
//   node tools/fetch-wheels.mjs --dir .tmp/wheels fastapi uvicorn numpy ...
//
// Для каждого пакета берётся самый свежий wheel, подходящий текущей платформе
// (cp313 win_amd64 / py3-none-any), зависимости не разворачиваются — список
// задаётся руками, чтобы не тянуть torch через чей-нибудь requires_dist.

import fs from 'node:fs'
import path from 'node:path'

const args = process.argv.slice(2)
const dirArg = args.indexOf('--dir')
const OUT = dirArg >= 0 ? path.resolve(args[dirArg + 1]) : path.resolve('.tmp/wheels')
const names = args.filter((a, i) => !a.startsWith('--') && i !== dirArg + 1)

if (!names.length) {
  console.error('укажи пакеты: node tools/fetch-wheels.mjs fastapi uvicorn')
  process.exit(1)
}

const PY = 'cp313'
const PLATFORMS = ['win_amd64', 'any']

function score(file) {
  const n = file.filename
  if (!n.endsWith('.whl')) return -1
  if (n.includes('manylinux') || n.includes('macosx') || n.includes('musllinux')) return -1
  const isCp = n.includes(PY)
  const isPy3 = /-py3-none-/.test(n)
  const isWin = n.includes('win_amd64')
  if (!isWin && !n.includes('none-any')) return -1
  if (!isCp && !isPy3 && !n.includes('none-any')) return -1
  // предпочитаем cp313-win_amd64, затем py3-none-any
  return (isCp && isWin ? 100 : 0) + (isPy3 ? 50 : 0) + (isWin ? 10 : 0)
}

async function latestWheel(name) {
  const r = await fetch('https://pypi.org/pypi/' + encodeURIComponent(name) + '/json', {
    signal: AbortSignal.timeout(30000),
  })
  if (!r.ok) throw new Error(name + ': pypi ' + r.status)
  const j = await r.json()
  const files = j.urls || []
  const scored = files.map((f) => ({ f, s: score(f) })).filter((x) => x.s >= 0)
  scored.sort((a, b) => b.s - a.s)
  if (!scored.length) throw new Error(name + ': нет подходящего wheel')
  return { version: j.info.version, file: scored[0].f }
}

fs.mkdirSync(OUT, { recursive: true })
let ok = 0
for (const name of names) {
  try {
    const { version, file } = await latestWheel(name)
    const dest = path.join(OUT, file.filename)
    if (fs.existsSync(dest) && fs.statSync(dest).size === file.size) {
      console.log('• ' + name + ' ' + version + ' — уже есть')
      ok++
      continue
    }
    const t0 = Date.now()
    const r = await fetch(file.url, { signal: AbortSignal.timeout(180000) })
    if (!r.ok) throw new Error('http ' + r.status)
    const buf = Buffer.from(await r.arrayBuffer())
    fs.writeFileSync(dest, buf)
    const mb = (buf.length / 1048576).toFixed(1)
    console.log('• ' + name + ' ' + version + ' — ' + mb + ' МБ за ' + ((Date.now() - t0) / 1000).toFixed(1) + ' с')
    ok++
  } catch (e) {
    console.error('× ' + name + ': ' + (e && e.message ? e.message : e))
  }
}
console.log('скачано ' + ok + ' из ' + names.length + ' → ' + OUT)
if (ok !== names.length) process.exit(1)
