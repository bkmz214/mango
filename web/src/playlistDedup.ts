/** Нормализованный ключ «исполнитель + название» для поиска повторов при ручном добавлении в плейлист. */
export function plTrackKey(artist?: string, title?: string): string {
  return [artist || '', title || '']
    .map((x) => x.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' '))
    .join('\u0001')
}

/**
 * Ищет уже лежащий в плейлисте трек: по id (с учётом префикса cat: на обеих сторонах)
 * или по паре «исполнитель + название», если она у обоих известна.
 * Разные версии с разными названиями (sped up / slowed) остаются разными записями.
 */
export function findExistingTrack<T extends { id: string | number; artist?: string; title?: string }>(
  list: T[],
  item: { id?: string | number; artist?: string; title?: string },
): T | null {
  const rawId = String(item.id || '')
  const bareId = rawId.replace(/^cat:/, '')
  const key = item.artist?.trim() && item.title?.trim() ? plTrackKey(item.artist, item.title) : ''
  for (const s of list) {
    const sid = String(s.id || '')
    if (rawId && (sid === rawId || sid === 'cat:' + rawId || (bareId && sid === bareId))) return s
    if (key && s.artist?.trim() && s.title?.trim() && plTrackKey(s.artist, s.title) === key) return s
  }
  return null
}
