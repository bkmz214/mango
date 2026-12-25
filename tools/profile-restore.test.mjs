import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openCatalog, upsertTrack } from './catalog.mjs'
import { prepareHubRestore } from './profile-hub.mjs'

function fixture(t) {
  const db = openCatalog(':memory:')
  t.after(() => db.close())
  const track = { artist: 'Группа', title: 'Версия' }
  const { id } = upsertTrack(db, { ...track, deezer_id: '102', preview_url: 'https://example.invalid/a.mp3' })
  const hub = {
    history: [{ title: 'Локальная', songId: 'old', cover: 'private' }],
    dislikes: [{ scope: 'artist', artist: 'A' }], searches: ['Зима'],
    events: [{ type: 'start', ts: 123, ...track, preview: true }],
    localSongs: [{ id: 'old', title: 'Локальная' }], localLikes: ['old'],
    playlists: [{ id: 'before', name: 'Микс', localIds: ['old', 'old'], order: ['s:old', 'cat:99'],
      tracks: [{ ...track, id: '99', deezerId: '102', path: 'private' }] }],
  }
  const songs = new Map([['old', 'new']])
  const lists = new Map([['before', 'after']])
  return { hub, songs, lists, id: String(id), prepare: () => prepareHubRestore(hub, db, songs, lists) }
}

test('stages Hub and Navidrome records with destination identities, without writing or mutating input', t => {
  const { hub, prepare, id } = fixture(t)
  const before = structuredClone(hub)
  const result = prepare()
  assert.deepEqual(hub, before)
  assert.deepEqual(result.localLikes, ['new'])
  assert.deepEqual(result.localPlaylists, [{ id: 'after', name: 'Микс', localIds: ['new', 'new'] }])
  assert.deepEqual(result.history, [{ title: 'Локальная', artist: '', songId: 'new' }])
  assert.deepEqual(result.playlists[0].order, ['s:new', `cat:${id}`])
  assert.equal(result.playlists[0].tracks[0].id, id)
  assert.equal(result.playlists[0].id, 'after')
  assert.deepEqual(result.events, hub.events)
  assert.doesNotMatch(JSON.stringify(result), /private|before|old|cat:99/)
})

test('offline update restores mixed order only for verified same-device references', t => {
  const { hub, songs, lists, prepare, id } = fixture(t)
  hub.libraryUnavailable = true
  assert.throws(prepare)
  delete hub.localLikes
  delete hub.localSongs
  delete hub.playlists[0].localIds
  assert.throws(prepare)
  songs.set('old', 'old')
  lists.set('before', 'before')
  const result = prepare()
  assert.deepEqual(result.playlists[0].order, ['s:old', `cat:${id}`])
  assert.deepEqual(result.history, [{ title: 'Локальная', artist: '', songId: 'old' }])
  songs.clear()
  assert.throws(prepare)
})

test('rejects unverified songs, stale versions, dangling references and incomplete sections', t => {
  const { hub, songs, lists, prepare } = fixture(t)
  songs.clear()
  assert.throws(prepare)
  songs.set('old', 'new')
  lists.clear()
  assert.throws(prepare)
  lists.set('before', 'after')
  hub.playlists[0].tracks[0].deezerId = '103'
  assert.throws(prepare)
  hub.playlists[0].tracks[0].deezerId = '102'
  hub.localLikes = ['absent']
  assert.throws(prepare)
  hub.localLikes = ['old']
  delete hub.dislikes
  assert.throws(prepare)
})
