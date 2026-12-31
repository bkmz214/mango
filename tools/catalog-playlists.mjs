// Плейлисты из каталожных треков: хранятся в JSON рядом с каталогом,
// чтобы добавлять трек в плейлист без скачивания.
//
// Ключ плейлиста — id плейлиста Navidrome. Локальные треки живут в Navidrome,
// каталожные — здесь. Фронтенд склеивает оба списка по одному id.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

import { DATA_DIR } from './config.mjs'

const DEFAULT_FILE = path.join(DATA_DIR, 'catalog-playlists.json')

export function storePath(file) {
  return file || process.env.CATALOG_PLAYLISTS || DEFAULT_FILE
}

export function readStore(file, strict = false) {
  const p = storePath(file)
  const cache = (globalThis.__catalogPlaylistsCache ||= new Map())
  let stamp = 'missing'
  try {
    const st = fs.statSync(p)
    stamp = `${st.mtimeMs}:${st.size}`
    const hit = cache.get(p)
    if (hit && hit.stamp === stamp) return hit.value
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'))
    if (raw && Array.isArray(raw.playlists)) {
      cache.set(p, { stamp, value: raw })
      return raw
    }
    if (strict) throw new Error('Некорректный формат каталога плейлистов')
  } catch (e) { if (strict && e.code !== 'ENOENT') throw e }
  return { playlists: [] }
}

export function writeStore(store, file) {
  const p = storePath(file)
  fs.mkdirSync(path.dirname(p), { recursive: true })
  const tmp = p + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(store, null, 1))
  fs.renameSync(tmp, p)
  globalThis.__catalogPlaylistsCache?.delete(p)
}

export function listPlaylists(file) {
  return readStore(file).playlists
}

export function getPlaylist(id, file) {
  return readStore(file).playlists.find((p) => p.id === id) || null
}

/** Регистрирует плейлист Navidrome в каталожном хранилище (или обновляет имя). */
export function registerPlaylist(id, name, file) {
  if (!id) throw new Error('id обязателен')
  const store = readStore(file)
  const found = store.playlists.find((p) => p.id === id)
  if (found) {
    if (name) found.name = name
    found.updatedAt = Date.now()
  } else {
    store.playlists.push({ id, name: name || 'Плейлист', createdAt: Date.now(), updatedAt: Date.now(), tracks: [] })
  }
  writeStore(store, file)
  return getPlaylist(id, file)
}

export function renamePlaylist(id, name, file) {
  const store = readStore(file)
  const pl = store.playlists.find((p) => p.id === id)
  if (!pl) return null
  pl.name = name
  pl.updatedAt = Date.now()
  writeStore(store, file)
  return pl
}

export function deletePlaylist(id, file) {
  const store = readStore(file)
  const before = store.playlists.length
  store.playlists = store.playlists.filter((p) => p.id !== id)
  if (store.playlists.length === before) return false
  writeStore(store, file)
  return true
}

/** Добавляет каталожный трек. Повторное добавление обновляет запись, а не дублирует. */
export function addTrack(id, track, file, name) {
  if (!track || !track.id) throw new Error('track.id обязателен')
  const store = readStore(file)
  let pl = store.playlists.find((p) => p.id === id)
  if (!pl) {
    // Плейлист ещё не заведён в Navidrome — создаём каталожную оболочку.
    pl = { id, name: name || 'Плейлист', createdAt: Date.now(), updatedAt: Date.now(), tracks: [] }
    store.playlists.push(pl)
  }
  if (!Array.isArray(pl.tracks)) pl.tracks = []
  const clean = {
    id: String(track.id),
    artist: track.artist || '',
    title: track.title || '',
    album: track.album || '',
    cover: track.cover || track.cover_url || '',
    preview: track.preview || track.preview_url || '',
    duration: Number(track.duration) || 0,
    ...(track.scUrl || track.url ? { scUrl: String(track.scUrl || track.url) } : {}),
    ...(track.ymId ? { ymId: String(track.ymId) } : {}),
    ...(track.source ? { source: String(track.source) } : {}),
  }
  // Повтор ищем по id, а также по паре «исполнитель + название»: тот же трек
  // мог прийти из другого источника (каталог / YouTube / SoundCloud) с другим id.
  const norm = (s) => String(s || '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ')
  let idx = pl.tracks.findIndex((t) => t.id === clean.id)
  let record = clean
  if (idx < 0) {
    const title = norm(clean.title)
    const artist = norm(clean.artist)
    // По названию склеиваем только онлайн-ссылки: два разных каталожных id
    // могут законно иметь одинаковые название и исполнителя (разные издания).
    const providerId = (id) => /^(?:yt|sc|dz|it|itunes|online):/.test(String(id || ''))
    if (title && artist && providerId(clean.id)) {
      idx = pl.tracks.findIndex((t) => norm(t.title) === title && norm(t.artist) === artist)
      // Старый id сохраняем: на него могут ссылаться order и очередь плеера.
      if (idx >= 0) record = { ...pl.tracks[idx], ...clean, id: pl.tracks[idx].id }
    }
  }
  if (idx >= 0) pl.tracks[idx] = record
  else {
    // Новый трек — в начало плейлиста, чтобы его было видно сразу после
    // добавления, а не в конце списка на 1300+ позиции.
    pl.tracks.unshift(clean)
    if (Array.isArray(pl.order)) {
      const key = 'cat:' + clean.id
      pl.order = [key, ...pl.order.filter((k) => k !== key)]
    }
    pl.autoCoverId = clean.id
  }
  pl.updatedAt = Date.now()
  writeStore(store, file)
  return pl
}

