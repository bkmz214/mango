import test from 'node:test'
import assert from 'node:assert/strict'
import { openCatalog, upsertTrack, findByKey, setVector, getVector } from './catalog.mjs'
import { buildProfile } from './wave-catalog.mjs'

function fresh(t) {
  const db = openCatalog(':memory:')
  t.after(() => db.close())
  return db
}

const song = title => ({ artist: 'Demo', title })

test('four versions keep independent IDs, previews and vectors on reimport', t => {
  const db = fresh(t)
  const rows = ['Original', 'Slowed', 'Nightcore', 'Super Slowed'].map((name, i) => ({
    ...song(`Song (${name})`), deezer_id: String(i + 1), preview_url: `https://example.invalid/${i}`,
  }))
  const ids = rows.map((row, i) => {
    const { id } = upsertTrack(db, row)
    setVector(db, id, [1, i], 'test')
    return id
  })
  assert.equal(new Set(ids).size, 4)
  for (const [i, row] of rows.entries()) {
    assert.deepEqual(upsertTrack(db, row), { id: ids[i], inserted: false })
    assert.equal(findByKey(db, row.artist, row.title).preview_url, row.preview_url)
    assert.deepEqual([...getVector(db, ids[i])], [1, i])
  }
})

test('absent Nightcore is not the original, even without source IDs', t => {
  const db = fresh(t)
  upsertTrack(db, song('Song (Original)'))
  assert.equal(findByKey(db, 'Demo', 'Song [Nightcore]'), null)
  const versions = ['Song (DJ A Remix)', 'Song [DJ B Remix]', 'Song (Slowed + Reverb)', 'Song (Slowed)', 'Song (Кавер)', 'Song']
  assert.equal(new Set(versions.map(title => upsertTrack(db, song(title)).id)).size, versions.length)
  assert.equal(findByKey(db, 'Demo', 'Song - Slowed').title, 'Song (Slowed)')
})

test('old collapsed key keeps its ID without claiming another version', t => {
  const db = fresh(t)
  const old = { ...song('Song (Nightcore)'), deezer_id: '42', preview_url: 'old' }
  const { id } = upsertTrack(db, old)
  db.prepare('UPDATE tracks SET key = ? WHERE id = ?').run('demo|song', id)
  assert.equal(findByKey(db, 'Demo', 'Song'), null)
  assert.equal(findByKey(db, 'Demo', old.title).id, id)
  assert.equal(findByKey(db, 'Demo', 'Song - Nightcore')?.id, id)
  const plain = upsertTrack(db, { ...song('Song'), preview_url: 'plain' })
  assert.notEqual(plain.id, id)
  assert.equal(findByKey(db, 'Demo', 'Song').id, plain.id)
  assert.equal(upsertTrack(db, old).id, id)
  assert.equal(findByKey(db, 'Demo', old.title).preview_url, 'old')
})

test('reimport by source ID cannot replace audio when version tags conflict', t => {
  const db = fresh(t)
  const { id } = upsertTrack(db, { ...song('Song (Original)'), deezer_id: '55', preview_url: 'original' })
  assert.deepEqual(upsertTrack(db, { ...song('Song (Nightcore)'), deezer_id: '55', preview_url: 'wrong' }), { id, inserted: false })
  assert.equal(findByKey(db, 'Demo', 'Song (Original)').preview_url, 'original')
  assert.equal(findByKey(db, 'Demo', 'Song (Nightcore)'), null)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tracks').get().n, 1)
})

test('exact library ID wins over a catalog title, even with identical tags', t => {
  const db = fresh(t)
  const { id } = upsertTrack(db, song('Song (Original)'))
  setVector(db, id, [1, 0, 0], 'test')
  const libVectors = { local: { ...song('Song (Nightcore)'), vec: [0, 1, 0] } }
  for (const title of ['Song (Nightcore)', 'Song (Original)']) {
    const event = { ...song(title), type: 'like', songId: 'local', ts: Date.now() }
    assert.deepEqual([...buildProfile(db, [event], { libVectors }).vec], [0, 1, 0])
  }
  assert.equal(buildProfile(db, [{ ...song('Song (Nightcore)'), type: 'like' }]).vec, null)
})
