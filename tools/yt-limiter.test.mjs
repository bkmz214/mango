// Тесты приоритетной очереди. Главное свойство: важная задача обгоняет фоновые,
// и одновременно не крутится больше parallel штук.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createLimiter } from './yt-limiter.mjs'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

test('задача с меньшим prio выполняется раньше фоновой', async () => {
  const lim = createLimiter({ parallel: 1 })
  const order = []
  // Первая задача держит слот, пока в очередь не встанут остальные.
  const blocker = lim.run(async () => { await sleep(60); order.push('blocker') }, 0)
  await sleep(5)
  const bg = lim.run(async () => { order.push('bg') }, 5)
  const hi = lim.run(async () => { order.push('hi') }, 1)
  await Promise.all([blocker, bg, hi])
  assert.deepEqual(order, ['blocker', 'hi', 'bg'])
})

test('одновременно работает не больше parallel задач', async () => {
  const lim = createLimiter({ parallel: 2 })
  let now = 0
  let peak = 0
  const jobs = []
  for (let i = 0; i < 8; i++) {
    jobs.push(lim.run(async () => {
      now += 1
      peak = Math.max(peak, now)
      await sleep(20)
      now -= 1
    }, 1))
  }
  await Promise.all(jobs)
  assert.equal(peak, 2)
})

test('ошибка задачи не заклинивает очередь', async () => {
  const lim = createLimiter({ parallel: 1 })
  await assert.rejects(lim.run(async () => { throw new Error('boom') }, 1))
  assert.equal(await lim.run(async () => 'ok', 1), 'ok')
})

test('yieldTo ждёт, пока не останется задач важнее', async () => {
  const lim = createLimiter({ parallel: 1 })
  const blocker = lim.run(async () => { await sleep(40) }, 0)
  await sleep(5)
  const hi = lim.run(async () => { await sleep(30) }, 1)
  let waited = false
  const waiter = lim.yieldTo(5, 10).then(() => { waited = true })
  await sleep(15)
  assert.equal(waited, false, 'фон не должен начинать, пока есть важная задача')
  await Promise.all([blocker, hi, waiter])
  assert.equal(waited, true)
})

test('stats показывает очередь и лимит', async () => {
  const lim = createLimiter({ parallel: 1 })
  const a = lim.run(async () => { await sleep(30) }, 1)
  lim.run(async () => { }, 5)
  assert.equal(lim.stats.parallel, 1)
  assert.equal(lim.stats.running, 1)
  assert.equal(lim.stats.queued, 1)
  await a
})
