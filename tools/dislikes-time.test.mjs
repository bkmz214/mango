import { test } from 'node:test'
import assert from 'node:assert/strict'
import { withFallbackTimestamps } from './dislikes-time.mjs'

test('withFallbackTimestamps: ставит время один раз и сохраняет существующее', () => {
  const old = { artist: 'Old', title: 'A', ts: 111 }
  const first = withFallbackTimestamps([{ artist: 'A', title: 'B' }, old, { scope: 'artist', artist: 'C' }], 5000)
  assert.equal(first.changed, true)
  assert.equal(first.list[0].at, 5000)
  assert.equal(first.list[0].ts, undefined)
  assert.equal(first.list[1], old, 'элемент с ts не клонируем')
  assert.equal(first.list[2].at, 5000)
  const second = withFallbackTimestamps(first.list, 999999)
  assert.equal(second.changed, false)
  assert.equal(second.list[0].at, 5000, 'возраст дизлайка теперь растёт, а не сбрасывается')
  assert.equal(withFallbackTimestamps([{ artist: 'A' }], 0).changed, false)
})
