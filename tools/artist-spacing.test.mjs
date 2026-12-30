import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spaceArtists, capArtists } from './artist-spacing.mjs'

test('spaceArtists: один артист не чаще чем раз в 4 слота в первых 15', () => {
  const items = [
    { artist: 'A', title: '1' }, { artist: 'A, B', title: '2' }, { artist: 'B', title: '3' },
    { artist: 'A', title: '4' }, { artist: 'A', title: '5' }, { artist: 'C', title: '6' },
    { artist: 'D', title: '7' }, { artist: 'E', title: '8' }, { artist: 'F', title: '9' },
    { artist: 'A', title: '10' }, { artist: 'G', title: '11' }, { artist: 'H', title: '12' },
    { artist: 'I', title: '13' }, { artist: 'J', title: '14' },
    { artist: 'K', title: '15' }, { artist: 'L', title: '16' }, { artist: 'M', title: '17' },
    { artist: 'N', title: '18' }, { artist: 'O', title: '19' },
  ]
  const out = spaceArtists(items, { window: 4, head: 15 })
  assert.equal(out.length, items.length)
  assert.deepEqual(new Set(out.map((x) => x.title)), new Set(items.map((x) => x.title)), 'ни один трек не потерян')
  for (let i = 0; i < Math.min(15, out.length); i += 1) {
    const key = out[i].artist.split(',')[0].trim()
    const prev = out.slice(Math.max(0, i - 3), i).map((x) => x.artist.split(',')[0].trim())
    assert.ok(!prev.includes(key), `повтор ${key} на позиции ${i} ближе 4 слотов`)
  }
})

test('spaceArtists: учитывает previous перед началом окна и не ломается на одинаковых', () => {
  const out = spaceArtists([{ artist: 'A', title: 'x' }, { artist: 'B', title: 'y' }], { previous: { artist: 'A' } })
  assert.deepEqual(out.map((x) => x.title), ['y', 'x'])
  const same = [{ artist: 'A', title: '1' }, { artist: 'A', title: '2' }]
  assert.deepEqual(spaceArtists(same), same)
  assert.deepEqual(spaceArtists([], {}), [])
})

test('capArtists: не больше двух треков одной группы исполнителей', () => {
  const items = [
    { artist: 'A', title: 'a1' },
    { artist: 'A & B', title: 'a2' },
    { artist: 'A feat. C', title: 'a3' },
    { artist: 'B', title: 'b1' },
    { artist: 'D', title: 'd1' },
    { artist: 'D', title: 'd2' },
    { artist: 'D', title: 'd3' },
    { artist: 'E', title: 'e1' },
  ]
  assert.deepEqual(capArtists(items, 2).map((x) => x.title), ['a1', 'a2', 'b1', 'd1', 'd2', 'e1'])
})
