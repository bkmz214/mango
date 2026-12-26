import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ymPoolTrackFromRaw } from './ym-pool.mjs'

test('нормальный трек Яндекса проходит в пул с длительностью, обложкой и id ym:', () => {
  const t = ymPoolTrackFromRaw({ id: 125810886, artist: 'A', title: 'B', album: 'C', cover: 'https://img', duration: 185 }, 'Моя волна')
  assert.deepEqual(t, {
    id: 'ym:125810886', ymId: '125810886', artist: 'A', title: 'B', album: 'C',
    cover: 'https://img', duration: 185, year: 0, source: 'ym', lists: ['Моя волна'],
  })
})

test('год альбома пробрасывается в пул и проверяется по диапазону', () => {
  assert.equal(ymPoolTrackFromRaw({ id: 6, artist: 'A', title: 'B', cover: 'c', duration: 120, year: 2004 }).year, 2004)
  assert.equal(ymPoolTrackFromRaw({ id: 7, artist: 'A', title: 'B', cover: 'c', duration: 120, year: 42 }).year, 0)
})

test('id с префиксом ym: не дублирует префикс', () => {
  const t = ymPoolTrackFromRaw({ id: 'ym:42', artist: 'A', title: 'B', cover: 'c', duration: 90 })
  assert.equal(t.id, 'ym:42')
  assert.equal(t.ymId, '42')
  assert.deepEqual(t.lists, [])
})

test('снятые правообладателем и недоступные записи не попадают в пул (duration 0 или без cover)', () => {
  assert.equal(ymPoolTrackFromRaw({ id: 150457785, artist: 'X', title: 'Y', duration: 0, cover: '' }), null)
  assert.equal(ymPoolTrackFromRaw({ id: 1, artist: 'X', title: 'Y', duration: 0, cover: 'https://img' }), null)
  assert.equal(ymPoolTrackFromRaw({ id: 2, artist: 'X', title: 'Y', duration: 180, cover: '' }), null)
  assert.equal(ymPoolTrackFromRaw({ id: 3, artist: 'X', title: 'Y', duration: 180, cover: 'https://img', available: false }), null)
  assert.equal(ymPoolTrackFromRaw({ id: 4, artist: 'X', title: 'Y', duration: 180, cover: 'https://img', unavailable: true }), null)
})

test('короткие (<30 с) и битые записи отсекаются', () => {
  assert.equal(ymPoolTrackFromRaw({ id: 5, artist: 'X', title: 'Y', duration: 12, cover: 'c' }), null)
  assert.equal(ymPoolTrackFromRaw({ id: 'abc', artist: 'X', title: 'Y', duration: 120, cover: 'c' }), null)
  assert.equal(ymPoolTrackFromRaw(null), null)
})
