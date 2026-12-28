import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const hub = readFileSync(new URL('./hub-server.mjs', import.meta.url), 'utf8')
const diagnostics = { playback: { getStore: () => undefined }, deliveryEvent() {} }
const extract = hub.slice(hub.indexOf('function ytExtractUrl('), hub.indexOf('\n}', hub.indexOf('function ytExtractUrl(')) + 2)

test('просроченные ID пропускаются при выдаче слота без Python и резервного CLI', async () => {
  const jobs = [], calls = []
  const get = runInNewContext(extract + '\nytExtractUrl', {
    ...diagnostics,
    AbortController,
    ytLimiter: { run: fn => new Promise((resolve, reject) => jobs.push(() => fn().then(resolve, reject))) },
    extractor: () => ({ extract: async ({ id }) => { calls.push(id); return { id, ok: true, url: 'local' } } }),
    YT_PLAYER_CLIENT: '',
  })
  const states = [{}, {}, {}]
  const results = Promise.allSettled(states.map((q, i) => get(String(i), '', 1, String(i), q)))
  states[0].expired = states[1].expired = true
  for (const start of jobs.splice(0)) await start()
  assert.equal(jobs.length, 0)
  const [a, b, fresh] = await results
  assert.equal(a.reason.code, 'YT_QUEUE_EXPIRED')
  assert.equal(b.reason.code, 'YT_QUEUE_EXPIRED')
  assert.equal(fresh.value.client, 'daemon')
  assert.equal(states[2].started, true)
  assert.deepEqual(calls, ['2'])
})

test('отмена извлечения после 504 не запускает запасной CLI', async () => {
  const queue = { controller: new AbortController() }
  const get = runInNewContext(extract + '\nytExtractUrl', {
    ...diagnostics,
    ytLimiter: { run: fn => fn() },
    extractor: () => ({ extract: async (_, signal) => {
      assert.equal(signal, queue.controller.signal)
      queue.expired = true
      queue.controller.abort()
      return { ok: false, cancelled: true }
    } }),
  })
  await assert.rejects(get('id', '', 1, 'id', queue), { code: 'YT_QUEUE_EXPIRED' })
})
