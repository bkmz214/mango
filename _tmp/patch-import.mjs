import fs from 'node:fs'
const f = 'web/src/mango/App2.tsx'
let s = fs.readFileSync(f, 'utf8')
const old = 'hubWave, hubWaveDetail,'
if (s.split(old).length - 1 !== 1) throw new Error('import not found')
s = s.replace(old, 'hubWaveDetail,')
fs.writeFileSync(f, s)
console.log('ok')
