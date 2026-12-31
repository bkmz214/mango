import test from 'node:test'
import assert from 'node:assert/strict'
import {
  addSnooze, removeSnooze, filterSnoozed, activeSnoozes, skipReport,
  setArtistTuning, artistTuningMap, SNOOZE_DAYS, ARTIST_LESS_DELTA, ARTIST_MORE_DELTA,
} from './feedback-rules.mjs'

const DAY = 86400000
const NOW = 1_800_000_000_000

test('snooze: скрывает трек до истечения срока и отпускает после', () => {
  const item = { artist: 'Артист', title: 'Трек' }
  let list = addSnooze([], item, NOW)
  assert.equal(activeSnoozes(list, NOW + DAY).length, 1)
  assert.equal(filterSnoozed([item, { artist: 'Другой', title: 'Трек' }], list, NOW + DAY).length, 1)
  assert.equal(activeSnoozes(list, NOW + SNOOZE_DAYS * DAY + 1).length, 0)
  assert.equal(filterSnoozed([item], list, NOW + SNOOZE_DAYS * DAY + 1).length, 1)
})

test('snooze: повторный клик обновляет срок, снятие удаляет, регистр не важен', () => {
  let list = addSnooze([], { artist: 'Artist', title: 'Song' }, NOW)
  list = addSnooze(list, { artist: 'ARTIST', title: 'song' }, NOW + DAY)
  assert.equal(list.length, 1)
  assert.ok(list[0].until > NOW + DAY)
  list = removeSnooze(list, { artist: 'artist', title: 'SONG' })
  assert.equal(list.length, 0)
})

test('snooze: можно отложить артиста целиком, не трогая остальных', () => {
  const list = addSnooze([], { artist: 'A & B', artistScope: true }, NOW)
  const tracks = [{ artist: 'A & B', title: 'Раз' }, { artist: 'C', title: 'Два' }]
  assert.equal(filterSnoozed(tracks, list, NOW + DAY).length, 1)
  assert.equal(filterSnoozed(tracks, list, NOW + 31 * DAY).length, 2)
})

test('отчёт скипов: считает долю скипов, игнорирует превью и техсбои, сортирует по доле', () => {
  const ev = (type, artist, title, extra = {}) => ({ type, artist, title, ts: NOW, ...extra })
  const events = [
    ev('start', 'A', 'One'), ev('skip', 'A', 'One', { pos: 2, dur: 200 }),
    ev('start', 'A', 'One'), ev('skip', 'A', 'One', { pos: 3, dur: 200 }),
    ev('start', 'A', 'One'), ev('finish', 'A', 'One', { pos: 200, dur: 200 }),
    ev('start', 'B', 'Two'), ev('skip', 'B', 'Two', { pos: 100, dur: 200 }),
    ev('start', 'B', 'Two'), ev('finish', 'B', 'Two', { pos: 200, dur: 200 }),
    ev('skip', 'B', 'Two', { preview: true }),
    ev('skip', 'B', 'Two', { technical: true }),
    ev('start', 'C', 'Three'), ev('skip', 'C', 'Three', { pos: 1, dur: 200 }),
  ]
  const rows = skipReport(events, { now: NOW + 1000, limit: 10, minSkips: 1 })
  assert.equal(rows[0].artist, 'C')
  const a = rows.find((r) => r.artist === 'A')
  assert.equal(a.skips, 2)
  assert.equal(a.starts, 3)
  assert.equal(a.finishes, 1)
  assert.equal(a.earlySkips, 2)
  assert.equal(Math.round(a.skipRate * 100) / 100, 0.67)
  const b = rows.find((r) => r.artist === 'B')
  assert.equal(b.skips, 1)
  assert.equal(b.earlySkips, 0)
})

test('отчёт скипов: старые события вне окна не попадают, порог minSkips работает', () => {
  const old = { type: 'skip', artist: 'Old', title: 'Song', ts: NOW - 200 * DAY, pos: 1, dur: 100 }
  const events = [old]
  assert.equal(skipReport(events, { now: NOW, minSkips: 1 }).length, 0)
  const fresh = [1, 2].map(() => ({ type: 'start', artist: 'X', title: 'Y', ts: NOW }))
    .concat([{ type: 'skip', artist: 'X', title: 'Y', ts: NOW, pos: 1, dur: 100 }])
  assert.equal(skipReport(fresh, { now: NOW, minSkips: 2 }).length, 0)
})

test('настройка артиста: реже/чаще/сброс, дедуп по артисту, карта штрафов', () => {
  let list = setArtistTuning([], { artist: 'A', action: 'less', now: NOW })
  list = setArtistTuning(list, { artist: 'B', action: 'more', now: NOW })
  list = setArtistTuning(list, { artist: 'a', action: 'less', now: NOW + 1 })
  assert.equal(list.length, 2)
  const map = artistTuningMap(list)
  assert.equal(map.get('a'), ARTIST_LESS_DELTA)
  assert.equal(map.get('b'), ARTIST_MORE_DELTA)
  list = setArtistTuning(list, { artist: 'A', action: 'clear', now: NOW })
  assert.equal(list.length, 1)
  assert.equal(artistTuningMap(list).has('a'), false)
})
