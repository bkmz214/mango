// Тесты чистки названия трека SoundCloud.
// Регресс: файл в библиотеке назывался «Artist - Artist - Track», потому что
// SoundCloud кладёт артиста и в название, и в uploader.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stripArtistPrefix } from './hub.mjs'

test('убирает префикс с дефисом', () => {
  assert.equal(stripArtistPrefix('Ural Mountains - Hardtekk', 'Ural Mountains'), 'Hardtekk')
})

test('убирает префикс с длинным тире', () => {
  assert.equal(stripArtistPrefix('Ural Mountains — Hardtekk', 'Ural Mountains'), 'Hardtekk')
  assert.equal(stripArtistPrefix('Ural Mountains – Hardtekk', 'Ural Mountains'), 'Hardtekk')
})

test('регистр не важен', () => {
  assert.equal(stripArtistPrefix('URAL MOUNTAINS - Hardtekk', 'Ural Mountains'), 'Hardtekk')
})

test('лишние пробелы вокруг тире не мешают', () => {
  assert.equal(stripArtistPrefix('Artist   -   Track', 'Artist'), 'Track')
})

test('название без префикса не трогается', () => {
  assert.equal(stripArtistPrefix('Hardtekk', 'Ural Mountains'), 'Hardtekk')
})

test('не режет трек, который просто начинается с того же слова', () => {
  // «Hardtekking» начинается с «Hardtekk», но разделителя нет — резать нельзя.
  assert.equal(stripArtistPrefix('Hardtekking Anthem', 'Hardtekk'), 'Hardtekking Anthem')
})

test('имя артиста со спецсимволами не ломает функцию', () => {
  // Точки, звёзды и скобки в имени — раньше из них собирали RegExp и он ломался.
  assert.equal(stripArtistPrefix('AC/DC - Thunderstruck', 'AC/DC'), 'Thunderstruck')
  assert.equal(stripArtistPrefix('Mr.Kitty - After Dark', 'Mr.Kitty'), 'After Dark')
  assert.equal(stripArtistPrefix('A*B - Track', 'A*B'), 'Track')
  assert.equal(stripArtistPrefix('X (Y) - Track', 'X (Y)'), 'Track')
})

test('пустые значения не падают', () => {
  assert.equal(stripArtistPrefix('', 'Artist'), '')
  assert.equal(stripArtistPrefix('Track', ''), 'Track')
  assert.equal(stripArtistPrefix(null, 'Artist'), '')
  assert.equal(stripArtistPrefix('Track', null), 'Track')
})

test('если после чистки пусто — возвращается исходное', () => {
  assert.equal(stripArtistPrefix('Artist - ', 'Artist'), 'Artist - ')
})
