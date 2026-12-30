type SettingsStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export type Theme = 'graphite' | 'black' | 'white' | 'glass'
const themeNames: readonly string[] = ['graphite', 'black', 'white', 'glass']
export function parseTheme(value: unknown): Theme {
  return typeof value === 'string' && themeNames.includes(value) ? value as Theme : 'graphite'
}
export function parseNovelty(value: unknown, fallback = 0.3) {
  if (typeof value !== 'string' || !/^\d+(?:\.\d+)?$/.test(value)) return fallback
  const n = Number(value)
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : fallback
}
const range = (min: number, max: number) => (value: string) =>
  /^\d+(?:\.\d+)?$/.test(value) && Number(value) >= min && Number(value) <= max

function strings(value: string) {
  const list: unknown = JSON.parse(value)
  return Array.isArray(list) && list.every(item => typeof item === 'string')
}

const checks: Record<string, (value: string) => boolean> = {
  'mango.theme': v => themeNames.includes(v),
  'mango.quality': v => v === 'high' || v === 'eco',
  'mango.pre': range(0.2, 2),
  'mango.eq': value => {
    const bands: unknown = JSON.parse(value)
    return Array.isArray(bands) && bands.length === 10
      && bands.every(gain => Number.isFinite(gain) && gain >= -12 && gain <= 12)
  },
  'mango.crossfade': range(0, 8),
  'mango.novelty': range(0, 1),
  'mango.accent': v => /^#[a-f\d]{6}$/i.test(v),
  'hide-ai': v => v === '0' || v === '1',
  'mango.pinnedPl': strings,
  'mango.pinnedCollections': strings,
  'mango.recent': strings,
}

function validated(input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Неверный формат настроек')
  const result: Record<string, string> = {}
  for (const [key, value] of Object.entries(input)) {
    if (!Object.prototype.hasOwnProperty.call(checks, key) || typeof value !== 'string' || !checks[key](value)) {
      throw new Error('Недопустимые настройки профиля')
    }
    result[key] = value
  }
  return result
}

export const profileKeys = Object.freeze([...Object.keys(checks), 'mango.hist', 'mango.onlineLikes.v1'])

function readSettings(store: Pick<Storage, 'getItem'>, keys = Object.keys(checks)) {
  const values: Record<string, string> = {}
  for (const key of keys) {
    const value = store.getItem(key)
    if (value !== null) values[key] = value
  }
  return values
}

export function snapshotSettings(store: Pick<Storage, 'getItem'>) {
  return validated(readSettings(store))
}

export function replaceSettings(store: SettingsStore, input: unknown, tracks?: {
  history: string
  onlineLikes: string
}) {
  const next = validated(input)
  const keys = Object.keys(checks)
  if (tracks) {
    keys.push('mango.hist', 'mango.onlineLikes.v1')
    next['mango.hist'] = tracks.history
    next['mango.onlineLikes.v1'] = tracks.onlineLikes
  }
  const previous = readSettings(store, keys)
  const changed = keys.filter(key => next[key] !== previous[key])
  // Release space before writing, including when rolling back a quota failure.
  function apply(values: Record<string, string>) {
    for (const key of changed) store.removeItem(key)
    for (const key of changed) if (values[key] !== undefined) store.setItem(key, values[key])
  }
  try {
    apply(next)
  } catch (error) {
    apply(previous)
    throw error
  }
}
