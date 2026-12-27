import { expect, it } from 'vitest'
import { parseTheme, replaceSettings, snapshotSettings } from './profileSettings'

function store(initial: Record<string, string>, failOnce?: string) {
  const data = new Map(Object.entries(initial))
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    removeItem: (key: string) => data.delete(key),
    setItem(key: string, value: string) {
      if (key === failOnce) {
        failOnce = undefined
        throw new Error('quota')
      }
      data.set(key, value)
    },
  }
}

it('round trips portable preferences without copying transient or device state', () => {
  const prefs = { 'mango.theme': 'black', 'mango.crossfade': '0', 'mango.quality': 'eco',
    'mango.novelty': '0.35', 'mango.pre': '1.25', 'mango.pinnedCollections': '["Ночь","День"]',
    'mango.accent': '#fc8300', 'hide-ai': '0', 'mango.recent': '["Море"]' }
  const source = store({ ...prefs, 'mango.waveSeed': 'temp', 'mango.onb.skip': '1', unknown: 'private' })
  const target = store({ 'mango.theme': 'graphite', 'mango.pinnedPl': '["old"]', unknown: 'keep' })
  const snapshot = snapshotSettings(source)
  expect(snapshot).toEqual(prefs)
  replaceSettings(target, JSON.parse(JSON.stringify(snapshot)))
  expect(Object.fromEntries(target.data)).toEqual({ ...prefs, unknown: 'keep' })
})

it('preserves all ten EQ bands in order and rejects unsafe gains before replacement', () => {
  const eq = '[-12,-9,-6,-3,0,1,3,6,9,12]'
  const target = store({ 'mango.theme': 'black' })
  replaceSettings(target, snapshotSettings(store({ 'mango.eq': eq })))
  expect(target.getItem('mango.eq')).toBe(eq)
  for (const invalid of ['[]', '[0,0,0,0,0,0,0,0,0,0,0]', ...['null', '"0"', '13', '-13', '1e999'].map(v => `[0,0,0,0,0,0,0,0,0,${v}]`)]) {
    expect(() => replaceSettings(target, { 'mango.eq': invalid })).toThrow()
    expect(target.getItem('mango.eq')).toBe(eq)
  }
})

it('rejects unrecognised or invalid settings before changing storage', () => {
  const target = store({ 'mango.theme': 'black' })
  for (const bad of [{ unknown: '1' }, { 'mango.pre': 'Infinity' }, { 'mango.crossfade': '9' },
    { 'mango.novelty': '' }, { 'mango.recent': '[{}]' }, { 'mango.accent': 'url(file:///x)' }, null, []]) {
    expect(() => replaceSettings(target, bad)).toThrow()
    expect(Object.fromEntries(target.data)).toEqual({ 'mango.theme': 'black' })
  }
})

it('restores removed and overwritten values after a quota error', () => {
  const original = { 'mango.theme': 'black', 'mango.pre': '1', 'mango.quality': 'high' }
  const target = store(original, 'mango.recent')
  expect(() => replaceSettings(target, { 'mango.theme': 'graphite', 'mango.recent': '["new"]', 'hide-ai': '1' })).toThrow('quota')
  expect(Object.fromEntries(target.data)).toEqual(original)
})

it('поддерживает белую и стеклянную темы в профиле и отвергает неизвестные значения', () => {
  expect(parseTheme('white')).toBe('white')
  expect(parseTheme('glass')).toBe('glass')
  expect(parseTheme('black')).toBe('black')
  expect(parseTheme('graphite')).toBe('graphite')
  expect(parseTheme('neon')).toBe('graphite')
  expect(parseTheme(null)).toBe('graphite')
  for (const theme of ['white', 'glass']) {
    const source = store({ 'mango.theme': theme })
    expect(snapshotSettings(source)['mango.theme']).toBe(theme)
    const target = store({})
    replaceSettings(target, { 'mango.theme': theme })
    expect(target.getItem('mango.theme')).toBe(theme)
  }
  expect(() => replaceSettings(store({}), { 'mango.theme': 'neon' })).toThrow()
})
