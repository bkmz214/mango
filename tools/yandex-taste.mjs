// Импорт вкусовых сигналов из Яндекса: история прослушиваний, любимые
// артисты/альбомы и дизлайки. Это НЕ журнал прослушиваний Mango: сигналы
// лежат отдельно, имеют свои веса и не попадают в сессию/скип-фильтры.
import fs from 'node:fs'
import path from 'node:path'
import { trackKey } from './rank.mjs'
import { artistGroupKey } from './artist-affinity.mjs'

export const YANDEX_TASTE_VERSION = 1
const YM_API = 'https://api.music.yandex.net'
const DAY = 24 * 60 * 60 * 1000

const clean = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim()
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0)

function trackTitle(fm) {
  const title = clean(fm && fm.title)
  const version = clean(fm && fm.version)
  if (!title) return ''
  if (!version || title.toLowerCase().endsWith(`(${version.toLowerCase()})`)) return title
  return `${title} (${version})`
}

function trackArtists(fm) {
  return (Array.isArray(fm && fm.artists) ? fm.artists : [])
    .map((a) => clean(a && a.name))
    .filter(Boolean)
    .join(', ')
}

function historyDateTs(date) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean(date))
  if (!m) return 0
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12)
  return Number.isFinite(t) ? t : 0
}

function resultOf(payload) {
  return payload && typeof payload === 'object' && 'result' in payload ? payload.result : payload
}

export function emptyYandexTaste() {
  return {
    v: YANDEX_TASTE_VERSION,
    fetchedAt: 0,
    history: [],
    likedArtists: [],
    likedAlbums: [],
    likedAlbumsTotal: 0,
    dislikedArtists: [],
  }
}

/** Список треков, для которых в истории нет fullModel (их клиент добирает POST-ом). */
export function yandexHistoryMissingIds(payload) {
  const result = resultOf(payload) || {}
  const ids = []
  const seen = new Set()
  for (const tab of result.historyTabs || []) {
    for (const item of tab && tab.items || []) {
      for (const row of item && item.tracks || []) {
        if (row && row.type && row.type !== 'track') continue
        const data = row && row.data || {}
        if (data.fullModel) continue
        const id = clean(data.itemId && data.itemId.trackId)
        if (id && !seen.has(id)) { seen.add(id); ids.push(id) }
      }
    }
  }
  return ids
}

export function parseYandexHistory(payload, resolvedModels = null) {
  const result = resultOf(payload) || {}
  const resolved = resolvedModels instanceof Map ? resolvedModels : new Map(Object.entries(resolvedModels || {}))
  const out = []
  const seen = new Set()
  for (const tab of result.historyTabs || []) {
    const date = clean(tab && tab.date)
    const ts = historyDateTs(date)
    for (const item of tab && tab.items || []) {
      for (const row of item && item.tracks || []) {
        if (row && row.type && row.type !== 'track') continue
        const data = row && row.data || {}
        const rawId = clean(data.itemId && data.itemId.trackId)
        const fm = data.fullModel || resolved.get(rawId)
        if (!fm || !clean(fm.title)) continue
        const id = clean(fm.id || fm.realId || rawId)
        const artist = trackArtists(fm)
        const title = trackTitle(fm)
        if (!id || !artist || !title) continue
        const key = `${id}|${date}`
        if (seen.has(key)) continue
        seen.add(key)
        out.push({
          id,
          artist,
          title,
          album: clean((fm.albums && fm.albums[0] && fm.albums[0].title) || ''),
          duration: Math.round(num(fm.durationMs) / 1000),
          date,
          ts,
          context: clean(item && item.context && item.context.type),
          available: fm.available !== false && !fm.error,
        })
      }
    }
  }
  return out
}

export function parseLikedArtists(payload) {
  const result = resultOf(payload) || {}
  const list = Array.isArray(result.artists) ? result.artists : (Array.isArray(result) ? result : [])
  const out = []
  const seen = new Set()
  for (const a of list) {
    const name = clean(a && a.name)
    if (!name || seen.has(name.toLowerCase())) continue
    seen.add(name.toLowerCase())
    out.push({ id: clean(a.id), name, genres: Array.isArray(a.genres) ? a.genres.map(clean).filter(Boolean) : [] })
  }
  return out
}

export function parseLikedAlbumRefs(payload) {
  const result = resultOf(payload) || {}
  const list = Array.isArray(result.albums) ? result.albums : (Array.isArray(result) ? result : [])
  return list.filter((a) => a && a.id != null).map((a) => ({ id: clean(a.id), timestamp: num(a.timestamp) }))
}

