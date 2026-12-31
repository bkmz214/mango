// Тесты порядка треков в плейлисте: Subsonic переставлять не умеет, поэтому
// оверлей порядка живёт на хабе, а фронтенд применяет его при отрисовке.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setOrder, getPlaylist, registerPlaylist, addTrack, summary } from './catalog-playlists.mjs'

function tmpStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pl-order-'))
  return path.join(dir, 'catalog-playlists.json')
}

test('setOrder: заводит оболочку чисто локальному плейлисту и хранит порядок', () => {
  const file = tmpStore()
  const pl = setOrder('nd-1', ['s:3', 's:1', 's:2'], file)
  assert.deepEqual(pl.order, ['s:3', 's:1', 's:2'])
  assert.deepEqual(getPlaylist('nd-1', file).order, ['s:3', 's:1', 's:2'])
})

test('setOrder: повторный вызов перезаписывает, а не копит', () => {
  const file = tmpStore()
  registerPlaylist('nd-2', 'Дорога', file)
  setOrder('nd-2', ['s:1', 's:2'], file)
  setOrder('nd-2', ['s:2', 's:1'], file)
  assert.deepEqual(getPlaylist('nd-2', file).order, ['s:2', 's:1'])
})

test('setOrder: чистит пустые, дубли и мусор', () => {
  const file = tmpStore()
  const pl = setOrder('nd-3', ['s:1', '', 's:1', null, '  s:2  ', 0], file)
  assert.deepEqual(pl.order, ['s:1', 's:2'])
})

test('setOrder: без id — ошибка, не молчаливая запись', () => {
  const file = tmpStore()
  assert.throws(() => setOrder('', ['s:1'], file), /id обязателен/)
  assert.throws(() => setOrder('nd-4', 's:1', file), /массивом/)
})

test('setOrder: каталожные треки и локальные живут в одном порядке', () => {
  const file = tmpStore()
  addTrack('nd-5', { id: '77', artist: 'A', title: 'Cat' }, file)
  const pl = setOrder('nd-5', ['cat:77', 's:9'], file)
  assert.deepEqual(pl.order, ['cat:77', 's:9'])
  assert.equal((pl.tracks || []).length, 1, 'треки не должны пострадать от записи порядка')
})

test('setOrder: оболочка получает настоящее имя, а не «Плейлист»', () => {
  const file = tmpStore()
  const pl = setOrder('nd-7', ['s:1'], file, 'любимка')
  assert.equal(pl.name, 'любимка')
  const again = setOrder('nd-7', ['s:2'], file, 'любимка 2')
  assert.equal(again.name, 'любимка 2', 'имя обновляется вместе с порядком')
  assert.deepEqual(again.order, ['s:2'])
})

test('summary не тащит порядок в список плейлистов', () => {
  const file = tmpStore()
  setOrder('nd-6', ['s:1', 's:2'], file)
  const s = summary(getPlaylist('nd-6', file))
  assert.equal('order' in s, false)
})

test('addTrack сохраняет ссылку SoundCloud для онлайн-трека без скачивания', () => {
  const file = tmpStore()
  const pl = addTrack('nd-8', {
    id: 'sc:42', artist: 'nashi', title: 'SARRA', duration: 120,
    scUrl: 'https://soundcloud.com/nashi/sarra',
  }, file)
  assert.equal(pl.tracks[0].id, 'sc:42')
  assert.equal(pl.tracks[0].scUrl, 'https://soundcloud.com/nashi/sarra')
  const plain = addTrack('nd-9', { id: '77', artist: 'A', title: 'Cat' }, file)
  assert.equal('scUrl' in plain.tracks[0], false)
})

test('addTrack не дублирует тот же трек под другим id', () => {
  const file = tmpStore()
  addTrack('nd-10', { id: 'sc:42', artist: 'nashi', title: 'SARRA' }, file)
  const pl = addTrack('nd-10', { id: 'yt:oZrpyzO8zuI', artist: 'nashi', title: 'SARRA' }, file)
  assert.equal(pl.tracks.length, 1)
  assert.equal(pl.tracks[0].id, 'sc:42')
})

test('addTrack: новый трек встаёт в начало, в том числе при ручном порядке', () => {
  const file = tmpStore()
  addTrack('nd-11', { id: '77', artist: 'A', title: 'Cat' }, file)
  addTrack('nd-11', { id: '78', artist: 'B', title: 'Dog' }, file)
  let pl = getPlaylist('nd-11', file)
  assert.deepEqual(pl.tracks.map((t) => t.id), ['78', '77'])
  setOrder('nd-11', ['cat:77', 'cat:78'], file)
  addTrack('nd-11', { id: '79', artist: 'C', title: 'Fox' }, file)
  pl = getPlaylist('nd-11', file)
  assert.deepEqual(pl.tracks.map((t) => t.id), ['79', '78', '77'])
  assert.deepEqual(pl.order, ['cat:79', 'cat:77', 'cat:78'])
  // Повторное добавление уже лежащего трека обновляет запись, но не двигает её.
  addTrack('nd-11', { id: '77', artist: 'A', title: 'Cat (edit)' }, file)
  pl = getPlaylist('nd-11', file)
  assert.deepEqual(pl.tracks.map((t) => t.id), ['79', '78', '77'])
  assert.deepEqual(pl.order, ['cat:79', 'cat:77', 'cat:78'])
})
