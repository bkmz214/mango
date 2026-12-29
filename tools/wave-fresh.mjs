import { eventWeight, normStr, trackKey } from './rank.mjs'

const day = 86400000
const key = t => trackKey(t.artist, t.title)

// The catalog already ranks by sound. Only promote discoveries from its ranked tail.
export function freshWave(search) {
  const cache = new Map()
  let busy = false
  const offered = new Set()
  return (base, events, limit, clean, now = Date.now(), { rankedOnly = false } = {}) => {
    const head = base.slice(0, limit)
    if (head.length < 8 || !events.length) return head
    const scores = new Map(), heard = new Set(), names = new Map()
    let feedback = 0
    for (const e of events) {
      if (!e?.artist || e.preview) continue
      const artist = normStr(e.artist)
      const song = key(e)
      heard.add(song)
      if (offered.has(song)) {
        if (e.type === 'like' || e.type === 'finish') feedback++
        if (e.type === 'dislike' || (e.type === 'skip' && eventWeight(e) < 0)) feedback--
      }
      names.set(artist, e.artist)
      const weight = e.type === 'start' ? 0 : eventWeight(e)
      scores.set(artist, (scores.get(artist) || 0) + weight / (1 + Math.max(0, now - (Number(e.ts) || now)) / (30 * day)))
    }
    const favorites = [...scores.keys()].filter(a => scores.get(a) > 0).sort((a,b) => scores.get(b)-scores.get(a)).slice(0,8)
    if (!favorites.length) return head
    for (const [a, entry] of cache) if (entry.until <= now || !favorites.includes(a)) cache.delete(a)
    if (!rankedOnly && !busy) {
      const missing = favorites.filter(a => !cache.has(a))
      busy = true
      void (async () => {
        try {
          for (const a of missing) {
            try {
              const rows = await search(names.get(a), 60)
              cache.set(a, { rows, until: now + 3600000 })
            } catch { cache.set(a, { rows: [], until: now + 300000 }) }
          }
        } finally { busy = false }
      })()
    }
    const used = new Set(head.map(key))
    const discoveries = base.slice(limit).filter(t => !scores.has(normStr(t.artist)) && !used.has(key(t)))
    const today = Math.floor(now / day) * day
    const singles = rankedOnly ? [] : clean(favorites.flatMap(a => (cache.get(a)?.rows || []).filter(t => {
      if (!t.title || !t.preview || t.duration < 60 || normStr(t.artist) !== a || heard.has(key(t)) || used.has(key(t))) return false
      const date = Date.parse(t.releaseDate)
      return date <= now && date >= today - 29 * day && new Date(date).toISOString().slice(0,10) === t.releaseDate?.slice(0,10)
    }).sort((x,y) => Date.parse(y.releaseDate) - Date.parse(x.releaseDate))))
    const promoted = new Set()
    for (let i = 0; i < head.length; i++) {
      const slot = i % 20
      if (head[i].songId) continue
      if (slot === 7 || (slot === 17 && feedback >= 0) || (slot === 12 && feedback >= 2)) {
        const t = singles.find(x => !promoted.has(normStr(x.artist)))
        if (t) {
          head[i] = t
          promoted.add(normStr(t.artist))
          if (offered.size >= 200) offered.delete(offered.values().next().value)
          offered.add(key(t))
        }
      } else if ([3, 9, 13, 19].includes(slot) && scores.has(normStr(head[i].artist))) {
        const t = discoveries.find(x => !used.has(key(x)) && !promoted.has(normStr(x.artist)))
        if (t) { head[i] = t; used.add(key(t)); promoted.add(normStr(t.artist)) }
      }
    }
    return head
  }
}
