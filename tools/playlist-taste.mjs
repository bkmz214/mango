import { centerVector, profileCosine } from './vector-cache.mjs'
import { normalizeKey } from './catalog.mjs'
import { affinityMap, artistKeyOf } from './artist-affinity.mjs'

const clean = s => String(s || '').normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim()
const separator = /,|;|\s+(?:feat\.?|ft\.?|featuring)\s+/
const names = s => [...new Set(clean(s).split(separator).map(clean).filter(Boolean))].sort()
// Keep title qualifiers: a remix is not the original recording.
const key = t => JSON.stringify([names(t.artist),clean(t.title)])
export { key as playlistTrackKey }

/**
 * Плейлист может стать осью вкуса, только если векторами покрыта заметная
 * его часть. Иначе 3% коллекции выдают себя за весь музыкальный вкус.
 */
export function collectionTrusted(collection, evidence = 0) {
  const matched = Number(collection?.matched) || 0
  const total = Number(collection?.total) || 0
  return matched >= 8 && total > 0 && matched >= Math.ceil(total * 0.1) && matched >= 2 * (Number(evidence) || 0)
}

const hasLocalRecording = song => song?.id && song.size !== 0 && song.artist?.trim() && song.title?.trim()

export function uniqueLocalSongs(songs) {
  const unique = new Map()
  for (const song of songs) {
    if (!hasLocalRecording(song)) continue
    const k = key(song)
    unique.set(k, unique.has(k) ? null : song)
  }
  return unique
}

// Один голос на исполнителя, разделённый между его жанрами. Число альбомов не даёт лишних голосов.
function genreSupport(meta, credits, missing) {
  const genres = new Map(), support = new Map()
  meta.forEach((row,i) => {
    const genre = clean(row.genre)
    if (!genre || genre === 'unknown' || genre === 'other') return
    for (const a of credits[i]) {
      if (!genres.has(a)) genres.set(a,new Set())
      genres.get(a).add(genre)
    }
  })
  const baseline = new Map()
  let voters = 0
  for (const [artist,set] of genres) {
    const vote = missing.has(artist)
    if (vote) voters++
    for (const genre of set) {
      baseline.set(genre,(baseline.get(genre) || 0) + 1/set.size)
      if (vote) support.set(genre,(support.get(genre) || 0) + 1/set.size)
    }
  }
  // Учитываем только превышение над обычной долей жанра в каталоге.
  for (const [genre,n] of support) {
    const excess = n/voters - baseline.get(genre)/genres.size
    support.set(genre,n < 2 ? 0 : Math.max(0,excess))
  }
  return support
}

