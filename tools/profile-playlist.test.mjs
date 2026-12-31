import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, unlinkSync, rmdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { addTrack, getPlaylist, setOrder } from './catalog-playlists.mjs'
import { snapshotPlaylist, resolveOrder, matchCatalogTracks } from './profile-playlist.mjs'
import { openCatalog, upsertTrack } from './catalog.mjs'

test('iTunes references match only the exact prefixed catalog key', t => {
  const db = openCatalog(':memory:')
  t.after(() => db.close())
  const track = { artist: 'Artist', title: 'Same', preview_url: 'https://example.invalid/track.mp3' }
  const { id } = upsertTrack(db, { ...track, deezer_id: 'it:123' })
  const saved = snapshotPlaylist({ id: 'p', name: 'Mix', tracks: [{ ...track, id }] }, db)
  assert.equal(saved.tracks[0].deezerId, 'it:123')
  assert.equal(matchCatalogTracks(saved.tracks, db).get(`cat:${id}`), `cat:${id}`)
  db.prepare('UPDATE tracks SET deezer_id = ? WHERE id = ?').run('it:123.0', id)
  assert.equal(matchCatalogTracks(saved.tracks, db).size, 0)
})

test('снимок плейлиста переживает дубли треков из старой синхронизации', t => {
  const db = openCatalog(':memory:')
  t.after(() => db.close())
  const saved = snapshotPlaylist({ id: 'p', name: 'муз', tracks: [
    { id: 'ym:10', artist: 'A', title: 'One' },
    { id: 'ym:11', artist: 'B', title: 'Two' },
    { id: 'ym:10', artist: 'A', title: 'One' },
  ] }, db)
  assert.deepEqual(saved.tracks.map(row => row.id), ['ym:10', 'ym:11'])
  assert.equal(matchCatalogTracks(saved.tracks, db).size, 2)
})

test('онлайн-ссылки из поиска переживают снимок и восстановление плейлиста', t => {
  const db = openCatalog(':memory:')
  t.after(() => db.close())
  const pl = { id: 'p', name: 'Онлайн', tracks: [
    { id: 'sc:42', artist: 'nashi', title: 'SARRA', scUrl: 'https://soundcloud.com/nashi/sarra' },
    { id: 'yt:oZrpyzO8zuI', artist: 'nashi', title: 'COSMO' },
    { id: 'itunes:1721397704', artist: 'Maskid', title: 'Sur la vitre', source: 'itunes' },
  ], order: ['cat:sc:42', 'cat:yt:oZrpyzO8zuI', 'cat:itunes:1721397704'] }
  const saved = JSON.parse(JSON.stringify(snapshotPlaylist(pl, db)))
  assert.deepEqual(saved.tracks.map(row => row.id), ['sc:42', 'yt:oZrpyzO8zuI', 'itunes:1721397704'])
  const matches = matchCatalogTracks(saved.tracks, db)
  assert.equal(matches.size, 3)
  assert.deepEqual(resolveOrder(saved.order, matches), ['cat:sc:42', 'cat:yt:oZrpyzO8zuI', 'cat:itunes:1721397704'])
})

test('локальная ссылка из каталожного плейлиста переживает снимок и восстановление', t => {
  const db = openCatalog(':memory:')
  t.after(() => db.close())
  const pl = { id: 'p', name: 'муз', tracks: [
    { id: 'local:IW8ryIZZyXtjnIMJy2KkJK', artist: 'UdieNnx', title: 'STRUCT', source: 'local' },
  ], order: ['cat:local:IW8ryIZZyXtjnIMJy2KkJK'] }
  const saved = JSON.parse(JSON.stringify(snapshotPlaylist(pl, db)))
  assert.deepEqual(saved.tracks.map(row => row.id), ['local:IW8ryIZZyXtjnIMJy2KkJK'])
  const matches = matchCatalogTracks(saved.tracks, db)
  assert.deepEqual(resolveOrder(saved.order, matches), ['cat:local:IW8ryIZZyXtjnIMJy2KkJK'])
})

test('catalog references survive renumbering but not a different recording with the same name', t => {
  const source = openCatalog(':memory:')
  const target = openCatalog(':memory:')
  t.after(() => { source.close(); target.close() })
  const insert = (db, deezer_id, title) => upsertTrack(db, {
    artist: 'Artist', title, deezer_id, preview_url: `https://example.invalid/${deezer_id}.mp3`,
  }).id
  const first = insert(source, 101, 'Same')
  const second = insert(source, 103, 'Other')
  insert(target, '102', 'Same')
  insert(target, '104', 'Extra')
  const moved = insert(target, '103', 'Other')
  const playlist = { id: 'p', name: 'Mix', tracks: [
    { id: first, artist: 'Artist', title: 'Same' },
    { id: second, artist: 'Artist', title: 'Other' },
  ], order: [`cat:${second}`, `cat:${first}`] }
  const saved = JSON.parse(JSON.stringify(snapshotPlaylist(playlist, source)))
  assert.deepEqual(saved.tracks.map(row => row.deezerId), ['101', '103'])
  const matches = matchCatalogTracks(saved.tracks, target)
  assert.deepEqual([...matches], [[`cat:${second}`, `cat:${moved}`]])
  assert.throws(() => resolveOrder(saved.order, matches), /сопоставить/)
  assert.equal(matchCatalogTracks(snapshotPlaylist(playlist).tracks, target).size, 0)
  playlist.tracks[1].title = 'Stale'
  assert.equal(snapshotPlaylist(playlist, source).tracks[1].deezerId, undefined)
})

test('mixed order survives different destination IDs and identical song names', t => {
  const dir = mkdtempSync(join(tmpdir(), 'mango-profile-order-'))
  const file = join(dir, 'catalog-playlists.json')
  t.after(() => { unlinkSync(file); rmdirSync(dir) })
  for (const id of ['77', '78']) addTrack('nd-5', { id, artist: 'Artist', title: 'Same' }, file)
  setOrder('nd-5', ['cat:78', 's:9', 'cat:77'], file, 'Вечер')
  const pl = getPlaylist('nd-5', file)
  pl.tracks[0].cover = 'file:///cache/art.jpg'
  const snapshot = JSON.parse(JSON.stringify(snapshotPlaylist(pl)))
  assert.equal(snapshot.name, 'Вечер')
  assert.deepEqual(snapshot.tracks.map(row => row.id).sort(), ['77', '78'])
  assert.ok(snapshot.tracks.every(row => !('cover' in row)))
  const matches = new Map([['cat:77', 'cat:2'], ['cat:78', 'cat:1'], ['s:9', 's:44']])
  assert.deepEqual(resolveOrder(snapshot.order, matches), ['cat:1', 's:44', 'cat:2'])
  matches.delete('s:9')
  assert.throws(() => resolveOrder(snapshot.order, matches), /сопоставить/)
  matches.set('s:9', 's:44')
  matches.set('cat:78', 'cat:2')
  assert.throws(() => resolveOrder(snapshot.order, matches), /сопоставить/)
})

test('missing order differs from explicit empty order; invalid references fail closed', () => {
  const pl = { id: 'nd-1', name: 'Test', tracks: [] }
  assert.equal('order' in snapshotPlaylist(pl), false)
  assert.deepEqual(snapshotPlaylist({ ...pl, order: [] }).order, [])
  for (const order of [['s:1', 's:1'], ['cat:8'], ['s:../bad'], 'invalid']) {
    assert.throws(() => snapshotPlaylist({ ...pl, order }))
  }
  assert.throws(() => resolveOrder(['s:5'], new Map([['s:5', 'cat:5']])))
})
