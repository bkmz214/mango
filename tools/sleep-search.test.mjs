import test from 'node:test'
import assert from 'node:assert/strict'
import { sleepSearch } from './sleep-search.mjs'

test('sleep: fixed queries, duplicate and conflicting releases, cache', async () => {
  const t = { title: 'Ambient Drift', artist: 'A', album: 'Relax', genre: 'Ambient', source: 'itunes', id: 'itunes:1', duration: 160, explicit: 0, preview: 'https://audio-ssl.itunes.apple.com/a' }
  const calls = []
  const get = sleepSearch(async q => {
    calls.push(q)
    return [t, {...t, id:'itunes:2', artist:'B'}, {...t, id:'itunes:3', artist:'B', genre:'Rock'}, {...t, id:'itunes:4', artist:'C', album:'Sleep Metal'}]
  })
  const [a,b] = await Promise.all([get(),get()])
  assert.deepEqual(a,[t]); assert.deepEqual(b,await get())
  assert.deepEqual(calls,['Ambient','Sleep Music','Soft Piano','Meditation'])
})

test('sleep: failed and stalled searches leave only local results', async () => {
  const get = sleepSearch(async q => { if (q === 'Ambient') throw Error('offline'); return new Promise(() => {}) }, 10)
  assert.deepEqual(await get(), [])
})
