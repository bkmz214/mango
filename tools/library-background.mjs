import { playlistTrackKey, uniqueLocalSongs } from './playlist-taste.mjs'

// Один запуск из общего планировщика, без собственной очереди запросов к MuQ.
export function backgroundLibrary() {
  const retry = new Map()
  return async function tick({ songs, playlists, library, warming, dim, busy, embed, save }) {
    if (!dim || warming.size || busy()) return
    const now = Date.now()
    for (const [id,until] of retry) if (until <= now) retry.delete(id)
    const unique = uniqueLocalSongs(songs)
    const wanted = new Set()
    for (const pl of playlists) if (Array.isArray(pl?.tracks)) {
      for (const t of pl.tracks) if (t?.artist && t.title) wanted.add(playlistTrackKey(t))
    }
    let next
    for (const [key,song] of unique) {
      if (!song || library[song.id] || retry.has(song.id)) continue
      if (wanted.has(key)) { next = song; break }
      next ??= song
    }
    if (!next) return
    const {id,artist,title} = next
    warming.add(id)
    try {
      const vec = Array.from(await embed(id))
      if (vec.length !== dim || !vec.every(Number.isFinite) || !vec.some(Boolean)) throw Error('invalid vector')
      if (!library[id]) {
        library[id] = {vec,artist,title}
        save()
      }
    } catch {
      // Не повторять один повреждённый файл каждую минуту.
      retry.set(id, Date.now() + 30 * 60000)
    } finally {
      warming.delete(id)
    }
  }
}
