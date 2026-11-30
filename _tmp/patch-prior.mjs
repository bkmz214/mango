import fs from 'node:fs'

const file = 'tools/hub-server.mjs'
const src = fs.readFileSync(file, 'utf8')
const lines = src.split('\r\n')

const idxOf = (needle, from = 0) => {
  for (let i = from; i < lines.length; i += 1) if (lines[i].includes(needle)) return i
  return -1
}

// 1) prior объявляется до блока онбординга: он нужен и мультипрофилю.
const a = idxOf('// Онбординг — prior, поведение вытесняет его по мере evidence')
const b = idxOf('let prior = readProfile(path.join(process.cwd(), \'data\', \'taste-onboarding.json\'))', a)
if (a < 0 || b !== a + 1) throw new Error('onboarding block not found: ' + a + ' ' + b)
lines[b] = "    prior = readProfile(path.join(process.cwd(), 'data', 'taste-onboarding.json'))"
lines.splice(a, 0, '  let prior = null')

// 2) направления вкуса считаются по истории станции, а не по всей истории.
const c = idxOf('const built = buildProfiles(db, eventsWithDislikes(events), { libVectors: loadLibVectors(), seedVectors: seedVecs })', a)
if (c < 0) throw new Error('buildProfiles in multi not found')
lines[c] = lines[c].replace('eventsWithDislikes(events)', 'eventsWithDislikes(tasteEvents)')

// 3) prior уходит в ранжирование: в многопрофильной ветке он раньше терялся.
const d = idxOf('    profile, profiles: multi, limit,')
if (d < 0) throw new Error('rankCatalog multi args not found')
lines[d] = '    profile, profiles: multi, prior, limit,'

const out = lines.join('\r\n')
if (!out.includes('\r\n')) throw new Error('CRLF lost')
if (out.length < src.length) throw new Error('file shrank unexpectedly')
fs.writeFileSync(file, out)
console.log('ok', src.length, '->', out.length)
