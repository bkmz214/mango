import { expect, it } from 'vitest'
import { insertNext } from './App2'

const tracks = (keys: string) => [...keys].map(key => ({ key, title: key, artist: 'Test' }))

it('не пропускает начало плейлиста, если в нём есть текущий трек', () => {
  const queue = tracks('ABC')
  const result = insertNext(queue, 1, tracks('DBE'))
  expect(result.queue[result.idx + 1]?.key).toBe('D')
  expect(result.queue[result.idx]).toBe(queue[1])
  expect(result.queue.map(x => x.key)).toEqual(['A', 'B', 'D', 'E', 'C'])
})

it('переносит ранее сыгранный трек сразу за текущим без дублей', () => {
  expect(insertNext(tracks('ABC'), 1, tracks('A'))).toEqual({ queue: tracks('BAC'), idx: 0 })
})

it('сохраняет активное вхождение, если трек встречается в очереди дважды', () => {
  expect(insertNext(tracks('ABAC'), 2, tracks('D'))).toEqual({ queue: tracks('ABADC'), idx: 2 })
})

it('начинает пустую очередь с первого трека плейлиста', () => {
  expect(insertNext([], 0, tracks('AB'))).toEqual({ queue: tracks('AB'), idx: 0 })
})
