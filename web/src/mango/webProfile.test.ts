import { expect, it } from 'vitest'
import { replaceWebProfile, snapshotWebProfile } from './webProfile'

const like = { id: 'online:["artist","song"]', artist: 'Artist', title: 'Song', ytId: 'abcdefghij1' }
const incoming = { settings: { 'mango.theme': 'black' }, history: [{ title: 'New' }], onlineLikes: [like] }

function fixture() {
  const data = new Map<string, string>([
    ['mango.quality', 'eco'], ['mango.hist', '[{"title":"Old","cover":"local"}]'],
    ['mango.onlineLikes.v1', '[]'], ['mango.waveScope', 'keep'],
  ])
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    removeItem: (k: string) => data.delete(k),
    setItem(k: string, v: string) { data.set(k, v) },
  }
}

it('requires verified playlist IDs before any profile write and keeps pin order', () => {
  const target = fixture()
  const before = new Map(target.data)
  const profile = { ...incoming, settings: { 'mango.pinnedPl': '["pl1","pl2"]' } }
  expect(() => replaceWebProfile(target, profile)).toThrow(/плейлист/)
  for (const id of ['', ' ', 'pl9']) {
    expect(() => replaceWebProfile(target, profile, new Map([['pl1', 'pl9'], ['pl2', id]]))).toThrow(/плейлист/)
  }
  expect(target.data).toEqual(before)
  replaceWebProfile(target, profile, new Map([['pl2', 'pl4'], ['pl1', 'pl9']]))
  expect(target.getItem('mango.pinnedPl')).toBe('["pl9","pl4"]')
  expect(profile.settings['mango.pinnedPl']).toBe('["pl1","pl2"]')
})

it('restores only portable fields and never copies unknown track properties', () => {
  const target = fixture()
  replaceWebProfile(target, { ...incoming, onlineLikes: [{ ...like, extra: 'private' }] })
  expect(snapshotWebProfile(target)).toEqual(incoming)
  expect(target.getItem('mango.onlineLikes.v1')).toBe(JSON.stringify(snapshotWebProfile(target).onlineLikes))
  expect(target.getItem('mango.waveScope')).toBe('keep')
  expect(target.getItem('mango.quality')).toBeNull()
})

it('rejects incomplete or malformed snapshots before the first mutation', () => {
  const target = fixture()
  let writes = 0
  const guarded = { ...target, removeItem() { writes++ }, setItem() { writes++ } }
  for (const bad of [null, {}, { ...incoming, history: null }, { ...incoming, onlineLikes: [{}] },
    { ...incoming, settings: { 'mango.quality': 'bad' } }, { ...incoming, history: [{ title: 1 }] }]) {
    expect(() => replaceWebProfile(guarded, bad)).toThrow()
  }
  expect(writes).toBe(0)
})

it('rolls back exact raw values across all sections when likes exceed quota', () => {
  const target = fixture()
  const before = new Map(target.data)
  let reached = false
  const limited = { ...target, setItem(key: string, value: string) {
    if (key === 'mango.onlineLikes.v1' && value !== '[]') {
      reached = target.getItem('mango.theme') === 'black' && target.getItem('mango.hist') === '[{"title":"New"}]'
      throw new Error('quota')
    }
    target.setItem(key, value)
  } }
  expect(() => replaceWebProfile(limited, incoming)).toThrow('quota')
  expect(reached).toBe(true)
  expect(target.data).toEqual(before)
})
