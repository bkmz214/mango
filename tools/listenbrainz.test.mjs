import { test } from 'node:test'
import assert from 'node:assert/strict'
import { enrichGraphFromListenBrainz, lookupArtistMbid } from './listenbrainz.mjs'

const RADIOHEAD = 'a74b1b7f-71a5-4011-9441-d0b5e4122711'
const BURIAL = '502b1c34-5e9f-4ba6-a00e-55b4a4c5bb34'

test('lookupArtistMbid: кэширует и наход и промах, чужое имя отклоняет', async () => {
  const calls = []
  const fetchJson = async (url) => {
    calls.push(url)
    if (url.includes(encodeURIComponent('Radiohead'))) return { artists: [{ id: RADIOHEAD, name: 'Radiohead' }] }
    return { artists: [{ id: 'x', name: 'Completely Different Band' }] }
  }
  const cache = {}
  assert.equal(await lookupArtistMbid('Radiohead', { fetchJson, cache }), RADIOHEAD)
  assert.equal(await lookupArtistMbid('radiohead', { fetchJson, cache }), RADIOHEAD, 'второй раз берётся из кэша')
  assert.equal(await lookupArtistMbid('Some Cover Tribute', { fetchJson, cache }), null)
  assert.equal(calls.length, 2, 'повторный резолв не сделал HTTP')
})

test('enrichGraphFromListenBrainz: source, limit, паузы >=1200 мс, повтор без сети', async () => {
  const calls = []
  const pauses = []
  const fetchJson = async (url) => {
    calls.push(url)
    if (url.includes('musicbrainz.eu')) {
      if (url.includes('Radiohead')) return { artists: [{ id: RADIOHEAD, name: 'Radiohead' }] }
      if (url.includes('Burial')) return { artists: [{ id: BURIAL, name: 'Burial' }] }
      return { artists: [] }
    }
    if (url.includes('similar-artists')) {
      assert.ok(!url.includes('offset=') && !url.includes('count='), 'offset/count в GET вызывают 400 у ListenBrainz')
      return [
        { name: 'Burial', score: 0.95 },
        { name: 'Four Tet', score: 0.8 },
        { name: 'Burial', score: 0.4, dup: true },
        { name: '', score: 0.2 },
      ]
    }
    return []
  }
  const sleepFn = async (ms) => { pauses.push(ms) }
  const graph = { sources: ['deezer'], nodes: {} }
  const cache = {}

  const r1 = await enrichGraphFromListenBrainz(graph, ['Radiohead', 'Burial', 'Third Artist'], { cache, fetchJson, sleepFn, limit: 2, pauseMs: 1200 })
  assert.equal(r1.processed, 2, 'обработано ровно limit артистов')
  assert.ok(r1.added >= 3)
  const rel = graph.nodes.radiohead.related
  assert.equal(rel.burial.source, 'listenbrainz')
  assert.equal(rel['four tet'].source, 'listenbrainz')
  assert.ok(graph.sources.includes('listenbrainz'))
  assert.ok(pauses.length > 0 && pauses.every((p) => p >= 1200), 'пауза между любыми HTTP не меньше 1.2 с')
  const callsAfterFirst = calls.length

  // Повторный запуск с тем же кэшем не перерабатывает уже обработанных артистов.
  const r2 = await enrichGraphFromListenBrainz(graph, ['Radiohead', 'Burial'], { cache, fetchJson, sleepFn, limit: 2, pauseMs: 1200 })
  assert.equal(r2.processed, 0)
  assert.equal(r2.calls, 0)
  assert.equal(calls.length, callsAfterFirst)

  // shouldPause прерывает до сетевых вызовов (музыка играет).
  const r3 = await enrichGraphFromListenBrainz(graph, ['Third Artist'], { cache: {}, fetchJson, sleepFn, shouldPause: () => true })
  assert.equal(r3.added, 0)
})
