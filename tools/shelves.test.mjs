import test from 'node:test'
import assert from 'node:assert/strict'
import { forgottenFromEvents, releaseRadarFilter, verifiedReleaseRadar, baseReleaseTitle } from './shelves.mjs'

const DAY = 86400000
const NOW = Date.parse('2026-12-31T12:00:00Z')

test('забытое: только дослушанное/лайкнутое и не звучавшее minGapDays, свежее не попадает', () => {
  const events = [
    { type: 'finish', artist: 'Old', title: 'Good', ts: NOW - 40 * DAY, pos: 200, dur: 200 },
    { type: 'like', artist: 'Old', title: 'Good', ts: NOW - 39 * DAY },
    { type: 'finish', artist: 'Recent', title: 'Fresh', ts: NOW - 3 * DAY, pos: 200, dur: 200 },
    { type: 'finish', artist: 'Skipped', title: 'Bad', ts: NOW - 50 * DAY, pos: 5, dur: 200 },
    { type: 'skip', artist: 'Skipped', title: 'Bad', ts: NOW - 49 * DAY, pos: 5, dur: 200 },
    { type: 'finish', artist: 'Preview', title: 'Tiny', ts: NOW - 60 * DAY, pos: 30, dur: 30, preview: true },
    { type: 'finish', artist: 'Mid', title: 'Gap', ts: NOW - 20 * DAY, pos: 200, dur: 200 },
  ]
  const rows = forgottenFromEvents(events, { now: NOW, minGapDays: 14, limit: 10 })
  assert.deepEqual(rows.map((r) => r.title), ['Good', 'Gap'])
  const good = rows.find((r) => r.title === 'Good')
  assert.equal(good.finishes, 1)
  assert.equal(good.likes, 1)
  assert.ok(good.daysAgo >= 39)
  assert.equal(rows.some((r) => r.title === 'Fresh' || r.title === 'Tiny'), false)
})

test('забытое: повторное недавнее прослушивание снимает трек с полки', () => {
  const events = [
    { type: 'finish', artist: 'A', title: 'Song', ts: NOW - 60 * DAY, pos: 200, dur: 200 },
    { type: 'start', artist: 'A', title: 'Song', ts: NOW - 2 * DAY },
  ]
  assert.equal(forgottenFromEvents(events, { now: NOW, minGapDays: 14 }).length, 0)
})

test('release radar: свежие треки только своих артистов, без дублей, новые первыми', () => {
  const tracks = [
    { artist: 'Artist A', title: 'New One', releaseDate: '2026-12-20T00:00:00Z' },
    { artist: 'Artist A', title: 'Old One', releaseDate: '2024-01-01T00:00:00Z' },
    { artist: 'Artist A & Guest', title: 'Collab', releaseDate: '2026-12-10T00:00:00Z' },
    { artist: 'Artist A', title: 'New One', releaseDate: '2026-12-20T00:00:00Z' },
    { artist: 'Stranger', title: 'Not Yours', releaseDate: '2026-12-25T00:00:00Z' },
    { artist: 'Artist B', title: 'Recent B', releaseDate: '2026-12-01T00:00:00Z' },
  ]
  const rows = releaseRadarFilter(tracks, ['Artist A', 'Artist B'], { now: NOW, maxAgeDays: 45 })
  assert.deepEqual(rows.map((r) => r.title), ['New One', 'Collab', 'Recent B'])
  assert.equal(rows[0].source, 'itunes')
  assert.ok(rows.every((r) => r.id && r.id.startsWith('itunes:')))
})

test('release radar: без даты релиза и из будущего не берём', () => {
  const tracks = [
    { artist: 'A', title: 'No Date' },
    { artist: 'A', title: 'Far Future', releaseDate: '2027-06-01T00:00:00Z' },
    { artist: 'A', title: 'Today', releaseDate: '2026-12-31T00:00:00Z' },
  ]
  const rows = releaseRadarFilter(tracks.map((t) => ({ ...t, artist: 'Artist A' })), ['Artist A'], { now: NOW, maxAgeDays: 45 })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].title, 'Today')
})

test('release radar: версии slowed/sped-up сводятся к базовому названию', () => {
  assert.equal(baseReleaseTitle('батальон эмо (Slowed)'), 'батальон эмо')
  assert.equal(baseReleaseTitle('Shape of you Hardtekk (Speed Up)'), 'Shape of you Hardtekk')
  assert.equal(baseReleaseTitle('Bang Bang (Hardstyle)'), 'Bang Bang (Hardstyle)')
})

test('release radar: на полку попадает только подтверждённая близость к вкусу, без slowed-дублей', () => {
  const tracks = [
    { artist: 'Artist A', title: 'Shape (Slowed)', releaseDate: '2026-12-20T00:00:00Z' },
    { artist: 'Artist A', title: 'Shape (Speed Up)', releaseDate: '2026-12-20T00:00:00Z' },
    { artist: 'Artist A', title: 'Shape', releaseDate: '2026-12-20T00:00:00Z' },
    { artist: 'Artist A', title: 'Other Song', releaseDate: '2026-12-21T00:00:00Z' },
    { artist: 'Icegergert', title: 'Мать императрица', releaseDate: '2026-12-25T00:00:00Z' },
  ]
  const vectorFor = (t, title) => {
    if (t.artist === 'Artist A' && title.toLowerCase() === 'shape') return [1, 0]
    if (t.artist === 'Artist A' && title.toLowerCase() === 'other song') return [0.2, 0.98]
    return null
  }
  const rows = verifiedReleaseRadar(tracks, { vectorFor, profileVec: [1, 0], minSimilarity: 0.75 })
  assert.deepEqual(rows.map((r) => r.title), ['Shape'])
  assert.equal(rows[0].tasteMatch, 1)
  // Без вектора (не проверили звук) и с низкой близостью — не показываем.
  assert.equal(rows.some((r) => /Icegergert|Other/.test(r.artist + r.title)), false)
})