export function parseAlbumDetails(albumId, payload) {
  const al = resultOf(payload) || {}
  const raw = []
  const pushTrack = (t) => {
    if (!t || typeof t !== 'object') return
    if (Array.isArray(t)) { t.forEach(pushTrack); return }
    if (Array.isArray(t.tracks)) { t.tracks.forEach(pushTrack); return }
    if (t.artist || t.title) raw.push(t)
  }
  if (Array.isArray(al.volumes)) al.volumes.forEach(pushTrack)
  if (Array.isArray(al.tracks)) al.tracks.forEach(pushTrack)
  const tracks = []
  const seen = new Set()
  for (const t of raw) {
    const artist = trackArtists(t)
    const title = trackTitle(t)
    if (!artist || !title) continue
    const id = clean(t.id)
    const key = `${id}|${artist}|${title}`
    if (seen.has(key)) continue
    seen.add(key)
    tracks.push({ id, artist, title, album: clean(al.title), duration: Math.round(num(t.durationMs) / 1000) })
  }
  const artists = (Array.isArray(al.artists) ? al.artists : []).map((a) => clean(a && a.name)).filter(Boolean)
  if (!artists.length) {
    const counts = new Map()
    for (const t of tracks) {
      const name = clean(t.artist.split(',')[0])
      if (!name) continue
      const g = artistGroupKey(name)
      if (!g) continue
      const cur = counts.get(g) || { name, n: 0 }
      cur.n += 1
      counts.set(g, cur)
    }
    artists.push(...[...counts.values()].sort((a, b) => b.n - a.n).slice(0, 3).map((x) => x.name))
  }
  return {
    id: clean(albumId || al.id),
    title: clean(al.title),
    artists: [...new Set(artists)],
    year: num(al.year),
    genre: clean(al.genre),
    tracks,
  }
}

export function parseDislikedArtists(payload) {
  const result = resultOf(payload)
  const list = Array.isArray(result) ? result : (Array.isArray(result && result.artists) ? result.artists : [])
  const out = []
  const seen = new Set()
  for (const a of list) {
    const name = clean(a && a.name)
    if (!name || seen.has(name.toLowerCase())) continue
    seen.add(name.toLowerCase())
    out.push({ id: clean(a.id), name })
  }
  return out
}

function normalizeTaste(raw) {
  const s = raw && typeof raw === 'object' ? raw : {}
  const history = (Array.isArray(s.history) ? s.history : []).filter((h) => h && h.artist && h.title).slice(0, 500)
  const likedArtists = (Array.isArray(s.likedArtists) ? s.likedArtists : []).filter((a) => a && a.name).slice(0, 1000)
  const likedAlbums = (Array.isArray(s.likedAlbums) ? s.likedAlbums : []).filter((a) => a && a.id).slice(0, 100)
  const dislikedArtists = (Array.isArray(s.dislikedArtists) ? s.dislikedArtists : []).filter((a) => a && a.name).slice(0, 1000)
  const likedAlbumsTotal = Math.max(num(s.likedAlbumsTotal), likedAlbums.length)
  return {
    v: YANDEX_TASTE_VERSION,
    fetchedAt: num(s.fetchedAt),
    history: history.map((h) => ({
      id: clean(h.id), artist: clean(h.artist), title: clean(h.title), album: clean(h.album),
      duration: num(h.duration), date: clean(h.date), ts: num(h.ts), context: clean(h.context),
      available: h.available !== false,
    })),
    likedArtists: likedArtists.map((a) => ({ id: clean(a.id), name: clean(a.name), genres: Array.isArray(a.genres) ? a.genres.map(clean).filter(Boolean) : [] })),
    likedAlbums: likedAlbums.map((a) => ({
      id: clean(a.id), title: clean(a.title),
      artists: Array.isArray(a.artists) ? a.artists.map(clean).filter(Boolean) : [],
      year: num(a.year), genre: clean(a.genre), timestamp: num(a.timestamp),
      tracks: (Array.isArray(a.tracks) ? a.tracks : []).filter((t) => t && t.artist && t.title).map((t) => ({
        id: clean(t.id), artist: clean(t.artist), title: clean(t.title), album: clean(t.album), duration: num(t.duration),
      })),
    })),
    likedAlbumsTotal,
    dislikedArtists: dislikedArtists.map((a) => ({ id: clean(a.id), name: clean(a.name) })),
  }
}

