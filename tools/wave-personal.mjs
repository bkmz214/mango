/**
 * Личные треки в волне: что человек скачал, лайкнул и положил в плейлисты.
 *
 * Онлайн и каталог — источники нового, а этот слой возвращает в очередь
 * знакомое и выбранное руками. Правило простое: сначала в волну встают
 * личные треки (равномерно, с ротацией от соли), затем онлайн, а каталог —
 * только если после них остались пустые места.
 *
 * Модуль чистый: читает только переданные элементы и не трогает файлы/сеть.
 */

import { trackKey, normStr } from './rank.mjs'

export const PERSONAL_SHARE = 0.3
export const PERSONAL_GROUPS = ['downloads', 'likes', 'playlists']

/** Детерминированный хеш для ротации личных треков между запросами волны. */
export function personalNoise(salt, key) {
  const seed = Number(salt) || 0
  let h = (seed ^ 0x9e3779b9) >>> 0
  const s = String(key || '')
  for (let i = 0; i < s.length; i += 1) h = Math.imul(h ^ s.charCodeAt(i), 0x85ebca6b) >>> 0
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35) >>> 0
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

/** Порядок внутри личной группы: без соли — как пришло, с солью — ротация. */
export function orderPersonal(items, salt = 0) {
  const list = Array.isArray(items) ? items.filter(Boolean) : []
  const seed = Number(salt) || 0
  if (!seed) return list.slice()
  return list
    .map((item, i) => ({
      item,
      i,
      n: personalNoise(seed, (item && item.id) || trackKey(item && item.artist, item && item.title)),
    }))
    .sort((a, b) => a.n - b.n || a.i - b.i)
    .map((x) => x.item)
}

function primaryArtist(item) {
  return normStr(String((item && item.artist) || '').split(',')[0] || '')
}

/**
 * Отобрать личные треки для волны: по кругу из скачанного, лайкнутого и
 * плейлистов, без повторов трека и основного артиста. Если в группе
 * кончились подходящие треки, остальные группы продолжают добирать.
 */
export function pickPersonalTracks(groups, { limit = 24, share = PERSONAL_SHARE, taken = null, avoidArtists = null } = {}) {
  const lim = Math.max(1, Math.floor(Number(limit) || 1))
  const shareVal = Number(share)
  const want = shareVal > 0 ? Math.max(1, Math.min(lim, Math.round(lim * Math.min(1, shareVal)))) : 0
  if (!want) return []
  const lists = {}
  for (const g of PERSONAL_GROUPS) {
    lists[g] = Array.isArray(groups && groups[g]) ? groups[g].slice() : []
  }
  const keys = new Set(taken || [])
  const artists = new Set(avoidArtists || [])
  const picked = []
  let progress = true
  while (picked.length < want && progress) {
    progress = false
    for (const g of PERSONAL_GROUPS) {
      if (picked.length >= want) break
      const list = lists[g]
      while (list.length) {
        const item = list.shift()
        if (!item || !item.artist || !item.title) continue
        const key = trackKey(item.artist, item.title)
        if (keys.has(key)) continue
        const artist = primaryArtist(item)
        if (artist && artists.has(artist)) continue
        keys.add(key)
        if (artist) artists.add(artist)
        picked.push(item)
        progress = true
        break
      }
    }
  }
  return picked
}

/**
 * Равномерные слоты для личных треков. Первый слот — не раньше `start`,
 * чтобы волну открывали 3 рекомендации, а дальше знакомое шло вперемешку.
 */
export function personalSlotPositions(length, count, { start = 3 } = {}) {
  const len = Math.max(0, Math.floor(Number(length) || 0))
  const n = Math.max(0, Math.floor(Number(count) || 0))
  if (len <= 1 || n <= 0) return []
  const st = Math.max(0, Math.min(len - 1, Math.floor(Number(start) || 0)))
  const take = Math.min(n, len - st)
  const span = len - st
  const out = []
  for (let i = 0; i < take; i += 1) {
    out.push(st + Math.floor((i * span) / take))
  }
  return out
}

function isReplaceableCatalog(row) {
  return Boolean(row && !row.personal && !row.songId &&
    (row.source === 'catalog' || /^cat:\d+$/.test(String(row.id || ''))))
}

/**
 * Вставить личные треки в готовую волну, вытесняя в первую очередь
 * каталожные позиции, а затем и онлайн — если личных треков больше, чем
 * каталожных слотов. Личные треки встают равномерно по всей длине.
 */
export function mergePersonalIntoWave(list, personal, { limit = null, start = 3 } = {}) {
  const all = Array.isArray(list) ? list : []
  const lim = Math.max(1, Math.floor(Number(limit) || all.length || 1))
  const rows = all.slice(0, Math.min(all.length, lim)).slice()
  const tail = all.slice(rows.length)
  if (!rows.length) return { results: all.slice(), added: 0, positions: [] }

  const seen = new Set(rows.map((r) => trackKey(r && r.artist, r && r.title)))
  const pool = []
  for (const item of Array.isArray(personal) ? personal : []) {
    if (!item || !item.artist || !item.title) continue
    const k = trackKey(item.artist, item.title)
    if (seen.has(k)) continue
    seen.add(k)
    pool.push(item)
  }
  if (!pool.length) return { results: all.slice(), added: 0, positions: [] }

  // Если выдача ещё короче лимита, сначала заполняем пустые места в конце,
  // а не заменяем то немногое, что уже есть.
  let pi = 0
  while (pi < pool.length && rows.length < lim) {
    rows.push(pool[pi])
    pi += 1
  }
  const remaining = pool.slice(pi)
  if (!remaining.length) {
    return { results: rows.concat(tail), added: pi, positions: [] }
  }
  const count = Math.min(remaining.length, rows.length)
  const positions = personalSlotPositions(rows.length, count, { start })
  const placed = new Set()
  let added = pi
  for (let i = 0; i < positions.length; i += 1) {
    const item = remaining[i]
    const slot = positions[i]
    let catSlot = -1
    if (!isReplaceableCatalog(rows[slot])) {
      for (let j = 0; j < rows.length; j += 1) {
        if (j !== slot && !placed.has(j) && isReplaceableCatalog(rows[j])) { catSlot = j; break }
      }
    }
    if (catSlot >= 0) {
      // Каталог уходит первым: онлайн-трек переезжает в его слот, а личный
      // встаёт на равномерную позицию.
      rows[catSlot] = rows[slot]
      rows[slot] = item
    } else {
      rows[slot] = item
    }
    placed.add(slot)
    added += 1
  }
  return { results: rows.concat(tail), added, positions }
}
