import { expect, it } from 'vitest'
import { matchesPreparedDuration, playbackIssue } from './playbackChecks'
import * as checks from './playbackChecks'

it('accepts a known short track without accepting an unrelated preview', () => {
  expect(matchesPreparedDuration(29.8, 30)).toBe(true)
  expect(matchesPreparedDuration(30, 39)).toBe(false)
  expect(matchesPreparedDuration(30, 180)).toBe(false)
  expect(matchesPreparedDuration(30)).toBe(false)
  expect(matchesPreparedDuration(94, 94)).toBe(true)
  expect(matchesPreparedDuration(NaN, 30)).toBe(false)
})

it('correlates failed probes and playback without retaining metadata', () => {
  const item = { title: 'PRIVATE' }
  for (let i = 0; i < 52; i++) playbackIssue(item, 'preload', 'http_503', Date.now() - 200)
  playbackIssue(item, 'play', 'media_2')
  const raw = sessionStorage.getItem('mango.playbackIssues')!
  const rows = JSON.parse(raw)
  expect(raw).not.toContain('PRIVATE')
  expect(rows).toHaveLength(50)
  expect(rows[48].item).toEqual(rows[49].item)
  expect(rows[48].elapsedMs).toBeGreaterThanOrEqual(200)
  expect(rows[49].stage).toBe('play')
})

it('считает за сессию успешные старты, ошибки по причинам и ретраи (без названий треков)', () => {
  const mod = checks as unknown as {
    resetPlaybackStats?: () => void
    recordPlaybackStat?: (kind: 'ok' | 'retry', source?: string) => void
    playbackStats?: () => unknown
  }
  mod.resetPlaybackStats?.()
  mod.recordPlaybackStat?.('ok', 'cache')
  mod.recordPlaybackStat?.('ok', 'stream')
  mod.recordPlaybackStat?.('retry')
  playbackIssue({ title: 'PRIVATE' }, 'play', 'media_2')
  expect(mod.playbackStats?.()).toEqual({
    ok: 2,
    error: 1,
    retry: 1,
    sources: { cache: 1, stream: 1 },
    reasons: { media_2: 1 },
  })
  const saved = sessionStorage.getItem('mango.playbackStats') || ''
  expect(JSON.parse(saved).error).toBe(1)
  expect(saved).not.toContain('PRIVATE')
})
