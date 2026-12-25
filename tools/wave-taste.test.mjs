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
