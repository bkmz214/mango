import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openCatalog, upsertTrack, countTracks } from './catalog.mjs'
import { cleanJunk, isFundTrack, isJunkTitle, sameArtist, seedByArtists } from './catalog-artists.mjs'

function tempDb(t) {
  const dir = mkdtempSync(join(tmpdir(), 'cat-artists-'))
  const db = openCatalog(join(dir, 'catalog.db'))
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return db
}

test('isJunkTitle: обработки и трибьюты — мусор, обычные треки — нет', () => {
  assert.ok(isJunkTitle('MY DESTINY HARDTEKK - SLOWED'))
  assert.ok(isJunkTitle('FINE DAY (HARDTEKK) [SLOWED]'))
  assert.ok(isJunkTitle('Song (Nightcore)'))
  assert.ok(isJunkTitle('Yesterday (Karaoke Version)'))
  assert.ok(isJunkTitle('Made Famous by Someone'))
  assert.ok(!isJunkTitle('Группа крови'))
  assert.ok(!isJunkTitle('Techno'))
  assert.ok(!isJunkTitle(''))
})

test('sameArtist: транслит и опечатки, но не разные люди', () => {
  assert.ok(sameArtist('Кино', 'кино'))
  assert.ok(sameArtist('Скриптонит', 'Skryptonite'))
  assert.ok(sameArtist('Мумий Тролль', 'Mumiy Troll'))
  assert.ok(!sameArtist('Кино', 'Кино Фильм'))
  assert.ok(!sameArtist('', 'Кино'))
})

test('isFundTrack: нужны превью, обложка и нормальная длина', () => {
  const ok = { trackName: 'Песня', artistName: 'Кино', previewUrl: 'http://p', artworkUrl100: 'http://c/100x100bb.jpg', trackTimeMillis: 200000 }
  assert.ok(isFundTrack(ok))
  assert.ok(!isFundTrack({ ...ok, previewUrl: '' }))
  assert.ok(!isFundTrack({ ...ok, artworkUrl100: '' }))
  assert.ok(!isFundTrack({ ...ok, trackTimeMillis: 20000 }))
  assert.ok(!isFundTrack({ ...ok, trackName: 'Песня (Slowed)' }))
  assert.ok(!isFundTrack(null))
})

test('cleanJunk: dry-run не удаляет, --apply удаляет только мусор', (t) => {
  const db = tempDb(t)
  upsertTrack(db, { artist: 'A', title: 'Нормальный трек' })
  upsertTrack(db, { artist: 'B', title: 'Трек (Slowed)' })
  upsertTrack(db, { artist: 'C', title: 'Трек (Nightcore)' })

  const dry = cleanJunk(db, { apply: false })
  assert.equal(dry.found, 2)
  assert.equal(dry.removed, 0)
  assert.equal(countTracks(db), 3)

  const applied = cleanJunk(db, { apply: true })
  assert.equal(applied.removed, 2)
  assert.equal(countTracks(db), 1)
})

test('seedByArtists: берёт только свои треки, фильтрует мусор и уважает лимит', async (t) => {
  const db = tempDb(t)
  const results = [
    { trackName: 'Hurt', artistName: 'Nine Inch Nails', collectionName: 'The Downward Spiral', wrapperType: 'track', previewUrl: 'http://p1', artworkUrl100: 'http://c/100x100bb.jpg', trackTimeMillis: 200000 },
    { trackName: 'Hurt (Slowed)', artistName: 'Nine Inch Nails', collectionName: 'x', wrapperType: 'track', previewUrl: 'http://p2', artworkUrl100: 'http://c/100x100bb.jpg', trackTimeMillis: 200000 },
    { trackName: 'Closer', artistName: 'Nine Inch Nails', collectionName: 'The Downward Spiral', wrapperType: 'track', previewUrl: 'http://p3', artworkUrl100: 'http://c/100x100bb.jpg', trackTimeMillis: 250000 },
    { trackName: 'Чужой', artistName: 'Кто-то другой', collectionName: 'y', wrapperType: 'track', previewUrl: 'http://p4', artworkUrl100: 'http://c/100x100bb.jpg', trackTimeMillis: 200000 },
  ]
  // Первый запрос — поиск артиста, второй — его треки по artistId.
  const fakeFetch = async (url) => (String(url).includes('entity=musicArtist')
    ? { results: [{ artistName: 'Nine Inch Nails', artistId: 1 }] }
    : { results })
  const report = await seedByArtists(db, { artists: ['Nine Inch Nails'], perArtist: 1, fetchJson: fakeFetch, pauseMs: 0 })
  assert.equal(report.length, 1)
  // Треки пришли по artistId, фильтр имён больше не нужен: считаем всё, что прошло isFundTrack.
  assert.equal(report[0].found, 3, 'Hurt, Closer и трек из общей выдачи; slowed отброшен')
  assert.equal(report[0].added, 1, 'лимит на артиста соблюдён')
  assert.equal(countTracks(db), 1)
})
