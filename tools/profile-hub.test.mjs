import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createListenStore } from './listen-store.mjs'
import { snapshotHub } from './profile-hub.mjs'

test('Hub reads real profile formats in one synchronous snapshot and refuses broken files', t => {
  const dir = mkdtempSync(fileURLToPath(new URL('./hub-profile-test-', import.meta.url)))
  t.after(() => rmSync(dir, { recursive: true }))
  const playlists = join(dir, 'catalog-playlists.json')
  const take = () => snapshotHub(dir, null, playlists)
  assert.deepEqual(take(), { events: [], history: [], searches: [], dislikes: [], playlists: [] })
  const track = { artist: 'Весна', title: 'Ночь', ytId: 'abcdefghij1' }
  const event = { ...track, type: 'start', ts: 101, preview: true }
  createListenStore(join(dir, 'listen.json')).write({ events: [event] })
  const put = (name, value) => writeFileSync(join(dir, name + '.json'), JSON.stringify(value))
  put('history', [{ ...track, at: 100, cover: 'file:///private', extra: 'private' }])
  put('searches', ['Солнце'])
  const dislikes = [{ scope: 'lang', lang: 'en', at: 1 }, { scope: 'artist', artist: 'A', at: 2 }, { artist: 'B', title: 'T', at: 3 }]
  put('dislikes', dislikes)
  const pl = { id: 'p1', name: 'Луна', tracks: [], order: ['s:1'] }
  put('catalog-playlists', { playlists: [{ ...pl, cache: 'private' }] })
  assert.deepEqual(take(), { events: [event], history: [{ ...track, at: 100 }], searches: ['Солнце'], dislikes, playlists: [pl] })
  put('history', [{ ...track, scUrl: 'file:///private' }])
  assert.throws(take)
  put('history', [])
  put('searches', [{}])
  assert.throws(take)
  put('searches', [])
  writeFileSync(playlists, '{')
  assert.throws(take)
  assert.equal(readFileSync(playlists, 'utf8'), '{')
})
