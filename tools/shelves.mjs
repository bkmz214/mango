/**
 * Персональные полки волны: «Забытое» и «Новинки твоих артистов».
 * Чистые функции; запросы к каталогу/iTunes делает хаб.
 */

import { trackKey, playedRatio } from './rank.mjs'
import { artistMatches } from './grow-sources.mjs'

const DAY = 86400000

/**
 * Треки, которые человек дослушивал или лайкал, но давно не слушал.
 * Возвращает ключи и статистику; хаб матчит их на каталог.
 */
export function forgottenFromEvents(events, { now = Date.now(), minGapDays = 14, limit = 12, windowDays = 300 } = {}) {
  const since = now - Math.max(1, Number(windowDays) || 300) * DAY
  const gap = Math.max(1, Number(minGapDays) || 14) * DAY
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
    if (!row) { row = { key, artist, title, finishes: 0, likes: 0, skips: 0, lastTs: 0 }; byKey.set(key, row) }
    const type = String(ev.type || '')
    if (type === 'finish') {
      const r = playedRatio(ev)
      if (r == null || r >= 0.5) row.finishes += 1
    } else if (type === 'like') row.likes += 1
    else if (type === 'skip') row.skips += 1
    if (ts > row.lastTs) row.lastTs = ts
  }
  const out = []
  for (const row of byKey.values()) {
    if (!(row.finishes > 0 || row.likes > 0)) continue
    if (row.lastTs > now - gap) continue
    if (row.skips > row.finishes + row.likes * 2) continue
    out.push({ ...row, daysAgo: Math.floor((now - row.lastTs) / DAY), _score: row.finishes * 2 + row.likes * 3 - row.skips * 0.25 })
  }
  out.sort((a, b) => b._score - a._score || a.lastTs - b.lastTs || a.title.localeCompare(b.title))
  return out.slice(0, Math.max(1, Math.min(100, Number(limit) || 12))).map(({ _score, ...r }) => r)
}

/**
 * Отбор свежих релизов для списка любимых артистов.
 * tracks — уже нормализованные результаты iTunes (id 'itunes:…', releaseDate ISO).
 */
export function releaseRadarFilter(tracks, topArtists = [], { now = Date.now(), maxAgeDays = 45, limit = 12 } = {}) {
  const maxAge = Math.max(1, Number(maxAgeDays) || 45) * DAY
  const artists = (Array.isArray(topArtists) ? topArtists : []).map((a) => String(a || '').trim()).filter(Boolean)
  if (!artists.length) return []
  const seen = new Set()
  const out = []
  for (const t of Array.isArray(tracks) ? tracks : []) {
    if (!t || !t.title || !t.artist) continue
    if (!artists.some((a) => artistMatches(a, t.artist))) continue
    const ts = Date.parse(t.releaseDate || '')
    if (!Number.isFinite(ts)) continue
    if (ts > now + DAY || now - ts > maxAge) continue
    const key = trackKey(t.artist, t.title)
    if (seen.has(key)) continue
    seen.add(key)
    const artist = String(t.artist)
    out.push({
      id: t.id || ('itunes:' + key),
      artist,
      title: t.title,
      album: t.album || '',
      cover: t.cover || '',
      preview: t.preview || '',
      duration: Number(t.duration) || 0,
      releaseDate: t.releaseDate,
      year: t.year || Number(String(t.releaseDate).slice(0, 4)) || null,
      source: 'itunes',
      reason: 'новинка от ' + artists.find((a) => artistMatches(a, artist)),
      _ts: ts,
    })
  }
  out.sort((a, b) => b._ts - a._ts || a.title.localeCompare(b.title))
  return out.slice(0, Math.max(1, Math.min(50, Number(limit) || 12))).map(({ _ts, ...r }) => r)
}
