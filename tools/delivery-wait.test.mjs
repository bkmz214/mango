import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { CLIENT_GONE, waitForDelivery } from './delivery-wait.mjs'

const makeRes = (headersSent = false) => Object.assign(new EventEmitter(), { headersSent })

test('уход клиента до заголовков завершает ожидание сразу, не дожидаясь медленного work', async () => {
  const res = makeRes(false)
  let timer
  const slowWork = new Promise((resolve) => { timer = setTimeout(() => resolve({ file: 'late' }), 1500) })
  const startedAt = Date.now()
  const waiting = waitForDelivery(slowWork, res)
  const closer = setTimeout(() => res.emit('close'), 20)
  const outcome = await waiting
  clearTimeout(closer)
  clearTimeout(timer)
  assert.equal(outcome, CLIENT_GONE)
  assert.ok(Date.now() - startedAt < 600, 'ожидание должно прерваться по уходу клиента, а не по концу work')
  assert.equal(res.listenerCount('close'), 0, 'слушатель close не должен оставаться после выхода из ожидания')
})

test('нормальный результат work возвращается, слушатель close снимается, поздний close ничего не меняет', async () => {
  const res = makeRes(false)
  const outcome = await waitForDelivery(Promise.resolve({ file: '/tmp/a.m4a' }), res)
  assert.deepEqual(outcome, { file: '/tmp/a.m4a' })
  assert.equal(res.listenerCount('close'), 0)
  res.emit('close')
})

test('уход клиента после отправки заголовков не подменяет результат начатой передачи', async () => {
  const res = makeRes(true)
  const work = new Promise((resolve) => {
    setTimeout(() => { res.emit('close'); resolve({ file: '/tmp/done.m4a' }) }, 20)
  })
  const outcome = await waitForDelivery(work, res)
  assert.deepEqual(outcome, { file: '/tmp/done.m4a' })
  assert.equal(res.listenerCount('close'), 0)
})

test('уже закрытый до старта ожидания сокет сразу возвращает CLIENT_GONE и не держит слушателей', async () => {
  const res = Object.assign(makeRes(false), { destroyed: true })
  const outcome = await waitForDelivery(new Promise(() => {}), res)
  assert.equal(outcome, CLIENT_GONE)
  assert.equal(res.listenerCount('close'), 0)
  assert.equal(res.listenerCount('close'), 0)
})

test('простой mock res без EventEmitter-методов не роняет ожидание результата', async () => {
  const outcome = await waitForDelivery(Promise.resolve({ ok: 1 }), {})
  assert.deepEqual(outcome, { ok: 1 })
})
