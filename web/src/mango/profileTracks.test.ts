import { expect, it } from 'vitest'
import { snapshotTracks } from './profileTracks'

it('preserves distinct recordings in order without transporting cache or private fields', () => {
  const song = { artist: 'Тест', title: 'Песня', duration: 125 }
  const rows = [{ ...song, ytId: 'abcdefghij1' }, { ...song, ytId: 'abcdefghij2' }]
  const like = { ...rows[1], id: 'online:["тест","песня"]' }
  const values = new Map([
    ['mango.hist', JSON.stringify(rows.map(row => ({ ...row, cover: 'file:///C:/cache/art.jpg' })))],
    ['mango.onlineLikes.v1', JSON.stringify([{ ...like, path: 'D:/Music/song.mp3', extra: { private: true } }])],
    ['mango.waveSeed', 'invalid'],
  ])
  expect(snapshotTracks({ getItem: key => values.get(key) ?? null })).toEqual({ history: rows, onlineLikes: [like] })
})

it('distinguishes absent storage from unreadable or malformed records', () => {
  expect(snapshotTracks({ getItem: () => null })).toEqual({ history: [], onlineLikes: [] })
  for (const raw of ['', 'null', '{}', '[null]', '[{"title":1}]', '[{"title":"Track","ytId":"file:///x"}]']) {
    expect(() => snapshotTracks({ getItem: () => raw })).toThrow()
  }
})
