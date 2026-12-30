// Дизлайки трёх уровней: трек, артист, язык (tools/dislike-levels.mjs).
// Трековые дизлайки в профиле вкуса проверяет dislikes.test.mjs — здесь только
// новые уровни, чтобы два файла не спорили за одно имя.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  dislikeKeyOf, isTrackDislike, isArtistDislike, isLangDislike,
  artistDislikeSet, langDislikeSet, filterByDislikes,
} from './dislike-levels.mjs'

const tracks = [
  { artist: 'HYUK', title: 'LOLI (The Dark Triad)' },
  { artist: 'HYUK', title: 'Другое' },
  { artist: 'RL Grime', title: 'Core' },
  { artist: 'Дора', title: 'Не игра' },
]

const langOf = (artist, title) => (/[А-Яа-яЁё]/.test(String(title || '')) ? 'ru' : 'en')

test('уровни различаются по scope, старый формат — трек', () => {
  assert.equal(isTrackDislike({ artist: 'A', title: 'B' }), true)
  assert.equal(isArtistDislike({ artist: 'A', scope: 'artist' }), true)
  assert.equal(isLangDislike({ lang: 'ru', scope: 'lang' }), true)
  // Запись со scope не считается трековой, даже если у неё есть title.
  assert.equal(isTrackDislike({ artist: 'A', title: 'B', scope: 'artist' }), false)
})

test('множества артистов и языков нормализуются', () => {
  const list = [{ artist: 'HYUK', scope: 'artist' }, { artist: '  rl grime ', scope: 'artist' }, { lang: 'RU', scope: 'lang' }]
  assert.deepEqual([...artistDislikeSet(list)], ['hyuk', 'rl grime'])
  assert.deepEqual([...langDislikeSet(list)], ['ru'])
})

test('трековый дизлайк убирает ровно один трек, не артиста', () => {
  const out = filterByDislikes(tracks, [{ artist: 'HYUK', title: 'LOLI (The Dark Triad)' }])
  assert.deepEqual(out.map((t) => t.title), ['Другое', 'Core', 'Не игра'])
})

test('дизлайк артиста убирает все его треки', () => {
  const out = filterByDislikes(tracks, [{ artist: 'HYUK', scope: 'artist' }])
  assert.deepEqual(out.map((t) => t.title), ['Core', 'Не игра'])
})

test('дизлайк артиста убирает и его коллаборации (групповой ключ)', () => {
  const collabs = [
    { artist: 'A', title: 'solo' },
    { artist: 'A & B', title: 'amp' },
    { artist: 'A feat. B', title: 'feat' },
    { artist: 'A, B', title: 'comma' },
    { artist: 'B', title: 'other' },
  ]
  const out = filterByDislikes(collabs, [{ artist: 'A', scope: 'artist' }])
  assert.deepEqual(out.map((t) => t.title), ['other'])
})

test('дизлайк языка убирает треки этого языка', () => {
  // «Другое» тоже кириллица — упрощённый определитель в тесте видит в нём ru.
  const out = filterByDislikes(tracks, [{ lang: 'ru', scope: 'lang' }], langOf)
  assert.deepEqual(out.map((t) => t.title), ['LOLI (The Dark Triad)', 'Core'])
})

test('уровни складываются: трек + артист + язык', () => {
  const list = [
    { artist: 'HYUK', title: 'LOLI (The Dark Triad)' },
    { artist: 'HYUK', scope: 'artist' },
    { lang: 'ru', scope: 'lang' },
  ]
  const out = filterByDislikes(tracks, list, langOf)
  assert.deepEqual(out.map((t) => t.title), ['Core'])
})

test('пустой список дизлайков ничего не трогает', () => {
  assert.equal(filterByDislikes(tracks, []).length, tracks.length)
  assert.equal(filterByDislikes(tracks, null).length, tracks.length)
})

test('без определителя языка языковой дизлайк не ломает фильтр', () => {
  const out = filterByDislikes(tracks, [{ lang: 'ru', scope: 'lang' }])
  assert.equal(out.length, tracks.length, 'без langOf язык не отсеивается, но и падать нельзя')
})

test('ключ трека не зависит от регистра и лишних пробелов', () => {
  assert.equal(dislikeKeyOf('  HYUK ', 'LOLI'), dislikeKeyOf('hyuk', 'loli'))
})
