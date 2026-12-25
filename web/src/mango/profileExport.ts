import { snapshotWebProfile } from './webProfile'

type ReadNd = (method: string, args?: { id: string }) => Promise<unknown>
type ReadHub = () => Promise<string>

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Неполный ответ музыкальной библиотеки')
}

function record(value: unknown): Record<string, unknown> {
  check(value && typeof value === 'object' && !Array.isArray(value))
  return value as Record<string, unknown>
}

function identifier(value: unknown) {
  check(typeof value === 'string' && /^[\w-]{1,128}$/.test(value))
  return value
}

function localSong(value: unknown) {
  const { id, artist, title, album, duration, musicBrainzId } = record(value)
  check(typeof title === 'string' && title.trim())
  check(artist == null || typeof artist === 'string')
  check(album == null || typeof album === 'string')
  check(duration == null || (typeof duration === 'number' && Number.isFinite(duration) && duration >= 0))
  return { id: identifier(id), title, artist: artist ?? '', album: album ?? undefined,
    duration: duration ?? undefined, musicBrainzId: musicBrainzId ? identifier(musicBrainzId) : undefined }
}

class LibraryUnavailable extends Error {}

async function readLibrary(nd: ReadNd) {
  async function request(method: string, field: string, id?: string) {
    let raw: unknown
    try { raw = await nd(method, id ? { id } : undefined) }
    catch { throw new LibraryUnavailable('Нет связи с музыкальной библиотекой') }
    const reply = record(raw)
    if (reply.status === 'failed' && record(reply.error).code === 40) {
      throw new LibraryUnavailable('Библиотека отклонила подключение')
    }
    check(reply.status === 'ok')
    return record(reply[field])
  }
  const songs = new Map<string, ReturnType<typeof localSong>>()
  function add(value: unknown) {
    const song = localSong(value)
    const previous = songs.get(song.id)
    check(!previous || JSON.stringify(previous) === JSON.stringify(song))
    songs.set(song.id, song)
    return song.id
  }
  const starred = (await request('getStarred2', 'starred2')).song ?? []
  check(Array.isArray(starred))
  const localLikes = starred.map(add)
  const lists = (await request('getPlaylists', 'playlists')).playlist ?? []
  check(Array.isArray(lists))
  const playlists = []
  for (const item of lists) {
    const id = identifier(record(item).id)
    const { name, id: actual, songCount, entry = [] } = await request('getPlaylist', 'playlist', id)
    check(actual === id && typeof name === 'string' && name.trim() && Array.isArray(entry))
    check(entry.length === songCount && songCount === item.songCount)
    playlists.push({ id, name, localIds: entry.map(add) })
  }
  check(new Set(playlists.map(p => p.id)).size === playlists.length)
  return { localLikes, localSongs: [...songs.values()], playlists }
}

async function readBase(store: Pick<Storage, 'getItem'>, readHub: ReadHub) {
  const web = snapshotWebProfile(store)
  const raw = await readHub()
  const { events, history, searches, dislikes, playlists } = record(JSON.parse(raw))
  check(Array.isArray(playlists) && [events, history, searches, dislikes].every(Array.isArray))
  check(new Set(playlists.map(p => identifier(record(p).id))).size === playlists.length)
  return { web, expectedHub: raw, hub: { events, history, searches, dislikes, playlists } }
}

// The hub may serialize object fields in a different order on the second read.
// Keep arrays ordered: playlist positions and history are part of the snapshot.
function sameSnapshot(first: string, second: string) {
  if (first === second) return true
  const canonical = (raw: string) => JSON.stringify(JSON.parse(raw), (_, value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
  })
  return canonical(first) === canonical(second)
}

async function completeProfile(store: Pick<Storage, 'getItem'>, nd: ReadNd, readHub: ReadHub, base: Awaited<ReturnType<typeof readBase>>) {
  const { web, expectedHub: raw, hub: { events, history, searches, dislikes, playlists } } = base
  const library = await readLibrary(nd)
  // Recheck independent stores before publication; a failed read is not an empty backup.
  if (JSON.stringify(library) !== JSON.stringify(await readLibrary(nd)) || !sameSnapshot(raw, await readHub())
    || JSON.stringify(web) !== JSON.stringify(snapshotWebProfile(store))) {
    throw new Error('Профиль изменился во время копирования. Повторите попытку.')
  }
  const merged = new Map(playlists.map(p => [identifier(record(p).id), p]))
  for (const list of library.playlists) {
    merged.set(list.id, { ...(merged.get(list.id) ?? { tracks: [] }), ...list })
  }
  return { web, expectedHub: raw, hub: { events, history, searches, dislikes, ...library, playlists: [...merged.values()] } }
}

export async function collectProfile(store: Pick<Storage, 'getItem'>, nd: ReadNd, readHub: ReadHub) {
  return completeProfile(store, nd, readHub, await readBase(store, readHub))
}

// Only an update may omit Navidrome. Never represent missing likes as an empty list.
export async function collectUpdateProfile(store: Pick<Storage, 'getItem'>, nd: ReadNd, readHub: ReadHub) {
  const base = await readBase(store, readHub)
  try { return await completeProfile(store, nd, readHub, base) }
  catch (error) { if (!(error instanceof LibraryUnavailable)) throw error }
  if (!sameSnapshot(base.expectedHub, await readHub()) || JSON.stringify(base.web) !== JSON.stringify(snapshotWebProfile(store))) {
    throw new Error('Профиль изменился во время копирования. Повторите попытку.')
  }
  return { ...base, hub: { ...base.hub, libraryUnavailable: true as const } }
}