export function playlistTaste(playlists, m, library = {}, seeds = {}, songs = [], graph = null) {
  const missing = new Set(), discoveries = new Map()
  const seen = new Set(), covered = new Set(), artists = new Map()
  const bonus = new Float32Array(m.count)
  const axis = new Float64Array(m.dim)
  const anchors = new Map()
  const index = new Map(), local = new Map()
  function add(map,t,value) {
    const k = key(t)
    const prev = map.get(k)
    if (map === local && prev && prev.every((x,i) => x === value[i])) return
    map.set(k,map.has(k) ? null : value)
  }
  m.meta.forEach((t,i) => add(index,t,i))
  const valid = v => Array.isArray(v) && v.length === m.dim && v.every(Number.isFinite) && v.some(x=>x!==0)
  const collaborations = new Map()
  for (const [id,t] of Object.entries(library)) {
    if (!t?.artist || !t.title || !valid(t.vec)) continue
    // Ключ полного состава не должен одновременно подтверждать сольную версию.
    if (id.includes('|') && !id.includes(':')) {
      const artist = normalizeKey(t.artist,t.title).split('|')[0]
      if (artist && id.startsWith(artist + ' ')) {
        collaborations.set(id,t)
        continue
      }
    }
    add(local,t,t.vec)
  }
  // Противоречивые старые копии разрешает только единственный актуальный файл.
  for (const [k,song] of uniqueLocalSongs(songs)) {
    if (!song || local.get(k) !== null) continue
    const entry = library[song.id]
    if (entry && key(entry) === k && valid(entry.vec)) local.set(k,entry.vec)
  }
  // В старом кэше полный состав бывает только в ключе, а в тегах — один артист.
  // Не доверяем ключу, если нормализация склеила разные записи из плейлистов.
  const aliases = new Map()
  for (const pl of playlists) {
    if (!Array.isArray(pl?.tracks)) continue
    for (const t of pl.tracks) {
      if (!t?.artist || !t.title) continue
      const id = normalizeKey(t.artist,t.title)
      if (!collaborations.has(id)) continue
      const k = key(t)
      if (aliases.has(id) && aliases.get(id) !== k) aliases.set(id,null)
      else aliases.set(id,k)
    }
  }
  let lists = 0
  for (const pl of playlists) {
    if (!Array.isArray(pl?.tracks)) continue
    const tracks = new Map()
    for (const t of pl.tracks) if (t?.artist && clean(t.title) && names(t.artist).length) tracks.set(key(t),t)
    if (!tracks.size) continue
    lists++
    const counts = new Map(), vectors = []
    for (const [k,t] of tracks) {
      seen.add(k)
      const credits = names(t.artist)
      for (const a of credits) counts.set(a,(counts.get(a)||0)+1/credits.length)
      const i = index.get(k)
      let vec
      if (i != null && m.invNorms[i]) vec = m.mat.subarray(i*m.dim,(i+1)*m.dim)
      else if (!index.has(k)) {
        const id = normalizeKey(t.artist,t.title)
        const entry = collaborations.get(id)
        let raw = seeds[id]?.vec
        if (entry && credits.length > 1 && aliases.get(id) === k &&
            clean(entry.title) === clean(t.title) && clean(entry.artist) === clean(t.artist).split(separator)[0].trim()) {
          raw = entry.vec
        }
        if (local.has(k)) raw = local.get(k)
        if (valid(raw)) vec = centerVector(m,raw)
      }
      if (vec) { covered.add(k); vectors.push([vec,credits,k,t]) }
      else for (const a of credits) missing.add(a)
    }
    // Sublinear influence: importing a long list is not a thousand likes.
    for (const [a,n] of counts) artists.set(a,Math.max(artists.get(a)||0,Math.min(1,Math.sqrt(n)/2)))
    for (const [v,credits,k,t] of vectors) {
      const weight = 1 / Math.sqrt(Math.max(1,...credits.map(a=>counts.get(a))))
      if (!anchors.has(k)) anchors.set(k,{vec:v,weight,decay:1,artist:t.artist,title:t.title})
      const scale = 1 / Math.sqrt(vectors.length * Math.max(1,...credits.map(a=>counts.get(a))))
      for (let j=0;j<m.dim;j++) axis[j] += v[j]*scale
    }
  }
  const similarity = profileCosine(m,axis)
  const confidence = Math.min(1, Math.sqrt(covered.size/12))
  const libraryArtists = new Map()
  for (const song of songs) {
    if (!hasLocalRecording(song)) continue
    const credits = names(song.artist)
    for (const a of credits) {
      // One small vote per credited artist, not per file or duplicate copy.
      libraryArtists.set(a, Math.max(libraryArtists.get(a) || 0, .5 / Math.sqrt(credits.length)))
    }
  }
  const libraryBonus = libraryArtists.size ? new Float32Array(m.count) : null
  if (lists || libraryBonus) {
    const credits = m.meta.map(t => names(t.artist))
    const genres = missing.size ? genreSupport(m.meta,credits,missing) : new Map()
    const related = graph && missing.size ? affinityMap(graph,[...missing]) : new Map()
    m.meta.forEach((t,i) => {
      const artist = Math.max(0,...credits[i].map(a=>artists.get(a)||0))
      if (libraryBonus) {
        const weight = Math.max(0,...credits[i].map(a=>libraryArtists.get(a)||0))
        libraryBonus[i] = .035 * Math.max(0, weight - artist)
      }
      const neighbor = !artist && related.size ? Math.max(0,...credits[i].map(a=>related.get(artistKeyOf(a))||0)) : 0
      const genre = genres.get(clean(t.genre)) || 0
      // Метаданные не складываются с прямым совпадением артиста и не подменяют звук.
      bonus[i] = .035*artist + .065*confidence*Math.max(0,similarity(i))
      const extra = Math.max(.012*neighbor, .006*genre)
      if (!artist && extra > 0) {
        discoveries.set(i,{key:key(t),original:bonus[i]})
        bonus[i] += extra
      }
    })
  }
  return {lists,total:seen.size,matched:covered.size,artists:artists.size,bonus,libraryBonus,discoveries,axis,anchors:[...anchors.values()],recordings:seen}
}

// История меняется чаще, чем профиль плейлистов. Не меняем общий кэш.
export function discoveryBonus(taste,m,events,includeLibrary = false) {
  const local = includeLibrary && taste?.libraryBonus
  if (!local && !taste?.discoveries.size) return taste?.bonus
  const heard = new Set(), ids = new Set()
  for (const e of events) {
    if (e.preview || e.technical) continue
    if (e.artist && e.title) heard.add(key(e))
    if (e.catalogId) ids.add(Number(e.catalogId))
    if (e.key?.startsWith?.('cat:')) ids.add(Number(e.key.slice(4)))
  }
  const bonus = taste.bonus.slice()
  for (const [i,item] of taste.discoveries) {
    if (local?.[i] || heard.has(item.key) || ids.has(m.meta[i].id)) bonus[i] = item.original
  }
  if (local) for (let i=0; i<bonus.length; i++) bonus[i] += local[i]
  return bonus
}

export function cachedPlaylistTaste() {
  let last
  const read = (matrix, library, seeds, stamp, load, songs, graph) => {
    if (last?.matrix === matrix && last.library === library && last.stamp === stamp && last.songs === songs && last.graph === graph) return last.result
    const result = playlistTaste(load(),matrix,library,seeds,songs,graph)
    last = {matrix,library,stamp,songs,graph,result}
    return result
  }
  read.invalidate = () => { last = null }
  return read
}
