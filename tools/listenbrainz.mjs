// Открытый граф совместных прослушиваний ListenBrainz Labs + резолв MBID через musicbrainz.eu.
// Ограничения источников:
//  - musicbrainz.eu — строго <= 1 запроса в секунду (держим паузу >= 1.2 с между ЛЮБЫМИ HTTP);
//  - labs.api.listenbrainz.org/similar-artists/json — без параметров offset/count (иначе HTTP 400).

import fs from 'node:fs'
import { addEdge, artistKey } from './catalog-graph.mjs'

export const LB_UA = 'MangoMusic/2.0.13 ( https://github.com/bkmz214/mango )'
export const LB_SIMILAR_URL = 'https://labs.api.listenbrainz.org/similar-artists/json'
export const LB_ALGORITHM = 'session_based_days_9000_session_300_contribution_5_threshold_15_limit_50_skip_30'
export const MB_EU_ARTIST_URL = 'https://musicbrainz.eu/ws/2/artist/'

const defaultFetchJson = async (url) => {
  const r = await fetch(url, { headers: { 'User-Agent': LB_UA, Accept: 'application/json' }, signal: AbortSignal.timeout(12000) })
  if (!r.ok) throw new Error('HTTP ' + r.status)
  return r.json()
}

export function loadJsonCache(file) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (raw && typeof raw === 'object') return raw
  } catch { /* нет кэша — начнём пустой */ }
  return {}
}

export async function lookupArtistMbid(name, { fetchJson = defaultFetchJson, cache = {}, request } = {}) {
  const clean = String(name || '').trim()
  const key = artistKey(clean)
  if (!key) return null
  if (!cache.mbid || typeof cache.mbid !== 'object') cache.mbid = {}
  if (Object.prototype.hasOwnProperty.call(cache.mbid, key)) return cache.mbid[key]
  const doGet = request || ((url) => fetchJson(url))
  const q = encodeURIComponent('artist:"' + clean.replace(/"/g, '') + '"')
  const data = await doGet(`${MB_EU_ARTIST_URL}?query=${q}&fmt=json&limit=1`)
  const cand = Array.isArray(data?.artists) ? data.artists[0] : null
  // Берём только точное совпадение нормализованного имени: чужой топ-1 нам не нужен.
  const mbid = cand && cand.id && artistKey(cand.name) === key ? cand.id : null
  cache.mbid[key] = mbid
  return mbid
}

export async function fetchSimilarArtists(mbid, { fetchJson = defaultFetchJson, request, limit = 30 } = {}) {
  if (!mbid) return []
  const doGet = request || ((url) => fetchJson(url))
  const data = await doGet(`${LB_SIMILAR_URL}?artist_mbids=${encodeURIComponent(mbid)}&algorithm=${LB_ALGORITHM}`)
  if (!Array.isArray(data)) return []
  return data
    .filter((x) => x && x.name && Number(x.score) > 0)
    .sort((a, b) => Number(b.score) - Number(a.score))
    .slice(0, limit)
}

/**
 * Обогащает граф рёбрами `source: 'listenbrainz'` для до `limit` сид-артистов за вызов.
 * Кэш `cache` (JSON-объект, сохраняется вызывающим): `{ mbid: {...}, done: { [key]: ts } }`.
 * Пауза `pauseMs` выдерживается между ЛЮБЫМИ HTTP-вызовами.
 */
export async function enrichGraphFromListenBrainz(graph, seedArtists, {
  cache = {},
  fetchJson = defaultFetchJson,
  sleepFn = (ms) => new Promise((r) => setTimeout(r, ms)),
  limit = 2,
  pauseMs = 1200,
  maxSimilar = 30,
  shouldPause = () => false,
} = {}) {
  if (!graph || typeof graph !== 'object') return { added: 0, processed: 0, calls: 0 }
  if (!graph.nodes || typeof graph.nodes !== 'object') graph.nodes = {}
  if (!cache.done || typeof cache.done !== 'object') cache.done = {}
  let calls = 0
  let added = 0
  let processed = 0
  const request = async (url) => {
    if (shouldPause()) throw new Error('playback-active')
    if (calls > 0) await sleepFn(Math.max(1200, pauseMs))
    calls += 1
    return fetchJson(url)
  }

  const uniqueSeeds = []
  const seen = new Set()
  for (const s of Array.isArray(seedArtists) ? seedArtists : []) {
    const name = String(s || '').trim()
    const key = artistKey(name)
    if (!name || !key || seen.has(key)) continue
    seen.add(key)
    if (cache.done[key]) continue
    const related = graph.nodes[key]?.related || {}
    if (Object.values(related).some((r) => r && r.source === 'listenbrainz')) continue
    uniqueSeeds.push(name)
  }

  for (const name of uniqueSeeds) {
    if (processed >= limit) break
    const key = artistKey(name)
    try {
      const mbid = await lookupArtistMbid(name, { cache, request })
      processed += 1
      cache.done[key] = Date.now()
      const similar = mbid ? await fetchSimilarArtists(mbid, { request, limit: maxSimilar }) : []
      for (const item of similar) {
        if (addEdge(graph, name, item.name, 'listenbrainz')) added += 1
      }
      if (!graph.nodes[key]) graph.nodes[key] = { name, deezerId: null, related: {} }
    } catch {
      // Сетевой сбой или прослушивание: не помечаем done, чтобы повторить позже.
    }
  }
  if (added > 0) graph.sources = [...new Set([...(Array.isArray(graph.sources) ? graph.sources : ['deezer']), 'listenbrainz'])]
  return { added, processed, calls }
}
