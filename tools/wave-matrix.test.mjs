import test from 'node:test'
import assert from 'node:assert/strict'
import { openCatalog, upsertTrack, setVector } from './catalog.mjs'
import { matrixFor } from './vector-cache.mjs'
import { rankCatalog } from './wave-catalog.mjs'
import { rankWaveAsync } from './wave-rank-client.mjs'

test('version affinity changes equal candidates in both worker and direct ranking', async t => {
  const db = openCatalog(':memory:')
  t.after(()=>db.close())
  for (const [i,title] of ['A (Original)','B (Nightcore)','C'].entries()) {
    const {id}=upsertTrack(db,{artist:`artist${i}`,title,genre:'Phonk'})
    setVector(db,id,i===2?[0,1]:[1,0])
  }
  const matrix=matrixFor(db)
  const base={profile:[1,0],limit:2,novelty:0}
  const baseline=rankCatalog(db,base)
  assert.equal(baseline[0].title,'A (Original)')
  assert.deepEqual(rankCatalog(db,{...base,versionTaste:new Map()}),baseline)
  const opts={...base,versionTaste:new Map([['phonk',new Map([['nightcore',.04]])]])}
  const ranked=rankCatalog(db,opts)
  assert.equal(ranked[0].title,'B (Nightcore)')
  assert.deepEqual((await rankWaveAsync(matrix,opts)).rows,ranked)
  assert.equal(rankCatalog(db,{...opts,banArtists:new Set(['artist1'])})[0].title,'A (Original)')
  assert.deepEqual(rankCatalog(db,{...opts,profile:null}),rankCatalog(db,{...base,profile:null}))
})

test('worker ranks the same immutable snapshot, including after a catalogue refresh', async t => {
  const db = openCatalog(':memory:')
  t.after(() => db.close())
  const options = { profile: [1, 2, 3], salt: 372, novelty: 0.3, limit: 24 }
  for (let i = 1; i <= 3; i++) {
    const { id } = upsertTrack(db, { artist: `artist${i}`, title: 'test', preview_url: 'http://example.invalid/test' })
    setVector(db, id, [i, 1, 3], 'test')
    const m = matrixFor(db, { maxAgeMs: 0 })
    assert.ok(m.mat.buffer instanceof SharedArrayBuffer)
    const expected = rankCatalog(db, options)
    assert.equal(expected.length, i)
    for (const { rows } of await Promise.all([rankWaveAsync(m, options), rankWaveAsync(m, options)])) {
      assert.deepEqual(rows, expected)
    }
  }
})
