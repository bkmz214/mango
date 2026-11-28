import test from 'node:test'
import assert from 'node:assert/strict'
import { pick, overlap, parseName, DUR_TOLERANCE } from './fix-covers.mjs'

// Обложка ставится по названию; раньше артист и длительность не проверялись,
// и «Зачем» от АДЛИН получал обложку «Зачем» от Natsajk.

const track = (title, artist, duration, cover = 'http://x/1.jpg') => ({ title, artist, duration, cover })

test('pick: чужой артист с тем же названием не проходит', () => {
  const list = [track('Зачем', 'Natsajk', 123)]
  assert.equal(pick(list, 'АДЛИН', 'Зачем', 169), null)
})

test('pick: свой артист и близкая длительность проходят', () => {
  const list = [track('Зачем', 'Natsajk', 123)]
  const hit = pick(list, 'Natsajk', 'Зачем', 122)
  assert.ok(hit)
  assert.equal(hit.artist, 'Natsajk')
})

test('pick: длительность расходится больше допуска — отказ', () => {
  const list = [track('Зачем', 'Natsajk', 123)]
  assert.equal(pick(list, 'Natsajk', 'Зачем', 123 + DUR_TOLERANCE + 5), null)
})

test('pick: без длительности в источнике название и артист решают', () => {
  const list = [track('Зачем', 'Natsajk', 0)]
  assert.ok(pick(list, 'Natsajk', 'Зачем', 122))
})

test('pick: пустой артист в запросе не даёт as=1 (старое поведение)', () => {
  const list = [track('Зачем', 'Кто-то', 122)]
  assert.equal(pick(list, '', 'Зачем', 122), null)
})

test('pick: фит в источнике засчитывается', () => {
  const list = [track('panamera x hoodtrap', 'SXLSH, prodnosleep', 150)]
  assert.ok(pick(list, 'SXLSH', 'panamera x hoodtrap', 150))
})

test('pick: запись без обложки пропускается', () => {
  const list = [{ title: 'Зачем', artist: 'Natsajk', duration: 122, cover: '' }]
  assert.equal(pick(list, 'Natsajk', 'Зачем', 122), null)
})

test('pick: из двух кандидатов берётся ближайший по длительности', () => {
  const list = [track('Зачем', 'Natsajk', 200), track('Зачем', 'Natsajk', 123)]
  assert.equal(pick(list, 'Natsajk', 'Зачем', 122).duration, 123)
})

test('overlap: пустой список слов — 0, а не 1', () => {
  assert.equal(overlap([], 'что угодно'), 0)
  assert.equal(overlap(['a', 'b'], 'a b c'), 1)
  assert.equal(overlap(['a', 'z'], 'a b c'), 0.5)
})

test('parseName: «Artist - Title» и снятие Topic', () => {
  assert.deepEqual(parseName('/lib/Artist - Title.mp3'), { artist: 'Artist', title: 'Title' })
  assert.deepEqual(parseName('/lib/Artist - Topic - Title.mp3'), { artist: 'Artist', title: 'Title' })
})
