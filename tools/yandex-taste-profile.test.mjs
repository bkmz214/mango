import test from 'node:test'
import assert from 'node:assert/strict'
import { openCatalog, upsertTrack, setVector } from './catalog.mjs'
import { buildProfile, cosine } from './wave-catalog.mjs'

function addTracks(db, artist, n, vec) {
  for (let i = 0; i < n; i += 1) {
    const { id } = upsertTrack(db, { artist, title: `Song ${i}`, duration: 180 })
    setVector(db, id, vec, 'test')
  }
}

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps

test('лайк артиста из Яндекса: вес 1.5 раскладывается по векторам каталога и двигает профиль', () => {
  const db = openCatalog(':memory:')
  try {
    addTracks(db, 'Other', 2, [0, 1, 0, 0])
    addTracks(db, 'Liked', 2, [1, 0, 0, 0])
    const now = 1_800_000_000_000
    const base = [
      { type: 'finish', artist: 'Other', title: 'Song 0', ts: now, weightScale: 1 },
      { type: 'finish', artist: 'Other', title: 'Song 1', ts: now, weightScale: 1 },
    ]
    const before = buildProfile(db, base, { now })
    assert.equal(before.evidence, 2)
    assert.deepEqual(before.topArtists, ['Other'])
    assert.equal(cosine(before.vec, [0, 1, 0, 0]), 1)

    const like = { type: 'like', artist: 'Liked', title: '', scope: 'artist', ts: now, weightScale: 0.75, imported: 'yandex' }
    const after = buildProfile(db, [...base, like], { now })
    // like = 2 × 0.75 = 1.5; на два трека артиста — по 0.75 каждому.
    assert.ok(near(after.evidence, 3.5), 'evidence=' + after.evidence)
    assert.ok(after.topArtists.includes('Liked'), 'артист из лайка попадает в topArtists: ' + after.topArtists)
    assert.ok(after.topArtists.includes('Other'))
    const toward = cosine(after.vec, [1, 0, 0, 0])
    assert.ok(toward > 0.55 && toward < 0.75, 'профиль повернулся к лайкнутому артисту: ' + toward)
    assert.ok(cosine(after.vec, [0, 1, 0, 0]) < 1)
  } finally { db.close() }
})

test('лайк артиста без треков в каталоге: используют seed- и library-векторы; без векторов — ноль влияния', () => {
  const db = openCatalog(':memory:')
  try {
    addTracks(db, 'Other', 1, [0, 1, 0, 0])
    const now = 1_800_000_000_000
    const like = (artist) => ({ type: 'like', artist, title: '', scope: 'artist', ts: now, weightScale: 0.75, imported: 'yandex' })
    const seedVectors = {
      'shadowreiker|one': { vec: [1, 0, 0, 0], artist: 'ShadowReiker', title: 'One', model: 'test' },
      'shadowreiker|two': { vec: [1, 0, 0, 0], artist: 'ShadowReiker', title: 'Two', model: 'test' },
    }
    const fromSeed = buildProfile(db, [like('ShadowReiker')], { now, seedVectors })
    assert.ok(near(fromSeed.evidence, 1.5), 'evidence=' + fromSeed.evidence)
    assert.deepEqual(fromSeed.topArtists, ['ShadowReiker'])
    assert.ok(near(cosine(fromSeed.vec, [1, 0, 0, 0]), 1))

    const libVectors = {
      l1: { vec: [0, 0, 1, 0], artist: 'Lib Artist', title: 'Lib One' },
      l2: { vec: [0, 0, 1, 0], artist: 'Lib Artist', title: 'Lib Two' },
    }
    const fromLib = buildProfile(db, [like('Lib Artist')], { now, libVectors })
    assert.ok(near(fromLib.evidence, 1.5))
    assert.deepEqual(fromLib.topArtists, ['Lib Artist'])
    assert.ok(near(cosine(fromLib.vec, [0, 0, 1, 0]), 1))

    const empty = buildProfile(db, [like('Nobody Knows')], { now, seedVectors, libVectors })
    assert.equal(empty.evidence, 0)
    assert.equal(empty.vec, null)
    assert.deepEqual(empty.topArtists, [])
  } finally { db.close() }
})

test('дизлайк артиста из Яндекса: вес -2 уводит профиль, но не делает артиста любимым', () => {
  const db = openCatalog(':memory:')
  try {
    addTracks(db, 'Other', 2, [0, 1, 0, 0])
    addTracks(db, 'Bad', 2, [1, 0, 0, 0])
    const now = 1_800_000_000_000
    const base = [
      { type: 'finish', artist: 'Other', title: 'Song 0', ts: now, weightScale: 1 },
      { type: 'finish', artist: 'Other', title: 'Song 1', ts: now, weightScale: 1 },
    ]
    const before = buildProfile(db, base, { now })
    const dislike = { type: 'dislike', artist: 'Bad', title: '', scope: 'artist', ts: now, weightScale: 1, imported: 'yandex' }
    const after = buildProfile(db, [...base, dislike], { now })
    assert.ok(near(after.evidence, 4), 'evidence=' + after.evidence)
    assert.equal(after.topArtists.includes('Bad'), false)
    assert.ok(cosine(after.vec, [1, 0, 0, 0]) < 0, 'вектор ушёл в сторону от дизлайкнутого артиста')
    assert.ok(cosine(after.vec, [0, 1, 0, 0]) < cosine(before.vec, [0, 1, 0, 0]))
  } finally { db.close() }
})

test('вес лайка артиста затухает от якоря импорта, а не обнуляется при перечитывании', () => {
  const db = openCatalog(':memory:')
  try {
    addTracks(db, 'Liked', 1, [1, 0, 0, 0])
    const now = 1_800_000_000_000
    const ts = now - 21 * 24 * 60 * 60 * 1000
    const fresh = buildProfile(db, [{ type: 'like', artist: 'Liked', title: '', scope: 'artist', ts: now, weightScale: 0.75 }], { now })
    const old = buildProfile(db, [{ type: 'like', artist: 'Liked', title: '', scope: 'artist', ts, weightScale: 0.75 }], { now })
    assert.ok(near(fresh.evidence, 1.5))
    // Через TAU_DAYS=21 дней вес падает примерно в e раз.
    assert.ok(near(old.evidence, 1.5 / Math.E, 0.02), 'старый лайк: ' + old.evidence)
  } finally { db.close() }
})
