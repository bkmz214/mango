/**
 * Обратная связь без необратимого дизлайка:
 *  - snooze («не сейчас») — скрыть трек/артиста на 30 дней;
 *  - отчёт «часто пропускаешь» по журналу /listen;
 *  - мягкая настройка «реже/чаще» для артиста (добавка к оценке волны).
 *
 * Чистые функции: файлы читает/пишет хаб, тесты проверяют правила.
 */

import { trackKey, playedRatio } from './rank.mjs'
import { artistGroupKey } from './artist-affinity.mjs'

const DAY = 86400000
export const SNOOZE_DAYS = 30
export const SNOOZE_MS = SNOOZE_DAYS * DAY
export const ARTIST_LESS_DELTA = -0.05
export const ARTIST_MORE_DELTA = 0.035

const isArtistScope = (x) => x && (x.artistScope === true || x.scope === 'snooze-artist')

export function snoozeIdentity(x) {
  if (isArtistScope(x)) return 'snooze-artist|' + (artistGroupKey(x.artist) || String(x.artist || '').trim().toLowerCase())
  return 'snooze|' + trackKey(x && x.artist, x && x.title)
}

export function activeSnoozes(list, now = Date.now()) {
  return (Array.isArray(list) ? list : []).filter((x) => x && Number(x.until) > now)
}

export function addSnooze(list, item, now = Date.now(), days = SNOOZE_DAYS) {
  const artist = String(item && item.artist || '').trim()
  const title = String(item && item.title || '').trim()
  if (!artist || (!title && !isArtistScope(item))) return Array.isArray(list) ? list.slice() : []
  const entry = {
    scope: isArtistScope(item) ? 'snooze-artist' : 'snooze',
    artist,
    ...(isArtistScope(item) ? {} : { title }),
    at: now,
    until: now + Math.max(1, Number(days) || SNOOZE_DAYS) * DAY,
  }
  const id = snoozeIdentity(entry)
  const next = (Array.isArray(list) ? list : []).filter((x) => x && x.until > now && snoozeIdentity(x) !== id)
  next.unshift(entry)
  return next.slice(0, 500)
}

export function removeSnooze(list, item) {
  const id = snoozeIdentity(item)
  return (Array.isArray(list) ? list : []).filter((x) => snoozeIdentity(x) !== id)
}

/** Отсечь треки, скрытые по snooze (трек или его артист), с учётом срока. */
export function filterSnoozed(tracks, list, now = Date.now()) {
  const active = activeSnoozes(list, now)
  if (!active.length) return Array.isArray(tracks) ? tracks : []
  const keys = new Set()
  const artists = new Set()
  for (const x of active) {
    if (isArtistScope(x)) { const a = artistGroupKey(x.artist) || String(x.artist || '').trim().toLowerCase(); if (a) artists.add(a) }
    else keys.add(trackKey(x.artist, x.title))
  }
  return (Array.isArray(tracks) ? tracks : []).filter((t) => {
    if (keys.has(trackKey(t && t.artist, t && t.title))) return false
    if (artists.size && artists.has(artistGroupKey(t && t.artist))) return false
    return true
  })
}

/** Сводка по трекам: сколько раз человек начинал, скипал, дослушивал. */
export function skipReport(events, { now = Date.now(), limit = 12, minSkips = 2, windowDays = 120 } = {}) {
  const since = now - Math.max(1, Number(windowDays) || 120) * DAY
  const byKey = new Map()
  for (const ev of Array.isArray(events) ? events : []) {
    if (!ev || ev.preview || ev.technical) continue
    const artist = String(ev.artist || '').trim()
    const title = String(ev.title || '').trim()
    if (!artist || !title) continue
    const ts = Number(ev.ts) || 0
    if (ts < since) continue
    const key = trackKey(artist, title)
    let row = byKey.get(key)
    if (!row) { row = { key, artist, title, starts: 0, skips: 0, earlySkips: 0, finishes: 0, likes: 0, lastTs: 0 }; byKey.set(key, row) }
    const type = String(ev.type || '')
    if (type === 'start') row.starts += 1
    else if (type === 'finish') row.finishes += 1
    else if (type === 'like') row.likes += 1
    else if (type === 'skip') {
      row.skips += 1
      const r = playedRatio(ev)
      if ((r != null && r < 0.25) || (r == null && Number(ev.pos) >= 0 && Number(ev.pos) < 10)) row.earlySkips += 1
    }
    if (ts > row.lastTs) row.lastTs = ts
  }
  const out = []
  for (const row of byKey.values()) {
    if (row.skips < Math.max(1, Number(minSkips) || 2)) continue
    const plays = Math.max(1, row.starts, row.skips)
    out.push({ ...row, skipRate: Math.round((row.skips / plays) * 1000) / 1000 })
  }
  out.sort((a, b) => b.skipRate - a.skipRate || b.skips - a.skips || b.lastTs - a.lastTs || a.title.localeCompare(b.title))
  return out.slice(0, Math.max(1, Math.min(100, Number(limit) || 12)))
}

/** Список ручных настроек артиста: [ { artist, action: 'less'|'more', at } ]. */
export function setArtistTuning(list, { artist, action, now = Date.now() }) {
  const name = String(artist || '').trim()
  if (!name) return Array.isArray(list) ? list.slice() : []
  const key = artistGroupKey(name) || name.toLowerCase()
  const next = (Array.isArray(list) ? list : []).filter((x) => x && x.artist && (artistGroupKey(x.artist) || String(x.artist).toLowerCase()) !== key)
  const act = String(action || '').toLowerCase()
  if (act === 'less' || act === 'more') next.unshift({ artist: name, action: act, at: now })
  return next.slice(0, 200)
}

export function artistTuningMap(list) {
  const map = new Map()
  for (const x of Array.isArray(list) ? list : []) {
    const key = artistGroupKey(x && x.artist) || String(x && x.artist || '').trim().toLowerCase()
    if (!key) continue
    if (x.action === 'less') map.set(key, ARTIST_LESS_DELTA)
    else if (x.action === 'more') map.set(key, ARTIST_MORE_DELTA)
  }
  return map
}
