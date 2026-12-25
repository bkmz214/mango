import test from 'node:test'
import assert from 'node:assert/strict'
import { openCatalog, upsertTrack, countWithVectors } from './catalog.mjs'
import { growthBatch } from './wave-growth.mjs'

test('growth recovers missing vectors, yields to playback and retries after service failure', async t => {
  const db = openCatalog(':memory:')
  t.after(() => db.close())
  const state = { failed: 0, added: 0 }
  for (const title of ['first', 'second']) upsertTrack(db, { artist: 'sample', title, preview_url: 'https://example.invalid/' + title })
  let busy = false
  const run = embed => growthBatch(db, state, 10, () => busy, embed).recover()
  await run(async () => { throw new Error('embed 503') })
  assert.equal(state.offline, true)
  assert.equal(countWithVectors(db), 0)
  const vec = new Float32Array(512).fill(0.1)
  await run(async () => { busy = true; return vec })
  assert.equal(countWithVectors(db), 1)
  assert.equal(state.interrupted, true)
  busy = false
  await run(async () => [1, 2])
  assert.equal(countWithVectors(db), 1)
  await run(async () => vec)
  assert.equal(countWithVectors(db), 2)
  assert.equal(state.recovered, 1)
})
