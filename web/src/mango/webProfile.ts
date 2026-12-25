import { replaceSettings, snapshotSettings } from './profileSettings'
import { snapshotTracks } from './profileTracks'

export function snapshotWebProfile(store: Pick<Storage, 'getItem'>) {
  return { settings: snapshotSettings(store), ...snapshotTracks(store) }
}

export function replaceWebProfile(
  store: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
  input: unknown,
  verifiedPlaylists: ReadonlyMap<string, string> = new Map(),
  verifiedSongs: ReadonlyMap<string, string> = new Map(),
) {
  if (!input || typeof input !== 'object' || !('settings' in input)
    || !('history' in input) || !Array.isArray(input.history)
    || !('onlineLikes' in input) || !Array.isArray(input.onlineLikes)) {
    throw new Error('Неполный профиль Mango')
  }
  // Apply the same field allowlist on import as on export.
  const rows = new Map([
    ['mango.hist', JSON.stringify(input.history)],
    ['mango.onlineLikes.v1', JSON.stringify(input.onlineLikes)],
  ])
  const tracks = snapshotTracks({ getItem: key => rows.get(key) ?? null })
  for (const row of [...tracks.history, ...tracks.onlineLikes]) {
    if (typeof row.songId !== 'string') continue
    const id = verifiedSongs.get(row.songId)
    if (id === undefined) delete row.songId
    else if (/^[\w-]{1,128}$/.test(id)) row.songId = id
    else throw new Error('Некорректный номер записи в новой библиотеке')
  }
  let settings = input.settings
  if (settings && typeof settings === 'object' && !Array.isArray(settings) && 'mango.pinnedPl' in settings) {
    const raw = settings['mango.pinnedPl']
    const pins: unknown = typeof raw === 'string' ? JSON.parse(raw) : null
    if (!Array.isArray(pins)) throw new Error('Некорректные закрепления плейлистов')
    const used = new Set<string>()
    const resolved = pins.map(source => {
      const id = typeof source === 'string' && source.trim() ? verifiedPlaylists.get(source) : undefined
      if (typeof id !== 'string' || !id.trim() || used.has(id)) {
        throw new Error('Не удалось однозначно сопоставить закреплённые плейлисты')
      }
      used.add(id)
      return id
    })
    settings = { ...settings, 'mango.pinnedPl': JSON.stringify(resolved) }
  }
  replaceSettings(store, settings, {
    history: JSON.stringify(tracks.history),
    onlineLikes: JSON.stringify(tracks.onlineLikes),
  })
}
