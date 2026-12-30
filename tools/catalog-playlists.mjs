// Плейлисты из каталожных треков: хранятся в JSON рядом с каталогом,
// чтобы добавлять трек в плейлист без скачивания.
//
// Ключ плейлиста — id плейлиста Navidrome. Локальные треки живут в Navidrome,
// каталожные — здесь. Фронтенд склеивает оба списка по одному id.
import fs from 'node:fs'
import path from 'node:path'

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
  }
  const idx = pl.tracks.findIndex((t) => t.id === clean.id)
  if (idx >= 0) pl.tracks[idx] = clean
  else {
    pl.tracks.push(clean)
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
  return { id: pl.id, name: pl.name, catalogCount: (pl.tracks || []).length, createdAt: pl.createdAt, updatedAt: pl.updatedAt, ...(pl.ymSource ? {ymSource:pl.ymSource} : {}) }
}
