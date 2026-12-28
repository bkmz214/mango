// Тесты приоритетной очереди. Главное свойство: важная задача обгоняет фоновые,
// и одновременно не крутится больше parallel штук.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createLimiter } from './yt-limiter.mjs'

test('queued preparation moves to the playback lane once and keeps its result', async () => {
  const warm = createLimiter({ parallel: 1 })
  const play = createLimiter({ parallel: 1 })
  let release
  const blocker = warm.run(() => new Promise(resolve => { release = resolve }))
  await Promise.resolve()
  const order = []
  const background = warm.run(() => order.push('background'))
  const selected = warm.run(() => { order.push('selected'); return 'fixture' })
  try {
    selected.promote?.(play, 1)
    selected.promote?.(play, 1)
    await play.run(() => order.push('play marker'), 1)
    assert.deepEqual(order, ['selected', 'play marker'])
    assert.equal(await selected, 'fixture')
  } finally {
    release()
    await Promise.all([blocker, background, selected])
  }
  assert.deepEqual(order, ['selected', 'play marker', 'background'])
})

test('promotion retains the original deadline when both lanes are busy', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const warm = createLimiter({ parallel: 1 })
  const play = createLimiter({ parallel: 1 })
  const gate = Promise.withResolvers()
  const blockers = [warm.run(() => gate.promise), play.run(() => gate.promise)]
  let runs = 0
  const selected = warm.run(() => ++runs, 5, Date.now() + 100)
  const expired = assert.rejects(selected, {code:'YT_QUEUE_EXPIRED'})
  try {
    t.mock.timers.tick(60)
    selected.promote(play, 1)
    assert.equal(warm.stats.queued, 0)
    assert.equal(play.stats.queued, 1)
    t.mock.timers.tick(40)
    assert.equal(play.stats.queued, 0)
    await expired
  } finally {
    gate.resolve()
    await Promise.all(blockers)
  }
  assert.equal(runs, 0)
})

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

// Регресс 2026-12-11: вложенный run() внутри занятого слота.
//
// Так работает реальный код: ytPick занимает слот и внутри зовёт ytmCandidates,
// который снова идёт через тот же лимитер. До правки второй вызов вставал в
// очередь за собой и висел вечно: на прогреве (parallel = 1) — сразу, на
// воспроизведении (parallel = 2) — при двух одновременных холодных запросах.
// В приложении это выглядело как 504 через 14 с на любом треке не из кэша.
const raceTimeout = (p, ms, what) => Promise.race([
  p,
  sleep(ms).then(() => { throw new Error('дедлок: ' + what + ' не завершился за ' + ms + ' мс') }),
])

test('вложенный run на одном слоте не встаёт в очередь за собой', async () => {
  const lim = createLimiter({ parallel: 1 })
  const r = await raceTimeout(lim.run(async () => {
    // Ровно форма ytPick → ytmCandidates.
    return lim.run(async () => 'inner', 1)
  }, 1), 1000, 'прогрев (parallel = 1)')
  assert.equal(r, 'inner')
  assert.equal(lim.stats.running, 0, 'слот должен освободиться')
})

test('два конкурентных запроса с вложенным run не клинят оба слота', async () => {
  const lim = createLimiter({ parallel: 2 })
  const task = () => lim.run(async () => {
    await sleep(10)
    return lim.run(async () => { await sleep(10); return 'inner' }, 1)
  }, 1)
  const r = await raceTimeout(Promise.all([task(), task()]), 1500, 'воспроизведение (parallel = 2)')
  assert.deepEqual(r, ['inner', 'inner'])
  assert.equal(lim.stats.running, 0)
})

test('вложенность глубже двух уровней тоже проходит', async () => {
  const lim = createLimiter({ parallel: 1 })
  const r = await raceTimeout(lim.run(
    () => lim.run(() => lim.run(async () => 'deep', 5), 5),
    1,
  ), 1000, 'трёхуровневый вызов')
  assert.equal(r, 'deep')
})

test('вложенный вызов не открывает второй слот для посторонних задач', async () => {
  // Вложенный вызов своего слота бесплатен, но чужая задача по-прежнему ждёт:
  // иначе «лимитер» превратился бы в отсутствие лимита и снова поднял бы
  // число python-процессов.
  const lim = createLimiter({ parallel: 1 })
  const order = []
  const holder = lim.run(async () => {
    order.push('outer')
    await lim.run(async () => { order.push('inner') }, 1)
    await sleep(30)
  }, 1)
  // Вызов вне слота: этот run создан из контекста теста, а не из задачи.
  await sleep(5)
  const bg = lim.run(async () => { order.push('bg') }, 5)
  await raceTimeout(Promise.all([holder, bg]), 1000, 'слот и посторонняя задача')
  assert.deepEqual(order, ['outer', 'inner', 'bg'])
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