export function yandexTasteStats(raw) {
  const s = normalizeTaste(raw)
  return {
    fetchedAt: s.fetchedAt,
    historyEntries: s.history.length,
    historyTracks: new Set(s.history.map((h) => h.id)).size,
    likedArtists: s.likedArtists.length,
    likedAlbums: s.likedAlbumsTotal,
    dislikedArtists: s.dislikedArtists.length,
  }
}

/**
 * Сигналы Яндекса → события профиля.
 *
 * История — намеренно слабее дослушивания в Mango (weightScale 0.4):
 * история знает «включил», но не знает, дослушал ли. Любимый артист —
 * artist-like событие (пустой title), вес раскладывается по его векторам в
 * collectEvents; любимый альбом — суммарный вес 1.0 на его артистов.
 * Время liked-событий сдвинуто на час назад, чтобы импорт не притворялся
 * текущей сессией; сессия и скип-фильтры читают только локальный журнал.
 */
export function buildYandexTasteEvents(raw, {
  now = Date.now(),
  historyWeight = 0.4,
  likedArtistWeight = 0.75,
  likedAlbumWeight = 1.0,
  dislikedArtistWeight = 1.0,
} = {}) {
  const s = normalizeTaste(raw)
  const out = []
  // Лайки/дизлайки Яндекса не несут времени в API. Якорим их к моменту
  // импорта (fetchedAt), иначе при каждом чтении они выглядели бы свежими
  // и не затухали бы вместе с остальной историей. Переимпорт обновляет якорь.
  const anchor = s.fetchedAt > 0 && s.fetchedAt <= now ? s.fetchedAt : now
  const likedTs = Math.max(0, anchor - 60 * 60 * 1000)
  for (const h of s.history) {
    const ts = h.ts > 0 && h.ts <= now ? h.ts : Math.max(0, now - 21 * DAY)
    out.push({
      type: 'finish', artist: h.artist, title: h.title, key: trackKey(h.artist, h.title),
      ts, weightScale: historyWeight, imported: 'yandex', history: true,
      ...(h.id && /^\d+$/.test(h.id) ? { ymId: h.id } : {}),
    })
  }
  for (const a of s.likedArtists) {
    out.push({
      type: 'like', artist: a.name, title: '', key: trackKey(a.name, ''),
      ts: likedTs, weightScale: likedArtistWeight, imported: 'yandex', scope: 'artist',
      ...(a.id ? { ymArtistId: a.id } : {}),
    })
  }
  for (const al of s.likedAlbums) {
    let names = al.artists.filter((n) => n && !/^(сборник|various|various artists)$/i.test(n))
    if (!names.length) {
      const counts = new Map()
      for (const t of al.tracks) {
        const name = clean(t.artist.split(',')[0])
        if (!name) continue
        const g = artistGroupKey(name)
        if (!g) continue
        const cur = counts.get(g) || { name, n: 0 }
        cur.n += 1
        counts.set(g, cur)
      }
      names = [...counts.values()].sort((a, b) => b.n - a.n).slice(0, 3).map((x) => x.name)
    }
    names = [...new Set(names)].slice(0, 3)
    if (!names.length) continue
    let ts = likedTs
    if (al.timestamp > 0) {
      const rawTs = al.timestamp < 1e12 ? al.timestamp * 1000 : al.timestamp
      if (rawTs > 0 && rawTs <= now) ts = Math.min(rawTs, likedTs)
    }
    const perArtist = likedAlbumWeight / (2 * names.length)
    for (const name of names) {
      out.push({
        type: 'like', artist: name, title: '', key: trackKey(name, ''),
        ts, weightScale: perArtist, imported: 'yandex', scope: 'artist', albumLike: al.id,
      })
    }
  }
  for (const a of s.dislikedArtists) {
    out.push({
      type: 'dislike', artist: a.name, title: '', key: trackKey(a.name, ''),
      ts: likedTs, weightScale: dislikedArtistWeight, imported: 'yandex', scope: 'artist',
    })
  }
  return out.sort((a, b) => (a.ts || 0) - (b.ts || 0))
}

export function readYandexTaste(file) {
  try {
    const st = fs.statSync(file)
    const cache = (globalThis.__yandexTasteRead ||= new Map())
    const stamp = `${st.mtimeMs}:${st.size}`
    const hit = cache.get(file)
    if (hit && hit.stamp === stamp) return hit.value
    const value = normalizeTaste(JSON.parse(fs.readFileSync(file, 'utf8')))
    cache.set(file, { stamp, value })
    return value
  } catch {
    return emptyYandexTaste()
  }
}

