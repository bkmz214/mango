import { expect, it } from 'vitest'
import { matchLocalSongs } from './profileMatch'
import { replaceWebProfile, snapshotWebProfile } from './webProfile'

const track = { id: 'old', artist: 'Тест', title: 'Ночь', duration: 210,
  musicBrainzId: 'f17b9638-2da5-4d73-947e-123456789abc' }
const moved = { ...track, id: 'new', musicBrainzId: track.musicBrainzId.toUpperCase() }

it('matches one recording, not a reused row id, ambiguous release or mismatched duration', () => {
  const other = { ...track, musicBrainzId: 'f17b9638-2da5-4d73-947e-123456789abd' }
  expect(matchLocalSongs([track], [other, moved])).toEqual(new Map([['old', 'new']]))
  for (const candidates of [[other], [track, moved], [{ ...moved, duration: 100 }], []]) {
    expect(matchLocalSongs([track], candidates).size).toBe(0)
  }
  for (const musicBrainzId of ['', 'unknown', '00000000-0000-0000-0000-000000000000']) {
    const row = { ...track, musicBrainzId }
    expect(matchLocalSongs([row], [row]).size).toBe(0)
  }
  expect(matchLocalSongs([track, { ...track, id: 'second' }], [moved]).size).toBe(0)
})

it('history preserves unavailable titles without pointing at unrelated local data', () => {
  const data = new Map<string, string>()
  const store = { getItem: (key: string) => data.get(key) ?? null, removeItem: (key: string) => data.delete(key),
    setItem: (key: string, value: string) => data.set(key, value) }
  const history = [{ title: 'Ночь', songId: 'old' }, { title: 'Утро', songId: 'missing' }]
  const input = { history, settings: {}, onlineLikes: [] }
  replaceWebProfile(store, input, new Map(), matchLocalSongs([track], [moved]))
  expect(snapshotWebProfile(store).history).toEqual([{ title: 'Ночь', songId: 'new' }, { title: 'Утро' }])
  replaceWebProfile(store, input)
  expect(snapshotWebProfile(store).history).toEqual([{ title: 'Ночь' }, { title: 'Утро' }])
  expect(history[0].songId).toBe('old')
})
