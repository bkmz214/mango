import type { collectProfile, collectUpdateProfile } from './profileExport'
import { matchLocalSongs } from './profileMatch'
import { readProfileLibrary } from './profileLibrary'
import { beginWebRestore, pendingWebRestore, resumeWebRestore, syncLocalLikes, type LocalLikesStore } from './profileRecovery'
import { playlistLibrary, rollbackStagedLists, stagedLists, stageList } from './profilePlaylistStage'
import { createProfilePlaylist } from '../api'
import { snapshotWebProfile } from './webProfile'

type Profile = Awaited<ReturnType<typeof collectProfile>>
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
// JSON object order is irrelevant; array order (including repeated tracks) is not.
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, i) => same(item, b[i]))
  }
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every(key =>
    Object.prototype.hasOwnProperty.call(b, key) && same(Reflect.get(a, key), Reflect.get(b, key)))
}

export async function restoreProfile(store: Store, current: Profile, web: unknown, hub: Awaited<ReturnType<typeof collectUpdateProfile>>['hub'],
  grant: string, call: (path: string, body: string) => Promise<string>, local?: LocalLikesStore,
  catalog?: typeof import('../api').nd, imported?: ReadonlyMap<string, string>) {
  const unchanged = () => !pendingWebRestore(store) && same(current.web, snapshotWebProfile(store))
  if (!unchanged()) throw Error('Профиль изменился')
  const offline = 'libraryUnavailable' in hub && hub.libraryUnavailable === true
  if (offline && ('localSongs' in hub || 'localLikes' in hub || imported || hub.playlists.some(p => 'localIds' in p))) throw Error('Ошибка копии')
  const libraryData = offline ? current.hub : hub as Profile['hub']
  const destination = !offline && libraryData.localSongs.length && catalog
    ? await readProfileLibrary(catalog)
    : current.hub.localSongs
  const songs = offline ? new Map(destination.map(s => [s.id, s.id])) : matchLocalSongs(libraryData.localSongs, destination)
  if (imported) {
    const indexed = new Map(destination.map(row => [row.id, row]))
    for (const source of libraryData.localSongs) {
      const target = imported.get(source.id)
      if (!target) continue
      const row = indexed.get(target)
      if (!row || (songs.has(source.id) && songs.get(source.id) !== target) ||
          (source.duration != null && row.duration != null && source.duration !== row.duration) ||
          (source.musicBrainzId && row.musicBrainzId && source.musicBrainzId.toLowerCase() !== row.musicBrainzId.toLowerCase())) {
        throw Error('Запись в библиотеке не совпадает с импортированной')
      }
      songs.set(source.id, target)
    }
    if (new Set(songs.values()).size !== songs.size) throw Error('Неоднозначное сопоставление записей')
  }
  const lists = new Map<string, string>()
  if (stagedLists(store).length) throw Error('Проверьте предыдущий перенос плейлистов')
  const missing: { sourceId: string, name: string, localIds: string[] }[] = []
  const sourceIds = new Set<string>()
  const localPlaylists = current.hub.playlists.filter(p => Array.isArray(p.localIds))
  for (const source of hub.playlists) {
    if (typeof source.id !== 'string' || !source.id || sourceIds.has(source.id) ||
        typeof source.name !== 'string' || !source.name.trim()) throw Error('Ошибка плейлиста')
    sourceIds.add(source.id)
    if (offline) {
      const local = localPlaylists.find(p => p.id === source.id)
      if (source.order?.some((key: string) => key.startsWith('s:') && !local?.localIds.includes(key.slice(2)))) {
        throw Error('Локальный плейлист изменился')
      }
      lists.set(source.id, source.id)
    } else if (Array.isArray(source.localIds)) {
      const ids = source.localIds.map((key: string) => {
        const id = songs.get(key)
        if (!id) throw Error('Не найдена песня плейлиста')
        return id
      })
      const matches = localPlaylists.filter(p => p.name === source.name && same(p.localIds, ids))
      if (!matches.length && catalog && !localPlaylists.some(p => p.name === source.name)) {
        missing.push({ sourceId: source.id, name: source.name, localIds: ids })
        continue
      }
      if (matches.length !== 1) throw Error('Требуется перенос локальных плейлистов')
      lists.set(source.id, matches[0].id)
    } else {
      lists.set(source.id, crypto.randomUUID())
    }
  }
  if (new Set(lists.values()).size !== lists.size) {
    throw Error('Не удалось однозначно сопоставить плейлисты')
  }
  const before = [...current.hub.localLikes].sort()
  const after = libraryData.localLikes.map(key => {
    const id = songs.get(key)
    if (!id) throw Error('Требуется перенос локальной библиотеки')
    return id
  }).sort()
  if ((!offline && localPlaylists.length + missing.length !== hub.playlists.filter(p => Array.isArray(p.localIds)).length) ||
      new Set(after).size !== after.length || new Set(before).size !== before.length) {
    throw Error('Требуется перенос локальной библиотеки')
  }
  const likes = same(before, after) ? undefined : { before, after }
  const library = likes ? local ?? (await import('../api')).profileLikes : undefined
  if (library && !same(before, (await library.read()).sort())) throw Error('Избранное изменилось')
  const adapter = catalog && playlistLibrary(catalog)
  let id: string
  try {
    const occupied = new Set<string>([...current.hub.playlists.map(p => p.id), ...lists.values()])
    for (const { sourceId, name, localIds } of missing) {
      const newId = await createProfilePlaylist(name, localIds, occupied,
        created => stageList(store, { id: created, name, localIds }), catalog)
      occupied.add(newId)
      lists.set(sourceId, newId)
    }
    if (!unchanged()) throw Error('Профиль изменился')
    const result = JSON.parse(await call('/profile/begin', JSON.stringify({ grant, songs: [...songs], lists: [...lists] })))
    id = result?.id
    if (!id) throw Error('Hub не подтвердил подготовку')
  } catch (error) {
    if (adapter && missing.length) await rollbackStagedLists(store, adapter)
    throw error
  }
  const decide = async (action: string) => {
    const reply = JSON.parse(await call('/profile/' + action, JSON.stringify({ id })))
    if (reply?.id !== id || !['committed', 'rollback'].includes(reply.decision)) throw Error('Нет решения Hub')
    return reply.decision as 'committed' | 'rollback'
  }
  try {
    if (!unchanged()) throw Error('Профиль изменился')
    beginWebRestore(store, id, web, lists, songs, likes)
    if (likes && library) await syncLocalLikes(likes, 'after', library)
  } catch (error) {
    const decision = await decide('rollback')
    if (pendingWebRestore(store) === id || !pendingWebRestore(store)) {
      await resumeWebRestore(store, async () => JSON.stringify({ id, decision }), library, adapter)
    }
    throw error
  }
  // Never undo a committed transaction solely because the HTTP response was lost.
  const decision = await decide('commit').catch(() => decide('decision'))
  await resumeWebRestore(store, async () => JSON.stringify({ id, decision }), library, adapter)
  if (decision !== 'committed') throw Error('Замена отменена')
}
