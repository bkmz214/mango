// Тесты разбора названий SoundCloud: artist должен быть настоящим артистом,
// а не каналом загрузки.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { splitScTitle } from './hub.mjs'

test('артист из названия, когда uploader — чужой канал', () => {
  // Реальный случай: канал Rukaasuu выложил трек Ural Mountains.
  const r = splitScTitle('Ural Mountains - Hardtekk (Slowed)', 'Rukaasuu')
  assert.equal(r.artist, 'Ural Mountains')
  assert.equal(r.title, 'Hardtekk (Slowed)')
})

test('uploader-префикс убирается, артист остаётся uploader', () => {
  const r = splitScTitle('Ural Mountains - Hardtekk', 'Ural Mountains')
  assert.equal(r.artist, 'Ural Mountains')
  assert.equal(r.title, 'Hardtekk')
})

test('без разделителя ничего не режется', () => {
  const r = splitScTitle('Hardtekk', 'Rukaasuu')
  assert.equal(r.artist, 'Rukaasuu')
  assert.equal(r.title, 'Hardtekk')
})

test('название со скобками в левой части не режется', () => {
  // «Track (Remix) - Radio» — левая часть в скобках, значит это не артист.
  const r = splitScTitle('Something (Remix) - Radio Edit', 'Channel')
  assert.equal(r.artist, 'Channel')
  assert.equal(r.title, 'Something (Remix) - Radio Edit')
})

test('длинное тире тоже разделитель', () => {
  const r = splitScTitle('Artist Name — Track Name', 'Chan')
  assert.equal(r.artist, 'Artist Name')
  assert.equal(r.title, 'Track Name')
})

test('пустое название не падает', () => {
  assert.deepEqual(splitScTitle('', 'Chan'), { artist: 'Chan', title: '' })
  assert.deepEqual(splitScTitle(null, 'Chan'), { artist: 'Chan', title: '' })
})

test('односимвольные части не считаются артистом и треком', () => {
  const r = splitScTitle('A - Track Name', 'Chan')
  assert.equal(r.artist, 'Chan', 'одна буква — не артист')
})

test('несколько дефисов: режется по первому', () => {
  const r = splitScTitle('Artist - Track - Extended', 'Chan')
  assert.equal(r.artist, 'Artist')
  assert.equal(r.title, 'Track - Extended')
})
