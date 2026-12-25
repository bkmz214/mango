type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
type List = { id: string, name: string, localIds: string[] }
export type PlaylistLibrary = {
  // Only confirmed absence is undefined. Transport and incomplete responses must throw.
  read(id: string): Promise<List | undefined>
  remove(id: string): Promise<void>
}
const key = 'mango.restore.playlists.v1'
const validId = (value: unknown) => typeof value === 'string' && /^[\w-]{1,128}$/.test(value)

function validate(rows: List[]) {
  if (!Array.isArray(rows) || !rows.every(row => validId(row?.id) && typeof row.name === 'string' &&
      row.name.trim() && Array.isArray(row.localIds) && row.localIds.every(validId)) ||
      new Set(rows.map(row => row.id)).size !== rows.length) {
    throw Error('Не удалось проверить журнал плейлистов')
  }
  return rows
}

export function stagedLists(store: Store): List[] {
  const value = store.getItem(key)
  return value === null ? [] : validate(JSON.parse(value))
}

export function stageList(store: Store, list: List) {
  const rows = validate([...stagedLists(store), list])
  store.setItem(key, JSON.stringify(rows))
}

export function commitStagedLists(store: Store) {
  store.removeItem(key)
}

export async function rollbackStagedLists(store: Store, library: PlaylistLibrary) {
  const initial = store.getItem(key)
  for (const list of stagedLists(store).reverse()) {
    const current = await library.read(list.id)
    if (current === undefined) continue
    if (store.getItem(key) !== initial || current.id !== list.id || current.name !== list.name ||
        JSON.stringify(current.localIds) !== JSON.stringify(list.localIds)) {
      throw Error('Плейлист изменился, автоматическое удаление отменено')
    }
    await library.remove(list.id)
    if (await library.read(list.id) !== undefined) throw Error('Navidrome не подтвердил удаление плейлиста')
  }
  if (store.getItem(key) !== initial) throw Error('Журнал плейлистов изменился')
  store.removeItem(key)
}

export function playlistLibrary(nd: typeof import('../api').nd): PlaylistLibrary {
  return {
    async read(id) {
      const result = await nd('getPlaylist', { id })
      if (result?.status === 'failed' && result.error?.code === 70) return undefined
      const p = result?.playlist
      const entries = p?.entry === undefined ? [] : p.entry
      if (result?.status !== 'ok' || p?.id !== id || !Array.isArray(entries) || p.songCount !== entries.length) {
        throw Error('Не удалось проверить плейлист Navidrome')
      }
      return validate([{ id, name: p.name, localIds: entries.map(track => track?.id) }])[0]
    },
    async remove(id) {
      const result = await nd('deletePlaylist', { id })
      if (result?.status !== 'ok') throw Error('Не удалось удалить временный плейлист')
    },
  }
}
