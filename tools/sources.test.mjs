// Тесты пробы источников: «живой» = ответил HTTP, а не «отдал музыку».
// Главное, что защищаем: 401/403 не считаются смертью, а порядок обхода
// ставит живые источники вперёд и не пускает туда источники с токеном.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  SOURCES, SOURCE_BY_ID, autoSources, probeSource, probeAll, pickOrder,
  createProbeCache, sampleSpeed, SLOW_MS, SLOW_KBPS,
} from './sources.mjs'

test('реестр: у каждого источника есть id, имя и URL пробы', () => {
  for (const s of SOURCES) {
    assert.ok(s.id && typeof s.id === 'string', 'id у ' + JSON.stringify(s))
    assert.ok(s.name, 'name у ' + s.id)
    assert.match(s.probeUrl, /^https:\/\//, 'probeUrl у ' + s.id)
  }
  assert.equal(new Set(SOURCES.map((s) => s.id)).size, SOURCES.length, 'id не должны повторяться')
})

test('реестр: ВК и Яндекс помечены как требующие токен', () => {
  assert.equal(SOURCE_BY_ID.get('vk').needsToken, true)
  assert.equal(SOURCE_BY_ID.get('yandex').needsToken, true)
  assert.equal(SOURCE_BY_ID.get('soundcloud').needsToken, false)
})

test('autoSources: источники с токеном не попадают в автопорядок', () => {
  const ids = autoSources().map((s) => s.id)
  assert.ok(!ids.includes('vk'))
  assert.ok(!ids.includes('yandex'))
  assert.ok(ids.includes('youtube'))
  assert.ok(ids.includes('soundcloud'))
})

test('probeSource: 401 — это живой источник, а не мёртвый', async () => {
  const src = SOURCE_BY_ID.get('soundcloud')
  const r = await probeSource(src, { fetchImpl: async () => ({ status: 401 }) })
  assert.equal(r.ok, true, 'сервер ответил — значит жив')
  assert.equal(r.status, 401)
  assert.equal(r.error, null)
})

test('probeSource: 403 — тоже живой', async () => {
  const src = SOURCE_BY_ID.get('audius')
  const r = await probeSource(src, { fetchImpl: async () => ({ status: 403 }) })
  assert.equal(r.ok, true)
})

test('probeSource: сетевой обрыв — мёртвый, с кодом ошибки', async () => {
  const src = SOURCE_BY_ID.get('youtube')
  const boom = () => { const e = new Error('fail'); e.name = 'TimeoutError'; throw e }
  const r = await probeSource(src, { fetchImpl: boom })
  assert.equal(r.ok, false)
  assert.equal(r.status, 0)
  assert.equal(r.error, 'TimeoutError')
})

test('probeSource: медленный ответ помечается slow', async () => {
  const src = SOURCE_BY_ID.get('archive')
  let t = 0
  const now = () => { t += SLOW_MS + 500; return t }
  const r = await probeSource(src, { fetchImpl: async () => ({ status: 200 }), now })
  assert.equal(r.ok, true)
  assert.equal(r.slow, true, 'задержка больше порога должна давать slow')
})

test('probeSource: быстрый ответ не помечается slow', async () => {
  const src = SOURCE_BY_ID.get('bandcamp')
  let t = 0
  const now = () => { t += 100; return t }
  const r = await probeSource(src, { fetchImpl: async () => ({ status: 200 }), now })
  assert.equal(r.slow, false)
})

test('probeAll: проверяет все автоисточники и не падает, если часть умерла', async () => {
  const rows = await probeAll({
    fetchImpl: async (url) => {
      if (url.includes('youtube')) { const e = new Error('x'); e.name = 'TimeoutError'; throw e }
      return { status: 200 }
    },
  })
  assert.equal(rows.length, autoSources().length)
  const yt = rows.find((r) => r.id === 'youtube')
  assert.equal(yt.ok, false)
  assert.equal(rows.find((r) => r.id === 'soundcloud').ok, true)
})

test('pickOrder: живые идут вперёд, порядок реестра внутри группы сохраняется', () => {
  const probes = [
    { id: 'youtube', ok: false },
    { id: 'soundcloud', ok: true },
    { id: 'audius', ok: true },
    { id: 'jamendo', ok: false },
    { id: 'archive', ok: true },
    { id: 'bandcamp', ok: true },
  ]
  const order = pickOrder(probes)
  assert.equal(order[0], 'soundcloud', 'первым должен идти живой приоритетный')
  assert.ok(order.indexOf('youtube') > order.indexOf('archive'), 'мёртвый YouTube уходит назад')
  assert.equal(order.length, autoSources().length)
})

test('pickOrder: всё живо — порядок ровно как в реестре', () => {
  const probes = autoSources().map((s) => ({ id: s.id, ok: true }))
  const order = pickOrder(probes)
  assert.deepEqual(order, autoSources().map((s) => s.id))
})

test('pickOrder: всё мертво — порядок не ломается и ничего не теряется', () => {
  const probes = autoSources().map((s) => ({ id: s.id, ok: false }))
  const order = pickOrder(probes)
  assert.equal(order.length, autoSources().length)
  assert.deepEqual(order, autoSources().map((s) => s.id))
})

test('pickOrder: пустая проба — не падает', () => {
  const order = pickOrder([])
  assert.equal(order.length, autoSources().length)
})

test('createProbeCache: второй вызов берёт кэш, force переспрашивает', async () => {
  let calls = 0
  let t = 0
  const cache = createProbeCache({
    ttlMs: 1000,
    now: () => t,
    probe: async () => { calls += 1; return [{ id: 'youtube', ok: true }] },
  })
  await cache.get()
  await cache.get()
  assert.equal(calls, 1, 'в пределах TTL проба не повторяется')
  t = 5000
  await cache.get()
  assert.equal(calls, 2, 'после TTL проба повторяется')
  await cache.get({ force: true })
  assert.equal(calls, 3, 'force переспрашивает')
})

test('createProbeCache: параллельные вызовы не дублируют пробу', async () => {
  let calls = 0
  const cache = createProbeCache({
    probe: async () => { calls += 1; await new Promise((r) => setTimeout(r, 10)); return [{ id: 'youtube', ok: true }] },
  })
  await Promise.all([cache.get(), cache.get(), cache.get()])
  assert.equal(calls, 1, 'три одновременных запроса — одна проба')
})

test('createProbeCache: в снимке есть и пробы, и порядок', async () => {
  const cache = createProbeCache({
    probe: async () => [
      { id: 'youtube', ok: false },
      { id: 'soundcloud', ok: true },
    ],
  })
  const snap = await cache.get()
  assert.ok(Array.isArray(snap.probes))
  assert.equal(snap.order[0], 'soundcloud')
  assert.ok(snap.at >= 0)
})

test('sampleSpeed: считает КБ/с и помечает медленное', async () => {
  let t = 0
  const now = () => { t += 1000; return t }
  // 50 КБ за 1 с = 50 КБ/с — заведомо ниже порога SLOW_KBPS.
  const body = new ReadableStream({
    start(c) { c.enqueue(new Uint8Array(50 * 1024)); c.close() },
  })
  const r = await sampleSpeed('https://x/y', { now, fetchImpl: async () => ({ body }) })
  assert.equal(r.ok, true)
  assert.equal(r.kbps, 50)
  assert.equal(r.slow, true, '50 КБ/с ниже порога — медленно')
})

test('sampleSpeed: быстрая отдача не помечается медленной', async () => {
  let t = 0
  const now = () => { t += 200; return t }
  // 200 КБ за 0.2 с = 1000 КБ/с — заведомо выше порога.
  const body = new ReadableStream({
    start(c) { c.enqueue(new Uint8Array(200 * 1024)); c.close() },
  })
  const r = await sampleSpeed('https://x/y', { now, fetchImpl: async () => ({ body }) })
  assert.equal(r.ok, true)
  assert.equal(r.kbps, 1000)
  assert.equal(r.slow, false)
  assert.equal(SLOW_KBPS, 100)
})

test('sampleSpeed: без URL не ходит в сеть', async () => {
  let called = false
  const r = await sampleSpeed('', { fetchImpl: async () => { called = true; return { body: null } } })
  assert.equal(r.ok, false)
  assert.equal(r.error, 'no-url')
  assert.equal(called, false)
})

test('sampleSpeed: ошибка сети — не бросает, а возвращает данные', async () => {
  const boom = () => { const e = new Error('x'); e.name = 'TimeoutError'; throw e }
  const r = await sampleSpeed('https://x/y', { fetchImpl: boom })
  assert.equal(r.ok, false)
  assert.equal(r.error, 'TimeoutError')
})
