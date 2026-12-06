// Тесты каскада поисковых запросов. Реальные имена взяты из волны, на которой
// 2026-12-06 не находились 9 треков из 40.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { firstArtist, ytQueryVariants } from './yt-query.mjs'

test('firstArtist: запятая — берём первого', () => {
  assert.equal(firstArtist('PLAYA SSK, GolzX'), 'PLAYA SSK')
})

test('firstArtist: амперсанд — берём первого', () => {
  assert.equal(firstArtist('nashi & 4GOTTXN'), 'nashi')
  assert.equal(firstArtist('Snxff & MVRLLIN'), 'Snxff')
})

test('firstArtist: три артиста через запятую', () => {
  assert.equal(firstArtist('DJ SENSX, WiNDeiL, HRXSTAL'), 'DJ SENSX')
  assert.equal(firstArtist('QMIIR, HERXHEIMER & HEXDLESS'), 'QMIIR')
})

test('firstArtist: feat./ft./x как разделитель', () => {
  assert.equal(firstArtist('fortexe & gottish'), 'fortexe')
  assert.equal(firstArtist('A feat. B'), 'A')
  assert.equal(firstArtist('A ft. B'), 'A')
  assert.equal(firstArtist('A x B'), 'A')
})

test('firstArtist: одиночный артист не трогается', () => {
  assert.equal(firstArtist('Nirvana'), 'Nirvana')
  assert.equal(firstArtist('DJ ZUP RAIii'), 'DJ ZUP RAIii')
  assert.equal(firstArtist(''), '')
})

// Полная строка точнее: на «Casiio & Sling Dilly — Ol\' Chip» она попадает в
// нужный ролик за 840 мс, а «Casiio Ol\' Chip» ловит «Casio» и даёт мусор.
// Поэтому широкие варианты идут только фолбэком.
test('варианты: точная строка первая, широкие — фолбэк', () => {
  assert.deepEqual(ytQueryVariants('PLAYA SSK, GolzX', 'exhale'), [
    'PLAYA SSK, GolzX exhale',
    'PLAYA SSK exhale',
    'exhale',
  ])
})

test('варианты: одиночный артист не дублируется', () => {
  assert.deepEqual(ytQueryVariants('Nirvana', 'Smells Like Teen Spirit'), [
    'Nirvana Smells Like Teen Spirit',
    'Smells Like Teen Spirit',
  ])
})

test('варианты: без артиста остаётся один запрос', () => {
  assert.deepEqual(ytQueryVariants('', 'Зачем'), ['Зачем'])
})

test('варианты: без названия ищем по артисту', () => {
  assert.deepEqual(ytQueryVariants('Natsajk', ''), ['Natsajk'])
})

test('варианты: пустые входы не дают пустых строк', () => {
  assert.deepEqual(ytQueryVariants('   ', '  '), [])
})

test('варианты: не больше трёх попыток', () => {
  assert.ok(ytQueryVariants('A, B & C', 't').length <= 3)
})

test('варианты: одиночный артист не даёт лишнего широкого варианта', () => {
  // firstArtist == artist, поэтому второй вариант — только название.
  assert.equal(ytQueryVariants('Nirvana', 'Numb').length, 2)
})
