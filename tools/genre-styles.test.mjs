import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openCatalog, setVector, upsertTrack } from './catalog.mjs'
import { buildStyleTiles } from './onboarding.mjs'
import {
  ALWAYS_TILE_TAGS, STYLE_ANCHORS, TILE_TAG_ORDER, backfillGenreTags, styleAnchors, styleTagForGenre,
} from './genre-styles.mjs'

test('styleTagForGenre: жанры iTunes и русские локали дают канонический стиль', () => {
  assert.equal(styleTagForGenre('Hip-Hop/Rap'), 'hip hop')
  assert.equal(styleTagForGenre('Хип-хоп'), 'hip hop')
  assert.equal(styleTagForGenre('R&B/Soul'), 'soul')
  assert.equal(styleTagForGenre("Jungle/Drum'n'bass"), 'drum and bass')
  assert.equal(styleTagForGenre('Alternative'), 'alt rock')
  assert.equal(styleTagForGenre('Rock'), 'rock')
  assert.equal(styleTagForGenre('Jazz'), 'jazz')
  assert.equal(styleTagForGenre('Classical'), 'classical')
  assert.equal(styleTagForGenre('Holiday'), null)
  assert.equal(styleTagForGenre(null), null)
  assert.equal(styleTagForGenre('  ROCK  '), 'rock')
})

test('опоры есть у всех широких жанров и у ключевых стилей', () => {
  for (const tag of ['hip hop', 'pop', 'rock', 'jazz', 'classical', 'electronic', 'metal', 'country', 'soul', 'reggae', 'folk', 'blues', 'techno', 'house', 'hardstyle']) {
    assert.ok((STYLE_ANCHORS[tag] || []).length >= 4, `нет опор для ${tag}`)
  }
  assert.ok(styleAnchors('Jazz').includes('Miles Davis'))
  assert.deepEqual(styleAnchors('unknown-style'), [])
  for (const tag of ['pop', 'rock', 'jazz', 'electronic']) assert.ok(ALWAYS_TILE_TAGS.has(tag))
})

function tempDb(t) {
  const dir = mkdtempSync(join(tmpdir(), 'genres-'))
  const db = openCatalog(join(dir, 'catalog.db'))
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }) })
  return db
}

function add(db, { artist, title, tag = null, genre = null }) {
  const { id } = upsertTrack(db, { artist, title, tag, genre })
  setVector(db, id, [1, 0, 0.1], 'test')
  return id
}

test('backfillGenreTags: проставляет теги только пустым и идемпотентен', (t) => {
  const db = tempDb(t)
  const pop = add(db, { artist: 'A', title: 'Pop Track', genre: 'Pop' })
  const rap = add(db, { artist: 'B', title: 'Rap Track', genre: 'Hip-Hop/Rap' })
  const tagged = add(db, { artist: 'C', title: 'Phonk Track', genre: 'Pop', tag: 'phonk' })
  const unknown = add(db, { artist: 'D', title: 'Holiday', genre: 'Holiday' })
  const first = backfillGenreTags(db)
  assert.equal(first.updated, 2)
  const get = (id) => db.prepare('SELECT tag FROM tracks WHERE id = ?').get(id).tag
  assert.equal(get(pop), 'pop')
  assert.equal(get(rap), 'hip hop')
  assert.equal(get(tagged), 'phonk')
  assert.equal(get(unknown), null)
  const second = backfillGenreTags(db)
  assert.equal(second.updated, 0)
})

test('плитки после бэкфилла: широкие жанры впереди, даже с одним треком', (t) => {
  const db = tempDb(t)
  add(db, { artist: 'K', title: 'Rap', genre: 'Hip-Hop/Rap', tag: 'hip hop' })
  add(db, { artist: 'P', title: 'Pop', genre: 'Pop' })
  add(db, { artist: 'R', title: 'Rock', genre: 'Rock' })
  add(db, { artist: 'J', title: 'Jazz', genre: 'Jazz' })
  add(db, { artist: 'E', title: 'Electronic', genre: 'Electronic' })
  add(db, { artist: 'N', title: 'Noise', genre: 'Noise', tag: 'random-niche' })
  backfillGenreTags(db)
  const tiles = buildStyleTiles(db, { minCount: 8, limit: 60 })
  const tags = tiles.map((x) => x.tag)
  assert.deepEqual(tags.slice(0, 5), TILE_TAG_ORDER.slice(0, 5))
  assert.deepEqual(tags.slice(0, 5), ['hip hop', 'pop', 'rock', 'jazz', 'electronic'])
  assert.ok(!tags.includes('random-niche'), 'нишевый одиночка по-прежнему отсекается порогом')
  const labels = Object.fromEntries(tiles.map((x) => [x.tag, x.label]))
  assert.equal(labels.pop, 'Поп')
  assert.equal(labels.rock, 'Рок')
  assert.equal(labels['electronic'], 'Электроника')
  assert.equal(labels['jazz'], 'Джаз')
})
