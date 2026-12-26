// Запись пула своих треков Яндекса для станций.
// Отдельный модуль без I/O — легко покрывается unit-тестом.

/**
 * Готовит запись пула из трека `ymPlaylistTracks`.
 * Возвращает null для снятых правообладателем записей (у них duration=0 и нет обложки —
 * проверено /stream-url: отвечают unavailable «эта запись недоступна»), битых id и коротышей <30 с.
 */
export function ymPoolTrackFromRaw(raw, listTitle) {
  if (!raw || typeof raw !== 'object') return null
  const num = String(raw.id ?? '').replace(/^ym:/, '').split(':')[0]
  if (!/^\d+$/.test(num) || !raw.artist || !raw.title) return null
  const duration = Number(raw.duration) || 0
  const cover = typeof raw.cover === 'string' ? raw.cover.trim() : ''
  if (raw.available === false || raw.unavailable === true) return null
  if (!(duration >= 30) || !cover) return null
  const artist = String(raw.artist).trim()
  const title = String(raw.title).trim()
  if (!artist || !title) return null
  const rawYear = Number(raw.year) || 0
  const year = rawYear >= 1900 && rawYear <= 2100 ? rawYear : 0
  return {
    id: 'ym:' + num,
    ymId: num,
    artist,
    title,
    album: String(raw.album || ''),
    cover,
    duration,
    year,
    source: 'ym',
    lists: listTitle ? [String(listTitle)] : [],
  }
}
