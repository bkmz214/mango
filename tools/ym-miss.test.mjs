import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { stripEditionSuffix } from './yt-query.mjs'

const read = name => readFileSync(new URL(name, import.meta.url), 'utf8')
const hub = read('./hub-server.mjs')
const search = read('./hub.mjs')
function section(source, begin, end, after = 0) {
  const start = source.indexOf(begin, after)
  const stop = source.indexOf(end, start + begin.length)
  assert.ok(start >= 0 && stop > start, `Missing test seam: ${begin}`)
  return source.slice(start, stop)
}
const searchCode = section(search, 'export async function ymSearch(', '\n}').replace('export ', '') + '\n}'
const catalog = section(hub, '          const exact = await Promise.race', '          if (exact?.url)', hub.indexOf("url.pathname === '/stream-url'"))
const lookup = section(hub, '    const lookup = async () => {', '    let timer', hub.indexOf('У старых карточек истории'))

async function attempt({ artist = 'Fixture', title = 'Song', respond, legacy = false }) {
  const calls = []
  const context = {
    artist, title, row: null, expired: false, res: {}, setTimeout, clearTimeout, stripEditionSuffix,
    ymAudioMatch: () => null, YM_API: 'https://fixture.invalid', ymToken: () => 'synthetic-test-token', ymAuthCheck() {},
    fetch: async url => {
      calls.push(new URL(url).searchParams.get('text'))
      return respond(calls.length)
    }, AbortSignal,
  }
  const result = await runInNewContext(`(async () => { ${searchCode}; let timer; ${catalog}; return exact })()`, context)
  const params = new URLSearchParams()
  if (!legacy && result?.ymMiss) params.set('ymMiss', result.ymMiss)
  await runInNewContext(`(async () => { ${searchCode}; ${lookup}; await lookup() })()`, { ...context, url: new URL('http://localhost/?' + params) })
  return { calls, miss: result?.ymMiss }
}
const empty = () => Response.json({ result: { tracks: { results: [] } } })

test('confirmed miss skips the identical request (simulated 120 ms per lookup)', async t => {
  const respond = async () => { await delay(120); return empty() }
  const sample = async legacy => {
    const start = performance.now()
    const result = await attempt({ respond, legacy })
    return { ...result, ms: Math.round(performance.now() - start) }
  }
  const baseline = await sample(true)
  const actual = await sample(false)
  assert.equal(actual.miss, 'Fixture Song')
  assert.deepEqual(baseline.calls, ['Fixture Song', 'Fixture Song'])
  assert.deepEqual(actual.calls, ['Fixture Song'])
  t.diagnostic(`same simulated upstream: ${baseline.ms} ms (2 queries) -> ${actual.ms} ms (1 query)`)
})

test('HTTP failure, timeout and malformed success are not confirmed misses', async () => {
  for (const failed of [() => new Response(null, { status: 503 }), () => { throw new DOMException('timed out', 'TimeoutError') }, () => Response.json({ error: 'invalid' })]) {
    const actual = await attempt({ respond: n => n === 1 ? failed() : empty() })
    assert.equal(actual.miss, undefined)
    assert.deepEqual(actual.calls, ['Fixture Song', 'Fixture Song'])
  }
})

test('alternative queries for collaborations and editions are retained', async () => {
  assert.deepEqual((await attempt({ artist: 'Fixture & Guest', respond: empty })).calls,
    ['Fixture & Guest Song', 'Fixture Guest Song', 'Fixture Song'])
  assert.deepEqual((await attempt({ title: 'Song (Extended Mix)', respond: empty })).calls,
    ['Fixture Song (Extended Mix)', 'Fixture Song'])
})

test('Yandex exact fallback runs before the early 424 and is not gated by ytBusy', () => {
  const start = hub.indexOf('// Точный трек из Яндекса пробуем ДО проверки недоступности')
  const early424 = hub.indexOf("return json(res, 424, { error: 'Трек временно недоступен' })", start)
  assert.ok(start > 0 && early424 > start)
  const block = hub.slice(start, early424)
  assert.ok(block.includes('const target = await Promise.race'))
  assert.ok(!block.includes('!ytBusy'))
})
