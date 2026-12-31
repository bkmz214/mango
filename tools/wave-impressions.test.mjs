import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createWaveStore } from './wave-impressions.mjs'

function tmpFile() {
  const dir = mkdtempSync(join(tmpdir(), 'mango-wave-impressions-'))
  return { file: join(dir, 'wave-policy.json'), cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

const wave = [
  { id: 'cat:1', artist: 'A', title: 'One', source: 'catalog', arm: { clusterId: 'c1', bucket: 'core', source: 'catalog', armKey: 'catalog:core:c1' } },
  { id: 'cat:2', artist: 'B', title: 'Two', source: 'catalog', arm: { clusterId: 'c1', bucket: 'explore', source: 'catalog', armKey: 'catalog:explore:c1' } },
  { id: 'cat:3', artist: 'C', title: 'Three', source: 'catalog', arm: { clusterId: 'c2', bucket: 'core', source: 'catalog', armKey: 'catalog:core:c2' } },
]

test('impressions: полный цикл исходов, quality по рукам и персистентность', () => {
  const { file, cleanup } = tmpFile()
  try {
    const store = createWaveStore(file)
    const t0 = 100000
    store.recordWave({ waveId: 'w1', results: wave, now: t0 })
    const st = store.attributeEvent({ type: 'start', artist: 'A', title: 'One', pos: 0, ts: t0 + 1000 })
    assert.ok(st && st.finalized === false)
    assert.equal(store.attributeEvent({ type: 'start', artist: 'A', title: 'One', pos: 0, ts: t0 + 1500 }).finalized, false, 'повторный старт не удваивает счётчик')
    const like = store.attributeEvent({ type: 'like', artist: 'A', title: 'One', ts: t0 + 2000 })
    assert.equal(like.finalized, true)
    assert.equal(like.reward, 1)
    assert.equal(store.state.arms['catalog:core:c1'].s, 1)
    // Скип после лайка: pending уже закрыт — штрафа нет.
    const lateSkip = store.attributeEvent({ type: 'skip', artist: 'A', title: 'One', pos: 3, dur: 100, ts: t0 + 2500 })
    assert.equal(lateSkip, null)
    assert.equal(store.state.arms['catalog:core:c1'].f, 0)
    // Второй трек: быстрый скип → reward 0.
    const skip = store.attributeEvent({ type: 'skip', artist: 'B', title: 'Two', pos: 2, dur: 200, ts: t0 + 3000 })
    assert.equal(skip.reward, 0)
    assert.equal(store.state.arms['catalog:explore:c1'].f, 1)
    // Третий: дослушивание → 1.
    const fin = store.attributeEvent({ type: 'finish', artist: 'C', title: 'Three', pos: 180, dur: 200, ts: t0 + 4000 })
    assert.equal(fin.reward, 1)
    assert.equal(store.state.arms['catalog:core:c2'].s, 1)
    // Технический сбой и превью не трогают исходы.
    assert.equal(store.attributeEvent({ type: 'skip', artist: 'A', title: 'One', technical: true, ts: t0 + 5000 }), null)
    const q = store.quality(t0 + 6000)
    assert.equal(q.byArm['catalog:core:c1'].shown, 1)
    assert.equal(q.byArm['catalog:core:c1'].liked, 1)
    assert.equal(q.byArm['catalog:core:c1'].started, 1)
    assert.equal(q.byArm['catalog:explore:c1'].quickSkips, 1)
    assert.equal(q.byArm['catalog:core:c2'].finished, 1)
    assert.equal(q.byArm['catalog:core:c1'].likeRate, 1)
    assert.equal(store.state.pending.length, 0)
    // Перезагрузка с диска.
    const again = createWaveStore(file)
    assert.equal(again.state.recent.length, 3)
    assert.equal(again.state.arms['catalog:core:c1'].s, 1)
    assert.equal(again.quality(t0 + 6000).totals.liked, 1)
  } finally { cleanup() }
})

test('impressions: скалярные исходы не смешиваются с чужим треком и старые показы истекают', () => {
  const { file, cleanup } = tmpFile()
  try {
    const store = createWaveStore(file)
    const t0 = 100000
    store.recordWave({ waveId: 'w1', results: wave, now: t0 })
    assert.equal(store.attributeEvent({ type: 'like', artist: 'Unknown', title: 'Nobody', ts: t0 + 1000 }), null)
    // Через сутки показ уже не атрибутируется.
    const expired = store.attributeEvent({ type: 'like', artist: 'A', title: 'One', ts: t0 + 25 * 3600 * 1000 })
    assert.equal(expired, null)
    assert.equal(store.quality(t0).totals.liked, 0)
    assert.ok(store.state.arms['catalog:core:c1'] == null)
  } finally { cleanup() }
})

test('impressions: neutrальный поздний скип закрывает показ, но не обновляет бандита', () => {
  const { file, cleanup } = tmpFile()
  try {
    const store = createWaveStore(file)
    const t0 = 100000
    store.recordWave({ waveId: 'w1', results: wave, now: t0 })
    const s = store.attributeEvent({ type: 'skip', artist: 'A', title: 'One', pos: 70, dur: 100, ts: t0 + 2000 })
    assert.equal(s.finalized, true)
    assert.equal(s.reward, null)
    assert.equal(store.state.pending.length, 2)
    assert.equal(store.state.arms['catalog:core:c1'], undefined)
    assert.equal(store.quality(t0 + 3000).byArm['catalog:core:c1'].skipped, 1)
  } finally { cleanup() }
})
