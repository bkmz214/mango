import { test } from 'node:test'
import assert from 'node:assert/strict'
import { eventWeight, annotateSkips, feedbackEvents, skipWeight } from './rank.mjs'
import { sessionState } from './session-context.mjs'

const ev = (type, ts, extra = {}) => ({ type, artist: 'Джарахов', title: 'DRILL', ts, ...extra })

test('технический скип закрывает start, но сам не получает вес и повторность', () => {
  const rows = [ev('start', 1000, { pos: 0 }), ev('skip', 10000, { pos: 9, ratio: 0.05, technical: true })]
  const ann = annotateSkips(rows, 20000)
  assert.equal(eventWeight(ann[0]), 0, 'start перед техническим скипом не должен давать +0.15')
  const real = feedbackEvents(rows, 20000)
  assert.equal(real.reduce((s, e) => s + eventWeight(e), 0), 0)
  assert.equal(ann[1].skipRepeat, undefined)
})

test('preview скип закрывает start', () => {
  const ann = annotateSkips([ev('start', 1000), ev('skip', 2000, { preview: true })], 20000)
  assert.equal(eventWeight(ann[0]), 0)
})

test('технический скип не отменяет и не сбрасывает счётчик настоящего скипа', () => {
  const rows = [
    ev('start', 1000), ev('skip', 2000, { pos: 12, dur: 100, ratio: 0.12 }),
    ev('start', 3000), ev('skip', 4000, { pos: 0, technical: true }),
    ev('start', 5000), ev('skip', 6000, { pos: 12, dur: 100, ratio: 0.12 }),
  ]
  const out = feedbackEvents(rows, 10000)
  const skips = out.filter(e => e.type === 'skip')
  assert.equal(skips.length, 2)
  assert.deepEqual(skips.map(s => skipWeight(s)), [-0.05, -0.2], 'technical скип не увеличивает счётчик настоящих скипов')
  assert.ok(out.filter(e => e.type === 'start').every(s => eventWeight(s) === 0))
})

test('start и скип парятся по key при разной записи соисполнителей', () => {
  const rows = [
    { type: 'start', artist: 'ICEGERGERT, A-THIS 52', title: 'ZOV', key: 'ym:1', ts: 1000 },
    { type: 'skip', artist: 'Icegergert & A-THIS 52', title: 'ZOV', key: 'ym:1', pos: 2, dur: 100, ratio: 0.02, ts: 3000 },
  ]
  const out = feedbackEvents(rows, 10000)
  assert.equal(eventWeight(out.find(e => e.type === 'start')), 0)
})

test('скипы после половины трека не накручивают эскалацию артиста и повторы трека', () => {
  const rows = []
  for (let i = 0; i < 5; i++) {
    rows.push({ type: 'skip', artist: 'MACAN', title: 'Song' + i, ratio: 0.6, pos: 120, dur: 200, ts: 1000 + i * 1000 })
  }
  rows.push({ type: 'skip', artist: 'MACAN', title: 'Other', pos: 10, dur: 200, ratio: 0.05, ts: 10000 })
  const ann = annotateSkips(rows, 20000)
  const last = ann[ann.length - 1]
  assert.equal(last.artistSkips, 1, 'половинные скипы не должны ускорять эскалацию артиста')
  assert.equal(last.skipRepeat, 1)
})

test('sessionState: голый непарный start (+0.15) не считается принятым треком сессии', () => {
  const rows = [
    { type: 'start', weight: 0.15, vec: Float32Array.from([0, 1]), artist: 'Basta', ts: 1000 },
    { type: 'start', weight: 0.15, vec: Float32Array.from([0, 1]), artist: 'Basta', ts: 2000 },
  ]
  const s = sessionState(rows, 3000)
  assert.equal(s.accepted, 0)
  assert.equal(s.vec, null)
})
