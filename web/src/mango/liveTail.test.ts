import { expect, it, vi } from 'vitest'
import { canRefresh, replaceTail } from './liveTail'
import { hubListen } from '../api'

it('preserves the playing object and ignores late replies and incomplete batches', () => {
  const queue = [{}, {}, {}], fresh = [{}, {}, {}]
  const changed = [...queue, {}]
  expect(replaceTail(changed, queue, 1, fresh)).toBe(changed)
  expect(replaceTail(queue, queue, 1, [])).toBe(queue)
  const updated = replaceTail(queue, queue, 1, fresh)
  expect(updated[1]).toBe(queue[1])
  expect(updated.slice(2)).toEqual(fresh)
})

it('never replaces manual queues or station or own tails', () => {
  const queue = [{}, {}, {}], auto = new WeakSet(queue)
  expect(canRefresh(queue, 1, auto, 'all', false)).toBe(true)
  expect(canRefresh(queue, 1, auto, 'own', false)).toBe(false)
  expect(canRefresh(queue, 1, auto, 'all', true)).toBe(false)
  expect(canRefresh([...queue, {}], 1, auto, 'all', false)).toBe(false)
})

it('passes explicit selection to the Hub and acknowledges the write', async () => {
  const invoke = vi.fn().mockResolvedValue('ok')
  vi.stubGlobal('window', { __TAURI__: { core: { invoke } } })
  try {
    expect(await hubListen({ type: 'start', selected: true, key: 'test', artist: 'A', title: 'B' })).toBe(true)
    expect(JSON.parse(invoke.mock.calls[0][1].body).selected).toBe(true)
  } finally { vi.unstubAllGlobals() }
})
