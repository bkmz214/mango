import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pickMatchingPreview } from './preview-match.mjs'

test('pickMatchingPreview: для slowed не берёт оригинал, а для оригинала не берёт slowed', () => {
  const list = [
    { artist: 'Artist', title: 'Song', preview: 'orig', duration: 200 },
    { artist: 'Artist', title: 'Song (Slowed + Reverb)', preview: 'slow', duration: 226 },
  ]
  assert.equal(pickMatchingPreview(list, { artist: 'Artist', title: 'Song', duration: 200 }).preview, 'orig')
  assert.equal(pickMatchingPreview(list, { artist: 'Artist', title: 'Song (Slowed)', duration: 226 }).preview, 'slow')
  assert.equal(pickMatchingPreview([list[0]], { artist: 'Artist', title: 'Song (Slowed)' }), null, 'оригинал вместо slowed — хуже, чем нет вектора')
  assert.equal(pickMatchingPreview([list[1]], { artist: 'Artist', title: 'Song' }), null)
})

test('pickMatchingPreview: отбрасывает кавер/спид-ап и сильно чужую длительность, если есть близкая', () => {
  const list = [
    { artist: 'Other', title: 'Song (Cover)', preview: 'cover', duration: 200 },
    { artist: 'Artist', title: 'Song (Sped Up)', preview: 'sped', duration: 200 },
    { artist: 'Artist', title: 'Song', preview: 'wrongdur', duration: 95 },
    { artist: 'Artist', title: 'Song', preview: 'right', duration: 202 },
  ]
  assert.equal(pickMatchingPreview(list, { artist: 'Artist', title: 'Song', duration: 200 }).preview, 'right')
  assert.equal(pickMatchingPreview([], { artist: 'A', title: 'B' }), null)
})
