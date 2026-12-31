import test from 'node:test'
import assert from 'node:assert/strict'
import { startAndWaitScan } from './library-scan.mjs'

test('startAndWaitScan: ждёт окончания скана и возвращает число треков', async () => {
  const urls = []
  let polls = 0
  const fetchImpl = async (url) => {
    urls.push(String(url))
    if (String(url).includes('/rest/startScan')) return { ok: true, status: 200, json: async () => ({}) }
    polls += 1
    return {
      ok: true, status: 200,
      json: async () => ({
        'subsonic-response': {
          scanStatus: polls < 2 ? { scanning: true, count: 0 } : { scanning: false, count: 2 },
        },
      }),
    }
  }
  const r = await startAndWaitScan({ base: 'http://127.0.0.1:4534/', query: 'u=a&p=b', intervalMs: 1, timeoutMs: 500, fetchImpl })
  assert.deepEqual(r, { ok: true, count: 2 })
  assert.ok(urls.every((u) => u.startsWith('http://127.0.0.1:4534/rest/')), 'адрес берётся из base, без двойного слэша')
  assert.equal(urls.filter((u) => u.includes('startScan')).length, 1)
  assert.equal(urls.filter((u) => u.includes('getScanStatus')).length, 2)
})

test('startAndWaitScan: ошибка startScan не выдаётся за успех', async () => {
  const r = await startAndWaitScan({
    base: 'http://127.0.0.1:4534', query: 'u=a',
    fetchImpl: async () => ({ ok: false, status: 500 }),
  })
  assert.equal(r.ok, false)
  assert.match(r.reason, /startScan HTTP 500/)
})

test('startAndWaitScan: base с /rest из config.json не даёт /rest/rest/startScan', async () => {
  const urls = []
  const fetchImpl = async (url) => {
    urls.push(String(url))
    return {
      ok: true, status: 200,
      json: async () => ({ 'subsonic-response': { scanStatus: { scanning: false, count: 1 } } }),
    }
  }
  for (const base of ['http://127.0.0.1:4533/rest', 'http://127.0.0.1:4533/rest/']) {
    urls.length = 0
    const r = await startAndWaitScan({ base, query: 'u=a&p=b', intervalMs: 1, timeoutMs: 500, fetchImpl })
    assert.equal(r.ok, true)
    assert.ok(urls.length >= 1)
    assert.ok(urls.every((u) => u.startsWith('http://127.0.0.1:4533/rest/')), 'base уже с /rest — второй раз не добавляем')
    assert.ok(urls.every((u) => !u.includes('/rest/rest/')), 'двойного /rest быть не должно')
    assert.equal(urls[0].split('?')[0], 'http://127.0.0.1:4533/rest/startScan')
  }
})

test('startAndWaitScan: незавершившийся скан возвращает ok:false по таймауту', async () => {
  const r = await startAndWaitScan({
    base: 'http://127.0.0.1:4534', query: 'u=a', intervalMs: 2, timeoutMs: 20,
    fetchImpl: async (url) => ({
      ok: true, status: 200,
      json: async () => String(url).includes('startScan')
        ? {}
        : { 'subsonic-response': { scanStatus: { scanning: true, count: 0 } } },
    }),
  })
  assert.equal(r.ok, false)
  assert.match(r.reason, /не завершился/)
})