export function removeTrack(id, trackId, file) {
  const store = readStore(file)
  const pl = store.playlists.find((p) => p.id === id)
  if (!pl) return null
  const before = (pl.tracks || []).length
  pl.tracks = (pl.tracks || []).filter((t) => String(t.id) !== String(trackId))
  if (pl.tracks.length === before) return pl
  if (pl.autoCoverId === String(trackId)) delete pl.autoCoverId
  pl.updatedAt = Date.now()
  writeStore(store, file)
  return pl
}

/**
 * Порядок треков задаёт клиент: Subsonic/Navidrome не умеет переставлять
 * треки в плейлисте (есть только add и remove by index). Поэтому порядок
 * живёт оверлеем здесь, а фронтенд применяет его при отрисовке.
 */
export function setOrder(id, order, file, name) {
  if (!id) throw new Error('id обязателен')
  if (!Array.isArray(order)) throw new Error('order должен быть массивом')
  const store = readStore(file)
  let pl = store.playlists.find((p) => p.id === id)
  if (!pl) {
    // Плейлист живёт только в Navidrome: заводим оболочку ради порядка.
    // Имя берём из запроса, иначе в списке появился бы безымянный «Плейлист».
    pl = { id, name: String(name || '').trim() || 'Плейлист', createdAt: Date.now(), updatedAt: Date.now(), tracks: [] }
    store.playlists.push(pl)
  } else if (name && String(name).trim() && pl.name !== String(name).trim()) {
    pl.name = String(name).trim()
  }
  const seen = new Set()
  pl.order = order
    .map((x) => String(x || '').trim())
    .filter((x) => x && !seen.has(x) && seen.add(x))
    .slice(0, 5000)
  pl.updatedAt = Date.now()
  writeStore(store, file)
  return pl
}

// One atomic write for the full playlist. Never replace a user's existing order.
export function mergeYandex({id, sourceId, name, tracks, copy}, file) {
  if (!id || typeof id !== 'string' || typeof sourceId !== 'string' || !sourceId.startsWith('ym:') || !Array.isArray(tracks) || !tracks.length) throw new Error('Нет данных плейлиста')
  const store = readStore(file, true)
  let pl = store.playlists.find(p => p.id === id)
  if (pl && (copy || pl.ymSource !== sourceId)) throw new Error('Выбран другой плейлист')
  if (!pl) {
    if (!copy && store.playlists.some(p => p.ymSource === sourceId)) throw new Error('Плейлист уже импортирован. Обновите список')
    pl = {id, name: String(name || 'Яндекс'), createdAt: Date.now(), tracks: []}
    if (!copy) pl.ymSource = sourceId
    store.playlists.push(pl)
  } else if (!copy && pl.auto) {
    // Пользователь явно переносит этот плейлист к себе — он перестаёт быть скрытым.
    delete pl.auto
    if (name && String(name).trim()) pl.name = String(name).trim()
  }
  const known = new Set(pl.tracks.map(t => t.id))
  const before = pl.tracks.length
  let firstNew
  for (const t of tracks) {
    if (!/^\d+$/.test(t?.id) || !t.title) throw new Error('Неполные данные трека')
    const key = 'ym:' + t.id
    if (known.has(key)) continue
    known.add(key)
    firstNew ??= key
    pl.tracks.push({id:key, artist:String(t.artist || ''), title:String(t.title), album:String(t.album || ''), cover:String(t.cover || ''), duration:Number(t.duration) || 0})
  }
  if (firstNew) pl.autoCoverId = firstNew
  pl.updatedAt = Date.now()
  writeStore(store, file)
  return {...pl, added: pl.tracks.length - before}
}

