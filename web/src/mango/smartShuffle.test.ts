import { expect, it } from 'vitest'
import { smartShuffleQueue } from './smartShuffle'

const item = (key: string): { key: string; title: string; artist: string; smartShuffle?: boolean } => ({ key, title: key, artist: 'A' })
const seq = (n: number, prefix = 'own') => Array.from({ length: n }, (_, i) => item(prefix + i))

it('перемешивает свои треки и вставляет рекомендацию после каждых двух', () => {
  const own = seq(6)
  const recs = seq(4, 'rec')
  let s = 1
  const rng = () => { s = (s * 16807) % 2147483647; return s / 2147483647 }
  const { queue, added } = smartShuffleQueue(own, recs, { every: 2, maxRecs: 10, rng })
  expect(added).toBe(3)
  expect(queue).toHaveLength(9)
  expect(queue.filter((x) => x.key.startsWith('rec')).map((x) => x.key)).toEqual(['rec0', 'rec1', 'rec2'])
  // Все свои треки на месте, без дублей; рекомендации помечены.
  expect(queue.filter((x) => x.key.startsWith('own')).map((x) => x.key).sort()).toEqual(own.map((x) => x.key).sort())
  expect(queue.filter((x) => x.smartShuffle).map((x) => x.key)).toEqual(['rec0', 'rec1', 'rec2'])
  expect(queue[2].key).toBe('rec0')
  expect(queue[5].key).toBe('rec1')
  expect(queue[8].key).toBe('rec2')
  expect(queue[0].smartShuffle).toBeUndefined()
})

it('не добавляет дубли и уважает maxRecs', () => {
  const own = [...seq(4), item('rec0')]
  const recs = [item('rec0'), item('rec0'), item('rec1'), item('rec2'), item('rec3')]
  const { queue, added } = smartShuffleQueue(own, recs, { every: 1, maxRecs: 2, rng: () => 0.3 })
  const keys = queue.map((x) => x.key)
  expect(new Set(keys).size).toBe(keys.length)
  expect(added).toBe(2)
  expect(queue.filter((x) => x.smartShuffle)).toHaveLength(2)
})

it('короткий плейлист всё равно получает рекомендацию, пустой — только рекомендации', () => {
  const one = smartShuffleQueue([item('only')], seq(3, 'rec'), { every: 2, rng: () => 0.5 })
  expect(one.queue).toHaveLength(2)
  expect(one.queue[1].smartShuffle).toBe(true)
  const empty = smartShuffleQueue([], seq(2, 'rec'), { every: 2 })
  expect(empty.queue.map((x) => x.key)).toEqual(['rec0', 'rec1'])
  expect(empty.added).toBe(2)
})
