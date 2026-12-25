import assert from 'node:assert/strict'
import test from 'node:test'
import { snapshotPlaylist, matchCatalogTracks, resolveOrder } from './profile-playlist.mjs'

test('Yandex references survive a mixed playlist snapshot and restore', () => {
  const ids = ['ym:21:34', 'ym:55:', 'ym:89']
  const order = ['cat:ym:55:', 's:old', 'cat:ym:89', 'cat:ym:21:34']
  const list = snapshotPlaylist({ id: 'ok', name: 'test', tracks: ids.map(id => ({id, title: 'test'})), order })
  const matches = matchCatalogTracks(list.tracks, {prepare: () => ({all: () => assert.fail('local lookup')})})
  matches.set('s:old', 's:new')
  assert.deepEqual(resolveOrder(list.order, matches), [order[0], 's:new', order[2], order[3]])
  assert.throws(() => snapshotPlaylist({ ...list, order: ['s:ym:89'] }))
  assert.throws(() => matchCatalogTracks([{ id: 'ym:89', deezerId: '89' }], { prepare: () => ({}) }))
  for (const id of ['ym:', 'ym:x:1', 'ym:1:2:3', 'ym:1:../2', 'xyz:1:2']) {
    assert.throws(() => snapshotPlaylist({id: 'ok', name: 'test', tracks: [{id, title: 'test'}]}))
  }
  assert.throws(() => snapshotPlaylist({id: ids[0], name: 'test'}))
})
