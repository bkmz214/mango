// Пересборка очереди при включении «скрывать ИИ». Правило живёт в web/src/ai-queue.ts.
// Снимаем только аннотации типов — если форма изменится, тест упадёт, а не пропустит.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const raw = readFileSync(new URL('../web/src/ai-queue.ts', import.meta.url), 'utf8')
const js = raw
  .replace(/^export type QueueItem = .*$/m, '')
  .replace(/^export type QueueResult<T> = .*$/m, '')
  .replace(/export function rebuildQueueForAi<T extends QueueItem>\(/, 'export function rebuildQueueForAi(')
  .replace(/  queue: T\[\] \| null \| undefined,/, '  queue,')
  .replace(/  idx: number,/, '  idx,')
  .replace(/  isAi: \(item: T\) => boolean,/, '  isAi,')
  .replace(/\): QueueResult<T> \{/, ') {')

if (js === raw) throw new Error('аннотации типов не снялись — тест не проверит код')

const mod = await import('data:text/javascript,' + encodeURIComponent(js))
const { rebuildQueueForAi } = mod

const t = (title) => ({ title })
const aiTitles = new Set(['bad1', 'bad2'])
const isAi = (x) => aiTitles.has(x?.title)

test('чистая очередь остаётся как есть', () => {
  const r = rebuildQueueForAi([t('a'), t('b'), t('c')], 1, isAi)
  assert.deepEqual(r.queue.map((x) => x.title), ['a', 'b', 'c'])
  assert.equal(r.idx, 1)
  assert.equal(r.skipped, false)
})

test('помеченные выпадают, текущий чистый сохраняет позицию', () => {
  const r = rebuildQueueForAi([t('a'), t('bad1'), t('b'), t('c')], 2, isAi)
  assert.deepEqual(r.queue.map((x) => x.title), ['a', 'b', 'c'])
  assert.equal(r.idx, 1)
  assert.equal(r.skipped, false)
})

test('если играет помеченный — уходим на следующий чистый', () => {
  const r = rebuildQueueForAi([t('a'), t('bad1'), t('b'), t('c')], 1, isAi)
  assert.deepEqual(r.queue.map((x) => x.title), ['a', 'b', 'c'])
  assert.equal(r.queue[r.idx].title, 'b')
  assert.equal(r.skipped, true)
})

test('после помеченного в конце очереди уходим по кругу на первый', () => {
  const r = rebuildQueueForAi([t('a'), t('b'), t('bad1')], 2, isAi)
  assert.equal(r.queue[r.idx].title, 'a')
  assert.equal(r.skipped, true)
})

test('одни помеченные — очередь не трогаем, иначе играть нечего', () => {
  const r = rebuildQueueForAi([t('bad1'), t('bad2')], 0, isAi)
  assert.deepEqual(r.queue.map((x) => x.title), ['bad1', 'bad2'])
  assert.equal(r.idx, 0)
  assert.equal(r.skipped, false)
})

test('пустая очередь и мусорный idx не падают', () => {
  assert.deepEqual(rebuildQueueForAi([], 0, isAi), { queue: [], idx: 0, skipped: false })
  assert.deepEqual(rebuildQueueForAi(null, 5, isAi), { queue: [], idx: 0, skipped: false })
  assert.equal(rebuildQueueForAi([t('a'), t('b')], 99, isAi).idx, 1)
  assert.equal(rebuildQueueForAi([t('a'), t('b')], -5, isAi).idx, 0)
})
