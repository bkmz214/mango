// Гейт импорта: подделка с верной длительностью не должна проходить.
//
// Это регрессионный тест на баг, который стоил 25 битых файлов в библиотеке
// (docs/audit-library-20261210.md): импорт сверял только длительность, поэтому
// чужой трек с верным названием, артистом и секундами ложился молча.
// Тест офлайновый: сеть, токен и ffmpeg подменяются, проверяется сам приговор.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  durationTolerance,
  durationProblem,
  soundProblem,
  checkDownloaded,
} from './import-gate.mjs'

const SAME = { verdict: 'same', score: 0.99, reason: '' }
const DIFFERENT = { verdict: 'different', score: 0.02, reason: 'сходство 0.020' }
const UNCHECKED = { verdict: 'unchecked', score: 0, reason: 'в Яндексе не нашлось' }

test('допуск по длительности: не меньше 10 с, иначе 12%', () => {
  assert.equal(durationTolerance(60), 10) // 12% от 60 = 7.2 -> пол 10
  assert.equal(durationTolerance(200), 24) // 12% от 200 = 24
})

test('длительность в допуске — расхождения нет', () => {
  assert.equal(durationProblem(183, 183), null)
  assert.equal(durationProblem(183, 190), null) // 7 с при допуске 21.96
})

test('длительность вне допуска — приговор с числами', () => {
  const p = durationProblem(102.6, 306)
  assert.ok(p, 'должно быть расхождение')
  assert.match(p, /306\.0/)
  assert.match(p, /102\.6/)
})

test('неизвестная длительность — не приговор, а не повод выбрасывать файл', () => {
  assert.equal(durationProblem(0, 100), null)
  assert.equal(durationProblem(100, 0), null)
  assert.equal(durationProblem(undefined, 100), null)
  assert.equal(durationProblem(100, NaN), null)
})

test('звук: подмена — приговор, совпадение и «не проверено» — нет', () => {
  assert.ok(soundProblem(DIFFERENT))
  assert.equal(soundProblem(SAME), null)
  assert.equal(soundProblem(UNCHECKED), null) // редкий жанр: проверять нечем
  assert.equal(soundProblem(null), null)
})

test('подделка с верной длительностью отклоняется (тот самый баг)', async () => {
  const r = await checkDownloaded({
    file: 'x.mp3',
    artist: 'GoldZoro',
    title: 'BLOW HARDSTYLE',
    wantDur: 183,
    probeDuration: async () => 183, // длительность совпала — первая заслонка молчит
    verifyBySound: async () => DIFFERENT, // а звук чужой
  })
  assert.equal(r.ok, false)
  assert.equal(r.stage, 'sound')
  assert.match(r.reason, /другой трек/)
})

test('неверная длительность отклоняется до проверки звука', async () => {
  let soundCalled = false
  const r = await checkDownloaded({
    file: 'x.mp3',
    artist: 'nashi',
    title: 'ENIGMA',
    wantDur: 102.6,
    probeDuration: async () => 306,
    verifyBySound: async () => { soundCalled = true; return SAME },
  })
  assert.equal(r.ok, false)
  assert.equal(r.stage, 'duration')
  assert.equal(soundCalled, false, 'звук не должен скачиваться, если уже видно расхождение')
})

test('верный файл проходит, счёт сходства возвращается', async () => {
  const r = await checkDownloaded({
    file: 'x.mp3',
    artist: 'a',
    title: 'b',
    wantDur: 200,
    probeDuration: async () => 200,
    verifyBySound: async () => SAME,
  })
  assert.equal(r.ok, true)
  assert.equal(r.stage, 'ok')
  assert.equal(r.sound.score, 0.99)
})

test('без длительности звук всё равно проверяется (дыра на путях без duration)', async () => {
  let soundCalled = false
  const r = await checkDownloaded({
    file: 'x.mp3',
    artist: 'a',
    title: 'b',
    wantDur: 0,
    probeDuration: async () => 0,
    verifyBySound: async () => { soundCalled = true; return DIFFERENT },
  })
  assert.equal(soundCalled, true, 'звук обязан проверяться даже без длительности')
  assert.equal(r.ok, false)
  assert.equal(r.stage, 'sound')
})

test('«проверить нечем» не выдаётся за успех: verdict виден вызывающему', async () => {
  const r = await checkDownloaded({
    file: 'x.mp3',
    artist: 'slxughter',
    title: 'fatalism',
    wantDur: 133,
    probeDuration: async () => 133,
    verifyBySound: async () => UNCHECKED,
  })
  assert.equal(r.ok, true)
  assert.equal(r.sound.verdict, 'unchecked')
  assert.ok(r.sound.reason)
})

test('сбой probeDuration не роняет импорт, а переходит к звуку', async () => {
  const r = await checkDownloaded({
    file: 'x.mp3',
    artist: 'a',
    title: 'b',
    wantDur: 100,
    probeDuration: async () => { throw new Error('ffprobe упал') },
    verifyBySound: async () => SAME,
  })
  assert.equal(r.ok, true)
})

test('без verifyBySound гейт не притворяется, что проверил', async () => {
  await assert.rejects(
    () => checkDownloaded({ file: 'x.mp3', artist: 'a', title: 'b', wantDur: 0 }),
    /нужен verifyBySound/
  )
})
