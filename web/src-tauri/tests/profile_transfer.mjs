import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { openCatalog, upsertTrack, setVector } from '../../../tools/catalog.mjs'
import { buildProfile } from '../../../tools/wave-catalog.mjs'
import { snapshotTasteEvents } from '../../../tools/profile-taste.mjs'
import { snapshotPlaylist, matchCatalogTracks, resolveOrder } from '../../../tools/profile-playlist.mjs'

const server = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true }, appType: 'custom' })
const catalog = openCatalog(':memory:')
try {
  const { snapshotWebProfile, replaceWebProfile } = await server.ssrLoadModule('/src/mango/webProfile.ts')
  const store = data => ({ getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: k => data.delete(k) })
  const song = { artist: 'Тест', title: 'Весна', ytId: 'abcdefghij1' }
  const like = { ...song, id: 'online:["тест","весна"]' }
  const add = (title, deezer_id) => upsertTrack(catalog, { artist: 'Тест', title, deezer_id,
    preview_url: `https://example.invalid/${deezer_id}.mp3` }).id
  const now = 1800000000000
  const events = ['like', 'finish', 'skip', 'dislike'].map((type, i) => ({
    type, ts: now - i * 1000, artist: 'Тест', title: i % 2 ? 'Лето' : 'Весна', ratio: i === 2 ? 0.05 : 1,
  }))
  function taste(a, b, rows) {
    setVector(catalog, a, [1, 0], 'test')
    setVector(catalog, b, [0, 1], 'test')
    const result = buildProfile(catalog, rows, { now })
    assert.ok(result.evidence > 0)
    return { ...result, vec: Array.from(result.vec) }
  }
  if (process.argv[2] === 'source') {
    const web = snapshotWebProfile(store(new Map([
      ['mango.hist', JSON.stringify([{ ...song, cover: 'file:///cache/test' }])],
      ['mango.onlineLikes.v1', JSON.stringify([like])], ['mango.pinnedPl', '["pl1"]'],
      ['mango.theme', 'black'], ['mango.waveSeed', 'private'],
    ])))
    const a = add('Весна', 101), b = add('Лето', 102)
    const hub = { playlists: [snapshotPlaylist({ id: 'pl1', name: 'Сезоны',
      tracks: [{ ...song, id: a }, { artist: 'Тест', title: 'Лето', id: b }],
      order: [`cat:${b}`, `cat:${a}`] }, catalog)] }
    hub.events = snapshotTasteEvents(events.map(row => ({ ...row, path: 'file:///private', cache: 'private' })))
    const encoded = JSON.stringify({ web, hub, expectedTaste: taste(a, b, events) })
    assert.doesNotMatch(encoded, /private|file:\/\/|example\.invalid/)
    process.stdout.write(encoded)
  } else {
    assert.equal(process.argv[2], 'restore')
    const { web, hub } = JSON.parse(process.argv[3])
    const target = store(new Map())
    assert.throws(() => replaceWebProfile(target, web), /плейлист/)
    assert.equal(target.getItem('mango.hist'), null)
    const b = add('Лето', '102'), a = add('Весна', '101')
    const restoredEvents = snapshotTasteEvents(hub.events)
    assert.deepEqual(restoredEvents, events)
    assert.deepEqual(taste(a, b, restoredEvents), JSON.parse(process.argv[4]))
    assert.throws(() => snapshotTasteEvents([{ ...events[0], ratio: 5 }]))
    assert.throws(() => snapshotTasteEvents([{ ...events[0], type: 'unknown' }]))
    const [pl] = hub.playlists
    assert.equal(pl.name, 'Сезоны')
    assert.deepEqual(resolveOrder(pl.order, matchCatalogTracks(pl.tracks, catalog)), [`cat:${b}`, `cat:${a}`])
    const destination = new Map([['pl1', 'Другая подборка'], ['pl9', pl.name]])
    replaceWebProfile(target, web, new Map([[pl.id, 'pl9']]))
    assert.deepEqual(snapshotWebProfile(target), { history: [song], onlineLikes: [like],
      settings: { 'mango.theme': 'black', 'mango.pinnedPl': '["pl9"]' } })
    assert.deepEqual(JSON.parse(target.getItem('mango.pinnedPl')).map(id => destination.get(id)), ['Сезоны'])
  }
} finally {
  catalog.close()
  await server.close()
}
