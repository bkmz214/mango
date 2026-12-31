/**
 * Персональные полки волны: «Забытое» и «Новинки твоих артистов».
 * Чистые функции; запросы к каталогу/iTunes делает хаб.
 */

import { trackKey, playedRatio } from './rank.mjs'
import { artistMatches } from './grow-sources.mjs'

const DAY = 86400000

/** Минимальный вес артиста в профиле, чтобы его релизы попадали на полку. */
export const RELEASE_MIN_ARTIST_WEIGHT = 0.5
/** Минимальная близость звука к профилю для непроверенной новинки iTunes. */
export const RELEASE_MIN_SIMILARITY = 0.75

const VERSION_SUFFIX = /\s*[([{]\s*(?:ultra\s+slowed|super\s+slowed|slowed|speed\s*up|sped\s*up|nightcore|bass\s*boosted|reverb|tik\s*tok\s*remix)(?:\s*[+\-–—]?\s*reverb)?\s*[)\]}]?\s*$/i

/** Название релиза без служебных slowed/sped-up версий — по нему ищем базовый трек. */
export function baseReleaseTitle(title) {
  let out = String(title || '').trim()
  for (let i = 0; i < 3; i += 1) {
    const next = out.replace(VERSION_SUFFIX, '').trim()
    if (next === out || !next) break
    out = next
  }
  return out
}

function similarity(a, b) {
  if (!a || !b || a.length !== b.length || !a.length) return null
  let dot = 0, na = 0, nb = 0
  for (let i = 0; i < a.length; i += 1) {
    const x = Number(a[i]) || 0
    const y = Number(b[i]) || 0
    dot += x * y
    na += x * x
    nb += y * y
  }
  const den = Math.sqrt(na * nb)
  return den > 0 ? dot / den : null
}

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

/**
 * Оставляет только новые релизы, близость которых к вкусу подтверждена
 * вектором (каталог или seed-векторы). Имя артиста и дата релиза — лишь
 * повод проверить трек, но не доказательство вкуса: фит, скип или сольный
 * трек другого жанра больше не попадут на полку.
 *
 * vectorFor(track, lookupTitle) возвращает Float32Array | number[] | null.
 * Одна и та же запись в разных slowed/sped-up версиях схлопывается в одну.
 */
export function verifiedReleaseRadar(tracks, { vectorFor, profileVec, minSimilarity = RELEASE_MIN_SIMILARITY, limit = 12 } = {}) {
  const byBase = new Map()
  for (const t of Array.isArray(tracks) ? tracks : []) {
    if (!t || !t.title || !t.artist) continue
    const base = baseReleaseTitle(t.title)
    if (!base) continue
    const vec = (typeof vectorFor === 'function' ? vectorFor(t, t.title) : null)
      || (base !== t.title ? vectorFor(t, base) : null)
    const sim = similarity(profileVec, vec)
    if (sim == null || sim < minSimilarity) continue
    const key = String(t.artist).toLowerCase().trim() + '|' + base.toLowerCase()
    const isVersion = base !== t.title
    const prev = byBase.get(key)
    // Из версий одного релиза предпочитаем оригинал, затем более близкий звук.
    const better = !prev || (prev.isVersion && !isVersion) || (prev.isVersion === isVersion && sim > prev.sim)
    if (better) byBase.set(key, { track: t, sim, isVersion, base })
  }
  return [...byBase.values()]
    .sort((a, b) => Date.parse(b.track.releaseDate || '') - Date.parse(a.track.releaseDate || '') || b.sim - a.sim)
    .slice(0, Math.max(1, Math.min(50, Number(limit) || 12)))
    .map(({ track, sim }) => ({ ...track, tasteMatch: Math.round(sim * 1000) / 1000 }))
}
