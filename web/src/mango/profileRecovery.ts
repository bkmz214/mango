import { commitStagedLists, rollbackStagedLists, stagedLists, type PlaylistLibrary } from './profilePlaylistStage'
import { profileKeys } from './profileSettings'
import { replaceWebProfile } from './webProfile'

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const journalKey = 'mango.restore.v1'
const validId = (id: unknown): id is string => typeof id === 'string'
  && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id)

export type LocalLikesChange = { before: string[], after: string[] }
export type LocalLikesStore = {
  read: () => Promise<string[]>
  set: (id: string, liked: boolean) => Promise<void>
}

function validLikes(ids: unknown): ids is string[] {
  return Array.isArray(ids) && ids.every(id => typeof id === 'string' && id.trim().length > 0)
    && new Set(ids).size === ids.length
}

function checkLikes(change: LocalLikesChange | undefined) {
  if (change !== undefined && (!validLikes(change?.before) || !validLikes(change?.after))) {
    throw Error('Не удалось проверить журнал локальных лайков')
  }
  return change
}

// Retry only changes owned by this operation. Unrelated likes may have changed since the crash.
export async function syncLocalLikes(change: LocalLikesChange, target: 'before' | 'after', local: LocalLikesStore) {
  checkLikes(change)
  const desired = new Set(change[target])
  const other = new Set(change[target === 'before' ? 'after' : 'before'])
  const additions = [...desired].filter(id => !other.has(id))
  const removals = [...other].filter(id => !desired.has(id))
  const read = async () => {
    const ids = await local.read()
    if (!validLikes(ids)) throw Error('Не удалось проверить локальные лайки')
    return new Set(ids)
  }
  let current = await read()
  const missing = additions.filter(id => !current.has(id))
  for (const id of missing) await local.set(id, true)
  if (missing.length) current = await read()
  // A successful response does not guarantee that Navidrome persisted the star.
  if (additions.some(id => !current.has(id))) throw Error('Navidrome не подтвердил добавление лайков')
  const obsolete = removals.filter(id => current.has(id))
  for (const id of obsolete) await local.set(id, false)
  if (obsolete.length) current = await read()
  if (additions.some(id => !current.has(id)) || removals.some(id => current.has(id))) {
    throw Error('Navidrome не подтвердил изменение лайков')
  }
}

function readJournal(store: Store) {
  const raw = store.getItem(journalKey)
  if (raw === null) return null
  const journal = JSON.parse(raw)
  const previous = journal?.previous
  if (!validId(journal?.id) || !previous || typeof previous !== 'object' || Array.isArray(previous)
    || Object.keys(previous).length !== profileKeys.length
    || !profileKeys.every(key => previous[key] === null || typeof previous[key] === 'string')) {
    throw new Error('Не удалось проверить журнал восстановления Mango')
  }
  return { id: journal.id as string, previous: previous as Record<string, string | null>, likes: checkLikes(journal.likes) }
}

export function pendingWebRestore(store: Store) {
  return readJournal(store)?.id ?? null
}

export async function resumeWebRestore(store: Store, call: (path: string, body: string) => Promise<string>,
  local?: LocalLikesStore, lists?: PlaylistLibrary) {
  const journal = readJournal(store)
  const id = journal?.id
  const undoLists = async () => {
    if (!stagedLists(store).length) return
    if (!lists) throw Error('Для возврата плейлистов нужен Navidrome')
    await rollbackStagedLists(store, lists)
  }
  if (!id) return undoLists()
  const reply = JSON.parse(await call('/profile/decision', JSON.stringify({ id })))
  if (reply?.id !== id || !['rollback', 'committed'].includes(reply.decision)) {
    throw new Error('Нет подтверждения восстановления')
  }
  if (reply.decision === 'rollback') await undoLists()
  else if (stagedLists(store).length) commitStagedLists(store)
  if (journal.likes && reply.decision === 'rollback') {
    const likesStore = local ?? (await import('../api')).profileLikes
    await syncLocalLikes(journal.likes, 'before', likesStore)
    finishWebRestore(store, id, 'rollback')
    return
  }
  recoverWebRestore(store, id, reply.decision)
}

export function recoverWebRestore(store: Store, id: string, decision: 'rollback' | 'committed') {
  if (decision === 'rollback' && readJournal(store)?.likes) throw Error('Сначала верните локальные лайки')
  finishWebRestore(store, id, decision)
}

function finishWebRestore(store: Store, id: string, decision: 'rollback' | 'committed') {
  const journal = readJournal(store)
  if (!journal || journal.id !== id || (decision !== 'rollback' && decision !== 'committed')) {
    throw new Error('Не удалось подтвердить состояние восстановления')
  }
  if (decision === 'rollback') {
    // Keep the journal through the last write: a second interruption is retryable.
    for (const key of profileKeys) store.removeItem(key)
    for (const key of profileKeys) {
      const value = journal.previous[key]
      if (value !== null) store.setItem(key, value)
    }
  }
  store.removeItem(journalKey)
}

export function beginWebRestore(store: Store, id: string, profile: unknown,
  playlists?: ReadonlyMap<string, string>, songs?: ReadonlyMap<string, string>, likes?: LocalLikesChange) {
  if (!validId(id) || pendingWebRestore(store)) throw new Error('Проверьте предыдущую операцию восстановления')
  const previous = Object.fromEntries(profileKeys.map(key => [key, store.getItem(key)]))
  store.setItem(journalKey, JSON.stringify({ id, previous, likes: checkLikes(likes) }))
  try {
    replaceWebProfile(store, profile, playlists, songs)
  } catch (error) {
    if (profileKeys.every(key => store.getItem(key) === previous[key])) store.removeItem(journalKey)
    throw error
  }
}