/** Сводка для списка плейлистов: без самих треков. */
export function summary(pl) {
  return { id: pl.id, name: pl.name, catalogCount: (pl.tracks || []).length, createdAt: pl.createdAt, updatedAt: pl.updatedAt, ...(pl.ymSource ? {ymSource:pl.ymSource} : {}), ...(pl.auto ? {auto:true} : {}) }
}

function cleanYmPlaylistTrack(t) {
  if (!t || !t.title || !t.artist) return null
  const id = String(t.id || '').replace(/^ym:/, '').split(':')[0]
  if (!/^\d+$/.test(id)) return null
  return {
    id: 'ym:' + id,
    artist: String(t.artist).trim(),
    title: String(t.title).trim(),
    album: String(t.album || ''),
    cover: String(t.cover || ''),
    duration: Number(t.duration) || 0,
  }
}

/**
 * Обновляет плейлисты Яндекса в хранилище: импортированные владельцем —
 * на месте (id и имя не меняются), остальные — как скрытые auto-плейлисты
 * только для вкуса. Удалённые в Яндексе auto-плейлисты убираются.
 */
export function syncYandexPlaylists(playlists, file) {
  const store = readStore(file, true)
  const incoming = []
  for (const pl of Array.isArray(playlists) ? playlists : []) {
    const sourceId = String(pl?.sourceId || '')
    if (!sourceId.startsWith('ym:') || !Array.isArray(pl?.tracks)) continue
    // В плейлисте Яндекса один и тот же трек может лежать дважды. id трека —
    // ключ для порядка и восстановления профиля, поэтому дубли отбрасываем,
    // сохраняя первое вхождение и исходный порядок.
    const seenTracks = new Set()
    const tracks = []
    for (const raw of pl.tracks) {
      const track = cleanYmPlaylistTrack(raw)
      if (!track || seenTracks.has(track.id)) continue
      seenTracks.add(track.id)
      tracks.push(track)
    }
    if (!tracks.length) continue
    incoming.push({ sourceId, name: String(pl.name || pl.title || 'Яндекс').trim() || 'Яндекс', tracks })
  }
  const now = Date.now()
  let changed = false
  let added = 0
  let updated = 0
  for (const inc of incoming) {
    let pl = store.playlists.find((p) => p.ymSource === inc.sourceId)
    if (!pl) {
      pl = {
        id: 'ymauto-' + crypto.createHash('sha1').update(inc.sourceId).digest('hex').slice(0, 12),
        name: inc.name, ymSource: inc.sourceId, auto: true, createdAt: now, tracks: [],
      }
      store.playlists.push(pl)
      added++
    }
    if (pl.auto && pl.name !== inc.name) { pl.name = inc.name; changed = true }
    const old = (pl.tracks || []).map((t) => [String(t.id), t.artist, t.title, Number(t.duration) || 0])
    const next = inc.tracks.map((t) => [t.id, t.artist, t.title, t.duration])
    if (JSON.stringify(old) !== JSON.stringify(next)) {
      pl.tracks = inc.tracks
      pl.updatedAt = now
      changed = true
      updated++
      if (Array.isArray(pl.order)) {
        const ids = new Set(pl.tracks.map((t) => t.id))
        pl.order = pl.order.filter((id) => ids.has(id))
      }
      if (pl.autoCoverId && !pl.tracks.some((t) => t.id === pl.autoCoverId)) delete pl.autoCoverId
    }
  }
  const sources = new Set(incoming.map((x) => x.sourceId))
  const kept = store.playlists.filter((p) => !(p.auto && p.ymSource && !sources.has(p.ymSource)))
  const removed = store.playlists.length - kept.length
  if (removed) { store.playlists = kept; changed = true }
  if (changed) writeStore(store, file)
  return {
    playlists: incoming.length,
    tracks: incoming.reduce((n, x) => n + x.tracks.length, 0),
    added, updated, removed, changed,
  }
}
