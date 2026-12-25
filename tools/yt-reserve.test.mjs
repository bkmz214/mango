import test from 'node:test'
import assert from 'node:assert/strict'
import { verifiedReserve, searchOnce, reserveHealth } from './yt-query.mjs'
import { unavailableTracks } from './yt-query.mjs'

test('нет версии: повтор по сроку, ручной обход и отсутствие блокировки при сетевом сбое', () => {
  let now = 0
  const cache = unavailableTracks(() => now)
  cache.record('song', false, false)
  assert.equal(cache.has('song'), false)
  cache.record('song', true, false)
  assert.equal(cache.has('song'), true)
  assert.equal(cache.has('song', true), false)
  assert.equal(cache.has('song'), false)
  assert.equal(cache.record('song', true, true), false, 'таймаут резерва — не подтверждённый промах')
  assert.equal(cache.has('song'), false, 'сразу разрешён повтор')
  now += 30000
  assert.equal(cache.has('song'), false)
  cache.record('song', true, false)
  now += 120000
  assert.equal(cache.has('song'), false)
})

test('два таймаута временно приостанавливают поиск, одиночный сбой не блокирует', () => {
  let now = 0
  const health = reserveHealth(() => now)
  health.report('timeout')
  assert.equal(health.paused(), false)
  health.report('ok')
  health.report('timeout')
  assert.equal(health.paused(), false)
  health.report('timeout')
  assert.equal(health.paused(), true)
  now += 30000
  assert.equal(health.paused(), false)
  health.report('ok')
  health.report('failed')
  assert.equal(health.paused(), false)
})

test('резервный поиск не повторяет успешную выдачу и объединяет одновременные запросы', async () => {
  let calls = 0
  const search = searchOnce(async () => { calls++; return null })
  assert.deepEqual(await Promise.all([search(), search()]), [null, null])
  await search()
  assert.equal(calls, 1)
})

test('ошибка раннего поиска не блокирует повтор после отказа основного', async () => {
  let calls = 0
  const search = searchOnce(async () => { if (!calls++) throw Error('timeout'); return 'ok' })
  await assert.rejects(search(), /timeout/)
  assert.equal(await search(), 'ok')
})

test('ранний резерв: точное название, оба артиста и длительность релиза', () => {
  const release = { artist: 'prodByLone & ANDONIS', title: 'Legendary Lovers x Save Me', duration: 124 }
  const row = { ...release, artist: 'prodByLone, ANDONIS', duration: 123 }
  assert.ok(verifiedReserve(row, release))
  for (const duration of [0, 141, 165, 219, 244, 260, undefined]) {
    assert.equal(verifiedReserve({ ...row, duration }, release), false)
  }
  assert.equal(verifiedReserve({ ...row, artist: 'prodByLone' }, release), false)
  assert.equal(verifiedReserve({ ...row, title: row.title + ' (Slowed)' }, release), false)
  assert.equal(verifiedReserve(row, undefined), false)
})
