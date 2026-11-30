import fs from 'node:fs'
const file = 'tools/hub-server.mjs'
const src = fs.readFileSync(file, 'utf8')
const lines = src.split('\r\n')
const i = lines.findIndex((l) => l === '  let prior = null')
if (i < 0) throw new Error('decl not found')
if (lines[i - 1] !== '  if (!noProfile && !seedId && !opts.seedVec) {') throw new Error('unexpected prev: ' + JSON.stringify(lines[i - 1]))
lines.splice(i, 1)
lines.splice(i - 1, 0, '  let prior = null')
const out = lines.join('\r\n')
if (!out.includes('\r\n')) throw new Error('CRLF lost')
fs.writeFileSync(file, out)
console.log('ok')