export function writeYandexTaste(raw, file) {
  const value = normalizeTaste(raw)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = file + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(value, null, 1))
  fs.renameSync(tmp, file)
  try { globalThis.__yandexTasteRead?.delete?.(file) } catch { /* кэш не критичен */ }
  return value
}

async function fetchJson(fetchImpl, token, route, { method = 'GET', body, timeoutMs = 15000, onResponse } = {}) {
  const headers = { Authorization: 'OAuth ' + token, 'User-Agent': 'MangoMusic/0.1' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const res = await fetchImpl(YM_API + route, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(timeoutMs),
  })
  try { onResponse?.(res) } catch { /* состояние авторизации — не критично */ }
  if (res.status === 401 || res.status === 403) {
    const e = new Error('Сессия Яндекса истекла — войди заново во вкладке «Импорт»')
    e.status = res.status
    throw e
  }
  if (!res.ok) {
    const e = new Error(`Яндекс временно недоступен (${res.status})`)
    e.status = res.status
    throw e
  }
  return res.json()
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length)
  let next = 0
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    for (;;) {
      const i = next++
      if (i >= items.length) return
      try { out[i] = await fn(items[i], i) } catch { out[i] = null }
    }
  })
  await Promise.all(workers)
  return out
}

/**
 * Полный снимок вкусовых сигналов. Токен передаётся аргументом и никуда
 * не пишется. Для старых записей истории без fullModel делаем тот же
 * POST /music-history/items, что и десктопный клиент.
 */
export async function fetchYandexTaste({
  token, fetchImpl = fetch, albumLimit = 50, timeoutMs = 15000, onResponse = null,
} = {}) {
  if (!token) throw new Error('Войди в Яндекс Музыку')
  const api = (route, opts = {}) => fetchJson(fetchImpl, token, route, { timeoutMs, onResponse, ...opts })
  const status = await api('/account/status')
  const uid = clean(status && status.result && status.result.account && status.result.account.uid)
  if (!/^\d+$/.test(uid)) throw new Error('Аккаунт Яндекса недоступен')

  const historyPayload = await api('/music-history?fullModelsCount=25')
  const missingIds = yandexHistoryMissingIds(historyPayload)
  const resolved = new Map()
  if (missingIds.length) {
    try {
      const items = missingIds.slice(0, 200).map((id) => ({ type: 'track', data: { itemId: { trackId: id } } }))
      const res = await api('/music-history/items', { method: 'POST', body: { items } })
      for (const it of res && res.result && res.result.items || []) {
        const data = it && it.data || {}
        const fm = data.fullModel || data
        const id = clean(fm && (fm.id || (data.itemId && data.itemId.trackId)))
        if (id && fm && clean(fm.title)) resolved.set(id, fm)
      }
    } catch (e) {
      if (e && (e.status === 401 || e.status === 403)) throw e
    }
  }
  const history = parseYandexHistory(historyPayload, resolved)

  const likedArtists = []
  for (let page = 0; page < 20; page++) {
    const r = await api(`/users/${uid}/likes/artists/page?page=${page}&pageSize=100`)
    const got = parseLikedArtists(r)
    likedArtists.push(...got)
    const total = num(r && r.result && r.result.pager && r.result.pager.total)
    if (!got.length || (total && likedArtists.length >= total)) break
  }

  const albumRefs = []
  for (let page = 0; page < 20; page++) {
    const r = await api(`/users/${uid}/likes/albums/page?page=${page}&pageSize=100`)
    const got = parseLikedAlbumRefs(r)
    albumRefs.push(...got)
    const total = num(r && r.result && r.result.pager && r.result.pager.total)
    if (!got.length || (total && albumRefs.length >= total)) break
  }
  const refsToFetch = albumRefs.slice(0, Math.max(0, albumLimit))
  const albums = await mapLimit(refsToFetch, 4, async (ref) => {
    const r = await api(`/albums/${encodeURIComponent(ref.id)}/with-tracks`)
    const al = parseAlbumDetails(ref.id, r)
    al.timestamp = ref.timestamp
    return al
  })
  const likedAlbums = albums.filter((a) => a && a.id)

  const dislikedArtists = parseDislikedArtists(await api(`/users/${uid}/dislikes/artists`))
  const state = normalizeTaste({
    v: YANDEX_TASTE_VERSION, fetchedAt: Date.now(), history, likedArtists,
    likedAlbums, likedAlbumsTotal: albumRefs.length, dislikedArtists,
  })
  return state
}
