import { normWords, type HubMedia } from '../api'

type LyricsHit = { artistName: string; trackName: string; plainLyrics?: string; syncedLyrics?: string }
type Lookup = (artist: string, title: string) => Promise<LyricsHit[]>

// YouTube часто отдаёт название вместе с артистом, а вместо артиста — канал.
function candidate(row: HubMedia) {
  const raw = row.title.trim()
  const parts = raw.match(/^(.+?)\s*[«“"](.+?)[»”"]/) || raw.match(/^(.+?)\s+[-–—]\s+(.+)$/)
  const artist = (parts?.[1] || row.artist || '').replace(/\s*-\s*Topic$/i, '').trim()
  const title = (parts?.[2] || raw).replace(/\s*[([](?:official|lyrics|текст|клип|видео|audio|\d{4}).*$/i, '').trim()
  return { artist, title, row }
}

export async function phraseResults(q: string, rows: HubMedia[], videos: HubMedia[], lookup: Lookup, active: () => boolean) {
  const phrase = normWords(q)
  if (phrase.split(' ').length < 3 || phrase.length < 10 || phrase.length > 200) return []
  const seen = new Set<string>()
  const picks = [...videos.slice(0, 4), ...rows.slice(0, 2)].map(candidate).filter(({ artist, title }) => {
    const key = normWords(artist + ' ' + title)
    if (!artist || !title || seen.has(key)) return false
    seen.add(key)
    return true
  })
  const found: HubMedia[] = []
  for (let i = 0; i < picks.length && active(); i += 2) {
    await Promise.all(picks.slice(i, i + 2).map(async ({ artist, title, row }) => {
      try {
        const hits = await lookup(artist, title)
        const hit = hits.find(h => {
          if (normWords(h.trackName) !== normWords(title) || normWords(h.artistName) !== normWords(artist)) return false
          const text = (h.plainLyrics || h.syncedLyrics || '').replace(/[[<]\d+:\d+(?:[.:]\d+)?[\]>]/g, ' ')
          return (' ' + normWords(text) + ' ').includes(' ' + phrase + ' ')
        })
        if (!hit) return
        const existing = rows.find(r => normWords(r.title) === normWords(title) && normWords(r.artist) === normWords(artist))
        found.push(existing || { ...row, artist: hit.artistName, title: hit.trackName })
      } catch { /* Сбой LRCLIB не должен убирать обычные результаты. */ }
    }))
    if (found.length) break
  }
  return found
}
