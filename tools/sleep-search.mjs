import { sleepCandidate } from './stations-spec.mjs'
import { dropExcluded } from './wave-exclude.mjs'

const queries = ['Ambient', 'Sleep Music', 'Soft Piano', 'Meditation']
const norm = s => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const key = t => norm(t.artist) + '|' + norm(t.title)

function safe(t) {
  return t.source === 'itunes' && /^itunes:[1-9]\d*$/.test(t.id) && t.explicit === 0 &&
    /^https:\/\/audio-ssl\.itunes\.apple\.com\//i.test(t.preview) && t.duration >= 60 &&
    t.album?.trim() && sleepCandidate(t, [t.genre]) &&
    /sleep|calm|relax|ambient|meditat|lullaby|soft piano|quiet|sooth|peaceful/i.test(t.album + ' ' + t.artist) &&
    !/beats?|workout|party|electro|power|epic|fight|horror|nightmare|dark|thunder|noise|alarm|guitar|rap\b|hip.hop|radio edit|sped up/i.test([t.title,t.artist,t.album].join(' '))
}

function sleepPool(search, timeout, queries) {
  let pending, expires = 0, cache = []
  async function load() {
    const groups = await Promise.all(queries.map(async q => {
      let timer
      try {
        const list = await Promise.race([search(q, 200), new Promise(resolve => { timer = setTimeout(() => resolve([]), timeout) })])
        return list.filter(t => t?.title?.trim() && t.artist?.trim())
      } catch { return [] } finally { clearTimeout(timer) }
    }))
    const rejected = new Set(groups.flat().filter(t => !safe(t)).map(key))
    const ids = new Set(), artists = new Map()
    for (let i = 0; i < Math.max(...groups.map(g => g.length)); i++) {
      for (const group of groups) {
        const t = group[i]
        if (!t || rejected.has(key(t)) || ids.has(t.id)) continue
        ids.add(t.id)
        rejected.add(key(t))
        const artist = norm(t.artist)
        if (!artists.has(artist)) artists.set(artist, [])
        artists.get(artist).push(t)
      }
    }
    cache = []
    for (let i = 0; i < 3; i++) for (const tracks of artists.values()) if (tracks[i]) cache.push(tracks[i])
    expires = Date.now() + (cache.length ? 900000 : 30000)
    return cache
  }
  return () => Date.now() < expires ? cache : (pending ??= load().catch(() => []).finally(() => { pending = null }))
}

export function sleepSearch(search, timeout = 3500) {
  const primary = sleepPool(search, timeout, queries)
  const reserve = sleepPool(search, timeout, ['Deep Sleep', 'Calm Sleep', 'Relaxing Piano', 'Ambient Sleep'])
  return async excluded => {
    const rows = dropExcluded(await primary(), excluded)
    if (rows.length || !excluded?.size) return rows
    return dropExcluded(await reserve(), excluded)
  }
}
