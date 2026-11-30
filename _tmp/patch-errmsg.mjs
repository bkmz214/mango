import fs from 'node:fs'
const f = 'web/src/api.ts'
let s = fs.readFileSync(f, 'utf8')
const old = `      lastErr = String(e && e.message ? e.message : e)`
if (s.split(old).length - 1 !== 1) throw new Error('lastErr line not found')
// «Failed to fetch» ничего не говорит человеку: это не диагноз, а имя исключения.
const neu = `      // Браузерное «Failed to fetch» человеку не говорит ничего — говорим, что не так.
      lastErr = e && e.name === 'TypeError' ? 'Хаб не отвечает' : String(e && e.message ? e.message : e)`
s = s.replace(old, neu)
fs.writeFileSync(f, s)
console.log('ok')
