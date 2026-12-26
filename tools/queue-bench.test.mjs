import { test } from 'node:test'
import assert from 'node:assert/strict'
import { queueMetrics } from './queue-bench.mjs'

test('queueMetrics: считает повторы артиста в окне, повторы версий и долю знакомых', () => {
  const q = [
    { artist: 'A', title: 'Song', score: 0.8, preview_url: 'p1' },
    { artist: 'B', title: 'Other', score: 0.6, preview_url: 'p2' },
    { artist: 'A', title: 'Song (Slowed)', score: 0.5, preview_url: 'p3' },
  ]
  const m = queueMetrics(q, { familiarArtists: new Set(['a']), top: 3, window: 4 })
  assert.equal(m.artistWindowRepeatShare, 1 / 3)
  assert.equal(m.workRepeatShare, 1 / 3, 'Song и Song (Slowed) — одна работа')
  assert.ok(Math.abs(m.familiarShare - 2 / 3) < 1e-9)
  assert.equal(m.playableShare, 1)
})
