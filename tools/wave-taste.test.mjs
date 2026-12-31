import test from 'node:test'
import assert from 'node:assert/strict'
import { eventWeight } from './rank.mjs'
import { openCatalog, upsertTrack, setVector } from './catalog.mjs'
import { rankCatalog } from './wave-catalog.mjs'

test('explicit play is stronger only after a genuine start', () => {
  const pick = { type: 'start', selected: true }
  assert.ok(eventWeight(pick) > eventWeight({ type: 'start' }))
  assert.ok(eventWeight(pick) < eventWeight({ type: 'finish' }))
  assert.equal(eventWeight({ ...pick, quickSkip: true }), 0)
  assert.equal(eventWeight({ ...pick, preview: true }), 0)
})

test('session exclusion works in an unfiltered wave and expires with the session', t => {
  const db = openCatalog(':memory:')
  t.after(() => db.close())
  for (const [artist, vec] of [['North', [1, 0]], ['South', [0, 1]]]) {
    const { id } = upsertTrack(db, { artist, title: 'Sample', preview_url: 'https://example.invalid/a' })
    setVector(db, id, vec, 'test')
  }
  const options = { profile: [1, 0], limit: 2, salt: 2 }
  assert.deepEqual(rankCatalog(db, { ...options, banArtists: new Set(['north']) }).map(t => t.artist), ['South'])
  assert.equal(rankCatalog(db, options)[0].artist, 'North')
})

test('личная волна не вытаскивает далёкий трек из глубокого хвоста', t => {
  const db = openCatalog(':memory:')
  t.after(() => db.close())
  for (let i = 0; i < 250; i++) {
    const { id } = upsertTrack(db, { artist: 'Near' + i, title: 'Sample', preview_url: 'https://example.invalid/a' })
    setVector(db, id, [1, 0], 'test')
  }
  const { id: farId } = upsertTrack(db, { artist: 'Far', title: 'Sample', preview_url: 'https://example.invalid/a' })
  setVector(db, farId, [0.8, 0.6], 'test')
  const options = { profile: { vec: [1, 0], evidence: 10 }, tasteGuard: true, limit: 24, perArtist: 1, novelty: 0.3 }
  for (const salt of [1, 7, 42, 117, 256]) {
    const rows = rankCatalog(db, { ...options, salt })
    assert.equal(rows.length, 24)
    assert.ok(rows.every(r => r.id !== farId), 'далёкий трек из хвоста попал в личную волну')
  }
})
