import test from 'node:test'
import assert from 'node:assert/strict'
import { createDebouncedSave } from './debounced-save.mjs'

const tick = (ms) => new Promise((r) => setTimeout(r, ms))

test('много вызовов — одна запись', async () => {
  let writes = 0
  const save = createDebouncedSave(() => { writes += 1 }, { ms: 20 })
  for (let i = 0; i < 40; i += 1) save.schedule()
  assert.equal(writes, 0, 'сразу писать не должен')
  await tick(60)
  assert.equal(writes, 1, 'сорок вызовов — одна запись')
})

test('после паузы взводится снова', async () => {
  let writes = 0
  const save = createDebouncedSave(() => { writes += 1 }, { ms: 15 })
  save.schedule()
  await tick(40)
  save.schedule()
  await tick(40)
  assert.equal(writes, 2)
})

test('flush пишет сразу и снимает таймер', async () => {
  let writes = 0
  const save = createDebouncedSave(() => { writes += 1 }, { ms: 10_000 })
  save.schedule()
  assert.equal(save.pending(), true)
  assert.equal(save.flush(), true)
  assert.equal(writes, 1, 'flush обязан записать, не дожидаясь таймера')
  assert.equal(save.pending(), false)
  await tick(20)
  assert.equal(writes, 1, 'таймер не должен сработать второй раз')
})

test('flush без ожидающей записи — не пишет лишнего', () => {
  let writes = 0
  const save = createDebouncedSave(() => { writes += 1 }, { ms: 10 })
  assert.equal(save.flush(), false)
  assert.equal(writes, 0)
})

test('ошибка записи не роняет процесс и не залипает', async () => {
  let calls = 0
  const errs = []
  const save = createDebouncedSave(
    () => { calls += 1; if (calls === 1) throw new Error('диск') },
    { ms: 10, onError: (m) => errs.push(m) },
  )
  save.schedule()
  // Исключение в setTimeout — uncaught exception, то есть падение хаба.
  await tick(30)
  assert.equal(calls, 1)
  assert.deepEqual(errs, ['диск'])
  assert.equal(save.pending(), false)
  // Состояние не зависло: следующая запись планируется и проходит.
  save.schedule()
  assert.equal(save.pending(), true)
  assert.equal(save.flush(), true)
  assert.equal(calls, 2)
  assert.deepEqual(errs, ['диск'])
})
