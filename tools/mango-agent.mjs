#!/usr/bin/env node
/**
 * tools/mango-agent.mjs — QA-агент Mango Music: доставка треков и рекомендации.
 *
 * Зачем. «Волна работает» проверяли руками: включали, слушали, делали выводы.
 * У Яндекса и Spotify качество держится на постоянных замерах: радио у каждого
 * пользователя, плейлист-волна, онбординг, доставка, задержка первого звука.
 * Этот агент даёт Mango такой же контур: одна команда проверяет рекомендации
 * и доставку для указанных профилей, всех профилей в каталоге и для набора
 * синтетических персон (разные типы пользователей).
 *
 * Что делает:
 *   1. Читает профиль (catalog.db, onboarding, listen, history, catalog-playlists,
 *      seed-vectors) — ничего не меняет в исходном профиле.
 *   2. Копирует профиль во временный каталог и поднимает изолированный хаб
 *      (tools/hub-server.mjs) на свободном порту: живое приложение не трогается.
 *   3. Меряет:
 *      - «волну по плейлисту»: результат, близость к затравке (перцентиль
 *        каталога), язык, онлайн-долю, задержку, покрытие плейлиста;
 *      - «волну по треку»: выборку треков плейлиста (или истории) — резолв
 *        сида, самоповтор сида, близость, язык, онлайн-долю, задержку;
 *      - персональную волну и поведенческую статистику /wave/quality;
 *      - доставку: живые пробы /yt-audio (Range 0-4095) — успех, busy-ретраи,
 *        время до первого байта;
 *      - синтетических персон: онбординг по жанрам и первая волна.
 *   4. Сверяет с планкой качества (BARS), печатает отчёт и возвращает код 1,
 *      если есть провалы (FAIL).
 *
 * Честная рамка сравнения. У Яндекса и Spotify нет публичного API качества
 * рекомендаций, поэтому агент НЕ измеряет их напрямую. BARS — это внутренняя
 * планка «как у лучших музыкальных сервисов»: сид не повторяется первым,
 * язык сида соблюдается, непокрытый каталогом плейлист добирается онлайном,
 * первый звук — за секунды, доставка — почти без отказов. Прямое сравнение
 * возможно только на одном и том же профиле и списке треков.
 *
 * Запуск:
 *   node tools/mango-agent.mjs                       текущий профиль + персоны
 *   node tools/mango-agent.mjs --profile <dir>       один профиль
 *   node tools/mango-agent.mjs --all-users <root>    все профили в каталоге
 *   node tools/mango-agent.mjs --profile <dir> --personas --embedder http://127.0.0.1:8090
 *   node tools/mango-agent.mjs --profile <dir> --out reports/qa --no-delivery
 *
 * Опции:
 *   --profile <dir> (можно несколько)   реальный профиль (папка с catalog.db)
 *   --all-users <dir>                   найти профили в dir и её подпапках
 *   --personas / --no-personas          синтетические пользователи (по умолчанию:
 *                                       включены, если не задано ни одного профиля)
 *   --embedder <url>                    эмбеддер для холодных сидов; по умолчанию
 *                                       EMBEDDER_URL или http://127.0.0.1:8090, если жив
 *   --seeds <n>                         сколько треков проверять волной (10)
 *   --delivery-sample <n>               сколько треков пробовать в доставке (6)
 *   --playlists <n>                     сколько плейлистов профиля проверять (2)
 *   --persona-delivery <n>              проб доставки на персону (2)
 *   --no-delivery                       не делать живые пробы доставки
 *   --timeout <ms>                      таймаут одного запроса волны (240000)
 *   --out <dir>                         сохранить markdown+json в каталог
 *   --markdown <file> --json <file>     сохранить отчёт в конкретные файлы
 *   --quiet                             только сводка в stdout
 *   --strict                            WARN тоже считать ненулевым кодом выхода
 *   --help
 */

import fs from 'node:fs'
import os from 'node:os'
import net from 'node:net'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { normalizeKey } from './catalog.mjs'
import { trackLang } from './lang.mjs'
import { trackKey, playedRatio } from './rank.mjs'
import { ROOT } from './config.mjs'

export const AGENT_VERSION = 1

/** Планка качества Mango. Числа — продуктовая цель, а не замер конкурентов. */
export const BARS = {
  trackResolve: 0.85,
  trackResolveWarn: 0.70,
  trackLangRu: 0.70,
  trackLangRuWarn: 0.50,
  trackOnlineIfUncovered: 0.20,
  trackPercentile: 90,
  trackPercentileWarn: 80,
  trackLatencyWarnMs: 5000,
  trackLatencyFailMs: 10000,
  trackDiversity10: 7,
  playlistCoverage: 0.50,
  playlistCoverageWarn: 0.25,
  playlistOnlineIfUncovered: 0.20,
  playlistPercentile: 90,
  playlistPercentileWarn: 80,
  playlistLangDelta: 0.30,
  playlistLangDeltaWarn: 0.45,
  playlistLatencyWarnMs: 3000,
  playlistLatencyFailMs: 8000,
  deliverySuccess: 0.95,
  deliverySuccessWarn: 0.85,
  deliveryBusyWarn: 0.15,
  deliveryBusyFail: 0.30,
  deliveryTtfbP50Ms: 8000,
  deliveryTtfbP50WarnMs: 12000,
  deliveryTtfbP90Ms: 15000,
  deliveryTtfbP90WarnMs: 25000,
  personalFinishRate: 0.35,
  personalFinishWarn: 0.20,
  personalRapidSkipShare: 0.70,
  personalMinStarts: 10,
  personaPercentile: 85,
  personaPercentileWarn: 75,
  personaMinResults: 15,
  personaRuShare: 0.50,
  personaRuShareWarn: 0.35,
  personaDiversity10: 7,
}

/** Синтетические пользователи: разные вкусы, которые должны получать своё. */
export const PERSONAS = [
  { id: 'ru-rap', label: 'Русский рэп', clusters: ['Русский рэп'], expectLang: 'ru' },
  { id: 'phonk', label: 'Фонк и хардтекк', clusters: ['Фонк'], expectLang: null },
  { id: 'rock', label: 'Рок и альт', clusters: ['Рок'], expectLang: null },
  { id: 'mix', label: 'Микс: рэп + электроника + поп', clusters: ['Хип-хоп', 'Электроника', 'Поп'], expectLang: null },
]

export const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export function readJsonFile(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return fallback }
}

export function round(value, digits = 3) {
  if (value == null || value === '') return null
  const n = Number(value)
  if (!Number.isFinite(n)) return null
  const p = 10 ** digits
  return Math.round(n * p) / p
}

export function average(values) {
  const list = (values || []).filter((x) => Number.isFinite(x))
  return list.length ? list.reduce((a, b) => a + b, 0) / list.length : null
}

export function median(values) {
  const list = (values || []).filter((x) => Number.isFinite(x)).sort((a, b) => a - b)
  if (!list.length) return null
  const mid = Math.floor(list.length / 2)
  return list.length % 2 ? list[mid] : (list[mid - 1] + list[mid]) / 2
}

export function percentile(values, q) {
  const list = (values || []).filter((x) => Number.isFinite(x)).sort((a, b) => a - b)
  if (!list.length) return null
  const pos = Math.min(1, Math.max(0, q)) * (list.length - 1)
  const lower = Math.floor(pos)
  const upper = Math.ceil(pos)
  if (lower === upper) return list[lower]
  return list[lower] + (list[upper] - list[lower]) * (pos - lower)
}

/** Равномерная выборка по списку: первая, последняя и n-2 между ними. */
export function sampleEvenly(list, n) {
  const arr = Array.isArray(list) ? list : []
  const want = Math.max(0, Math.floor(Number(n) || 0))
  if (!want || !arr.length) return []
  if (want >= arr.length) return arr.slice()
  if (want === 1) return [arr[0]]
  const out = []
  const used = new Set()
  for (let i = 0; i < want; i++) {
    const idx = Math.round(i * (arr.length - 1) / (want - 1))
    if (used.has(idx)) continue
    used.add(idx)
    out.push(arr[idx])
  }
  return out
}

export function float32FromBuffer(raw) {
  const buf = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength)
  const out = new Float32Array(Math.floor(buf.length / 4))
  for (let i = 0; i < out.length; i++) out[i] = buf.readFloatLE(i * 4)
  return out
}

export function vectorNorm(vec) {
  let sum = 0
  for (let i = 0; i < vec.length; i++) sum += vec[i] * vec[i]
  return Math.sqrt(sum) || 1
}

export function cosine(a, b) {
  if (!a || !b || a.length !== b.length) return null
  let dot = 0, na = 0, nb = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
    na += a[i] * a[i]
    nb += b[i] * b[i]
  }
  return dot / ((Math.sqrt(na) || 1) * (Math.sqrt(nb) || 1))
}

export function centroid(vectors) {
  const list = (vectors || []).filter((v) => v && v.length)
  if (!list.length) return null
  const dim = list[0].length
  const sum = new Float64Array(dim)
  let used = 0
  for (const v of list) {
    if (v.length !== dim) continue
    for (let i = 0; i < dim; i++) sum[i] += v[i]
    used++
  }
  if (!used) return null
  let norm = 0
  for (let i = 0; i < dim; i++) norm += sum[i] * sum[i]
  norm = Math.sqrt(norm) || 1
  const out = new Float32Array(dim)
  for (let i = 0; i < dim; i++) out[i] = sum[i] / norm
  return out
}

/** Доля значений строго ниже x (0..100). */
export function percentileRank(sortedAsc, x) {
  if (!sortedAsc || !sortedAsc.length || !Number.isFinite(x)) return null
  let lo = 0, hi = sortedAsc.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (sortedAsc[mid] < x) lo = mid + 1
    else hi = mid
  }
  return (lo / sortedAsc.length) * 100
}

export function defaultProfileDir() {
  if (process.env.MANGO_DATA_DIR) return path.resolve(process.env.MANGO_DATA_DIR)
  const local = path.join(process.env.LOCALAPPDATA || process.env.APPDATA || '', 'MangoMusic', 'data')
  if (local && fs.existsSync(path.join(local, 'catalog.db'))) return local
  const repo = path.join(ROOT, 'data')
  if (fs.existsSync(path.join(repo, 'catalog.db'))) return repo
  return ''
}

export function isProfileDir(dir) {
  try {
    if (!fs.statSync(path.join(dir, 'catalog.db')).isFile()) return false
    return ['listen.json', 'history.json', 'onboarding.json', 'taste-onboarding.json', 'catalog-playlists.json']
      .some((name) => fs.existsSync(path.join(dir, name)))
  } catch { return false }
}

/** Найти все профили в корне (сам корень, подпапки на 1–2 уровня). */
export function findProfileDirs(root, maxDepth = 2) {
  const out = []
  const seen = new Set()
  const visit = (dir, depth) => {
    let real
    try { real = fs.realpathSync(dir) } catch { return }
    if (seen.has(real)) return
    seen.add(real)
    if (isProfileDir(dir)) { out.push(path.resolve(dir)); return }
    if (depth <= 0) return
    let entries = []
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue
      if (['tmp', 'cache', 'models', 'webview', 'node_modules', '.git'].includes(entry.name)) continue
      visit(path.join(dir, entry.name), depth - 1)
    }
  }
  visit(root, maxDepth)
  return out.sort()
}

export function loadVectorModel(dir) {
  const file = path.join(dir, 'catalog.db')
  if (!fs.existsSync(file)) {
    return { rows: [], byId: new Map(), byKey: new Map(), count: 0, totalTracks: 0, error: 'нет catalog.db' }
  }
  let db = null
  try {
    db = new DatabaseSync(file, { readOnly: true })
    let totalTracks = 0
    try { totalTracks = Number(db.prepare('SELECT COUNT(*) AS n FROM tracks').get()?.n) || 0 } catch { /* старый каталог */ }
    const raw = db.prepare(`
      SELECT t.id AS id, t.artist AS artist, t.title AS title,
             COALESCE(t.tag, '') AS tag, COALESCE(t.genre, '') AS genre, v.vec AS vec
      FROM tracks t JOIN vectors v ON v.track_id = t.id
    `).all()
    const rows = []
    for (const r of raw) {
      if (!r.vec) continue
      const vec = float32FromBuffer(r.vec)
      if (!vec.length) continue
      rows.push({
        id: Number(r.id), artist: String(r.artist || ''), title: String(r.title || ''),
        tag: String(r.tag || ''), genre: String(r.genre || ''), vec, norm: vectorNorm(vec),
      })
    }
    return {
      rows,
      byId: new Map(rows.map((r) => [r.id, r])),
      byKey: new Map(rows.map((r) => [normalizeKey(r.artist, r.title), r])),
      count: rows.length,
      totalTracks,
      error: '',
    }
  } catch (e) {
    return { rows: [], byId: new Map(), byKey: new Map(), count: 0, totalTracks: 0, error: String((e && e.message) || e) }
  } finally {
    try { db?.close() } catch { /* закрытие не критично */ }
  }
}

export function loadMemoVectors(dir) {
  const raw = readJsonFile(path.join(dir, 'seed-vectors.json'), {})
  const out = new Map()
  if (!raw || typeof raw !== 'object') return out
  for (const [key, entry] of Object.entries(raw)) {
    if (!entry || !Array.isArray(entry.vec) || !entry.vec.length) continue
    out.set(key, Float32Array.from(entry.vec))
  }
  return out
}

function eventsOf(raw) {
  if (Array.isArray(raw)) return raw
  if (Array.isArray(raw?.events)) return raw.events
  return []
}

function langCounts(tracks) {
  const counts = {}
  let total = 0
  for (const t of tracks || []) {
    const lang = trackLang(t.artist, t.title)
    if (!lang) continue
    counts[lang] = (counts[lang] || 0) + 1
    total++
  }
  const dominant = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || null
  return {
    langs: counts,
    dominant,
    ruShare: total ? (counts.ru || 0) / total : null,
  }
}

/** Офлайн-разбор файлов профиля: ничего не запускает и не изменяет. */
export function analyzeProfileFiles(dir, model = loadVectorModel(dir), memo = loadMemoVectors(dir)) {
  const listenRaw = readJsonFile(path.join(dir, 'listen.json'), null)
  const events = eventsOf(listenRaw)
  const historyRaw = readJsonFile(path.join(dir, 'history.json'), [])
  const history = Array.isArray(historyRaw) ? historyRaw : (historyRaw?.results || historyRaw?.tracks || [])
  const onboarding = readJsonFile(path.join(dir, 'onboarding.json'), null) || {}
  const profile = readJsonFile(path.join(dir, 'taste-onboarding.json'), null)
  const playlistStore = readJsonFile(path.join(dir, 'catalog-playlists.json'), { playlists: [] })
  const rawPlaylists = Array.isArray(playlistStore) ? playlistStore : (playlistStore?.playlists || [])
  const memoRaw = readJsonFile(path.join(dir, 'seed-vectors.json'), {})
  const unplayable = readJsonFile(path.join(dir, 'unplayable-wave.json'), {})
  const libraryVectors = readJsonFile(path.join(dir, 'library-vectors.json'), {})

  const byType = {}
  const tracks = new Map()
  let previews = 0, technical = 0
  for (const e of events) {
    const type = String(e?.type || '')
    byType[type] = (byType[type] || 0) + 1
    if (e?.preview) previews++
    if (e?.technical) technical++
    if (!e?.artist && !e?.title) continue
    const key = normalizeKey(e.artist, e.title)
    const cur = tracks.get(key) || { artist: e.artist || '', title: e.title || '', types: [], maxRatio: 0, liked: false, finished: false }
    cur.types.push(type)
    if (Number.isFinite(Number(e.ratio))) cur.maxRatio = Math.max(cur.maxRatio, Number(e.ratio))
    if (type === 'like') cur.liked = true
    if (type === 'finish') cur.finished = true
    tracks.set(key, cur)
  }
  let good = 0, quick = 0, partial = 0
  for (const t of tracks.values()) {
    if (t.liked || t.finished || t.maxRatio >= 0.5) good++
    else if (t.maxRatio < 0.15) quick++
    else partial++
  }

  const historySources = {}
  let historyOnline = 0
  for (const h of history) {
    const src = String(h?.source || 'unknown')
    historySources[src] = (historySources[src] || 0) + 1
    if (['itunes', 'deezer', 'soundcloud'].includes(src)) historyOnline++
  }

  const catalogLangs = langCounts(model.rows)
  const catalogTags = {}
  for (const row of model.rows) {
    const tag = row.tag || 'unknown'
    catalogTags[tag] = (catalogTags[tag] || 0) + 1
  }

  const playlists = []
  const tracksByPlaylist = new Map()
  for (const p of rawPlaylists) {
    const list = Array.isArray(p?.tracks) ? p.tracks : []
    tracksByPlaylist.set(p.id, list)
    playlists.push(describePlaylist(p, model, memo))
  }

  return {
    dir,
    catalog: {
      totalTracks: model.totalTracks || model.count,
      vectors: model.count,
      error: model.error || '',
      langs: catalogLangs.langs,
      ruShare: catalogLangs.ruShare,
      tagsTop: Object.fromEntries(Object.entries(catalogTags).sort((a, b) => b[1] - a[1]).slice(0, 12)),
    },
    onboarding: {
      artists: Array.isArray(onboarding.artists) ? onboarding.artists : [],
      clusterIds: Array.isArray(onboarding.clusterIds) ? onboarding.clusterIds : [],
      tags: Array.isArray(onboarding.tags) ? onboarding.tags : [],
      playlistIds: Array.isArray(onboarding.playlistIds) ? onboarding.playlistIds : [],
    },
    profile: profile ? { evidence: Number(profile.evidence) || 0, artists: Number(profile.artists) || 0, clusters: Number(profile.clusters) || 0, hasVec: Array.isArray(profile.vec) && profile.vec.length > 0 } : null,
    listen: {
      events: events.length,
      byType,
      uniqueTracks: tracks.size,
      goodTracks: good,
      quickSkips: quick,
      partialTracks: partial,
      previews,
      technical,
    },
    history: { count: history.length, sources: historySources, onlineCount: historyOnline, recent: history.slice(0, 60) },
    playlists,
    tracksByPlaylist,
    seedVectors: memo.size,
    rawSeedVectors: Object.keys(memoRaw || {}).length,
    libraryVectors: Object.keys(libraryVectors || {}).length,
    unplayable: Object.keys(unplayable || {}).length,
    qualityOffline: waveQualityFromEvents(events),
  }
}

/** Покрытие и язык одного плейлиста: сколько треков волна реально «видит». */
function describePlaylist(p, model, memo) {
  const list = Array.isArray(p?.tracks) ? p.tracks : []
  let catalogMatched = 0, catalogWithVector = 0, memoMatched = 0, reachable = 0
  const tags = {}
  for (const t of list) {
    const key = normalizeKey(t.artist, t.title)
    const row = model.byKey.get(key)
    if (row) {
      catalogMatched++
      catalogWithVector++
      if (row.tag) tags[row.tag] = (tags[row.tag] || 0) + 1
      reachable++
    } else if (memo.has(key)) {
      memoMatched++
      reachable++
    }
  }
  const lc = langCounts(list)
  return {
    id: String(p?.id || ''), name: String(p?.name || 'Плейлист'), total: list.length,
    catalogMatched, catalogWithVector, memoMatched, reachable,
    reachableShare: list.length ? reachable / list.length : null,
    ruShare: lc.ruShare, dominantLang: lc.dominant, langs: lc.langs,
    tagsTop: Object.fromEntries(Object.entries(tags).sort((a, b) => b[1] - a[1]).slice(0, 8)),
    ymSource: p?.ymSource || null,
  }
}

/** «.../playlists/ps.<uuid>?utm...» или голый id → id плейлиста Яндекса. */
export function parseYandexPlaylistRef(ref) {
  const s = String(ref || '').trim()
  if (!s) return null
  const m = s.match(/\/playlists\/((?:[a-z]{2}\.)?[0-9a-f-]{20,})/i)
  if (m) return m[1]
  if (/^(?:[a-z]{2}\.)?[0-9a-f-]{20,}$/i.test(s)) return s
  return null
}

/** Ответ публичного API Яндекса /playlist/<id> → плейлист в форме хранилища Mango. */
export function yandexPlaylistFromJson(json, id) {
  const r = json?.result || {}
  const tracks = (Array.isArray(r.tracks) ? r.tracks : []).map((e) => {
    const t = e?.track || e || {}
    const artist = (Array.isArray(t.artists) ? t.artists : []).map((a) => a?.name).filter(Boolean).join(', ')
    const out = { id: t.id != null ? 'ym:' + t.id : '', artist, title: String(t.title || '') }
    if (t.album?.title) out.album = String(t.album.title)
    if (Number.isFinite(Number(t.durationMs)) && Number(t.durationMs) > 0) out.duration = Math.round(Number(t.durationMs) / 1000)
    return out
  }).filter((t) => t.title && t.artist)
  return {
    id: 'ext:' + id,
    name: String(r.title || 'Плейлист Яндекс Музыки'),
    tracks,
    ymSource: 'ym:' + id,
  }
}

/** Публичный API Яндекса отдаёт расшаренный плейлист по id без токена. */
export async function fetchYandexPlaylist(ref, { fetchImpl = fetch } = {}) {
  const id = parseYandexPlaylistRef(ref)
  if (!id) throw new Error('не похоже на ссылку или id плейлиста Яндекс Музыки: ' + ref)
  const res = await fetchImpl('https://api.music.yandex.net/playlist/' + encodeURIComponent(id), {
    headers: { 'User-Agent': 'MangoMusic-agent/' + AGENT_VERSION },
    signal: AbortSignal.timeout(30000),
  })
  if (!res.ok) throw new Error('Яндекс Музыка не отдала плейлист ' + id + ': HTTP ' + res.status)
  const json = await res.json()
  if (!json?.result) throw new Error('пустой ответ по плейлисту ' + id)
  return yandexPlaylistFromJson(json, id)
}

/** Внешние плейлисты (--playlist) добавляются в копию профиля для хаба. */
export function mergePlaylistStore(store, extraPlaylists = []) {
  const isArray = Array.isArray(store)
  const base = isArray ? { playlists: store } : { ...(store || {}) }
  const playlists = Array.isArray(base.playlists) ? [...base.playlists] : []
  for (const p of extraPlaylists || []) {
    const i = playlists.findIndex((x) => x && x.id === p.id)
    if (i >= 0) playlists[i] = { ...playlists[i], ...p }
    else playlists.push(p)
  }
  base.playlists = playlists
  return base
}

/** Копия волнового /wave/quality (hub-server.mjs), чтобы работало и по файлам. */
export function waveQualityFromEvents(events) {
  const stats = { starts: 0, finishes: 0, skips: 0, saves: 0, rapidSkips: 0 }
  let active = null
  for (const e of events || []) {
    const key = trackKey(e.artist, e.title)
    if (e.type === 'start') {
      active = e.personalWave && !e.station && !e.preview && !e.selected ? { key } : null
      if (active) stats.starts++
    } else if (active && !e.preview && active.key === key) {
      if (e.type === 'like' && !active.saved) { stats.saves++; active.saved = true }
      if (!active.ended && (e.type === 'finish' || e.type === 'skip')) {
        if (e.type === 'skip') {
          stats.skips++
          const ratio = playedRatio(e)
          if (ratio != null && ratio < 0.15) stats.rapidSkips++
        }
        else if ((playedRatio(e) ?? 1) >= 0.8) stats.finishes++
        active.ended = true
      }
    }
  }
  const rate = (n) => (stats.starts ? n / stats.starts : null)
  return { ...stats, finishRate: rate(stats.finishes), skipRate: rate(stats.skips), saveRate: rate(stats.saves) }
}

export function isOnlineResult(r) {
  if (!r) return false
  if (r.online === true) return true
  const src = String(r.source || '').toLowerCase()
  return src === 'itunes' || src === 'deezer' || src === 'soundcloud'
}

function resultRow(result, model) {
  if (!result) return null
  const rawId = String(result.id ?? result.catalogId ?? '').replace(/^cat:/, '')
  const numId = Number(rawId)
  if (Number.isFinite(numId) && numId > 0 && model?.byId?.has(numId)) return model.byId.get(numId)
  return model?.byKey?.get(normalizeKey(result.artist, result.title)) || null
}

/**
 * Метрики выдачи: близость (заявленная и офлайн-перцентиль), язык, онлайн,
 * разнообразие артистов и жанров, позиция сида.
 */
export function evaluateResults(results, { model = null, seedVectors = null, seedKey = '', seedKeys = [], lang = null } = {}) {
  const list = Array.isArray(results) ? results : []
  const top10 = list.slice(0, 10)
  const sims = list.map((r) => Number(r.why?.similarity ?? r.score)).filter(Number.isFinite)
  const top10Sims = top10.map((r) => Number(r.why?.similarity ?? r.score)).filter(Number.isFinite)
  const langs = list.map((r) => trackLang(r.artist, r.title)).filter(Boolean)
  const top10Langs = top10.map((r) => trackLang(r.artist, r.title)).filter(Boolean)
  const langMatch = lang && langs.length ? langs.filter((l) => l === lang).length / langs.length : null
  const langTop10Match = lang && top10Langs.length ? top10Langs.filter((l) => l === lang).length / top10Langs.length : null
  const ruShare = list.length ? list.filter((r) => trackLang(r.artist, r.title) === 'ru').length / list.length : null
  const onlineShare = list.length ? list.filter(isOnlineResult).length / list.length : null
  const tags = {}
  for (const r of list) {
    const row = resultRow(r, model)
    const tag = (row && row.tag) || r.tag || 'unknown'
    tags[tag] = (tags[tag] || 0) + 1
  }
  const uniqueArtistsAll = new Set(list.map((r) => String(r.artist || '').trim().toLowerCase()).filter(Boolean)).size
  const uniqueArtists10 = new Set(top10.map((r) => String(r.artist || '').trim().toLowerCase()).filter(Boolean)).size
  let selfIndex = -1
  if (seedKey) selfIndex = list.findIndex((r) => normalizeKey(r.artist, r.title) === seedKey)
  const seedSet = new Set(seedKeys || [])
  const seedHits = seedSet.size ? list.filter((r) => seedSet.has(normalizeKey(r.artist, r.title))).length : 0

  let top10Percentile = null
  let offlineTop10Sim = null
  const c = centroid(Array.isArray(seedVectors) ? seedVectors : (seedVectors ? [seedVectors] : []))
  if (c && model && model.rows && model.rows.length) {
    const cn = vectorNorm(c)
    const simsAll = model.rows.map((row) => {
      let dot = 0
      for (let i = 0; i < c.length; i++) dot += c[i] * row.vec[i]
      return dot / (cn * row.norm || 1)
    })
    const sorted = simsAll.slice().sort((a, b) => a - b)
    const pcts = []
    const offSims = []
    for (const r of top10) {
      const row = resultRow(r, model)
      if (!row) continue
      const sim = cosine(c, row.vec)
      if (sim == null) continue
      offSims.push(sim)
      const pct = percentileRank(sorted, sim)
      if (pct != null) pcts.push(pct)
    }
    if (pcts.length) top10Percentile = average(pcts)
    if (offSims.length) offlineTop10Sim = average(offSims)
  }

  return {
    count: list.length,
    meanSim: round(average(sims)),
    top10Sim: round(average(top10Sims)),
    offlineTop10Sim: round(offlineTop10Sim),
    top10Percentile: round(top10Percentile, 1),
    langMatch: round(langMatch),
    langTop10Match: round(langTop10Match),
    ruShare: round(ruShare),
    onlineShare: round(onlineShare),
    onlineCount: list.filter(isOnlineResult).length,
    uniqueArtists10,
    uniqueArtistsAll,
    tagsTop: Object.fromEntries(Object.entries(tags).sort((a, b) => b[1] - a[1]).slice(0, 8)),
    selfIndex,
    seedHits,
  }
}

async function fetchJson(url, { timeoutMs = 30000, method = 'GET', body = null, headers = {} } = {}) {
  const init = { method, signal: AbortSignal.timeout(timeoutMs), headers: { ...headers } }
  if (body != null) {
    init.body = typeof body === 'string' ? body : JSON.stringify(body)
    if (!init.headers['Content-Type']) init.headers['Content-Type'] = 'application/json'
  }
  const res = await fetch(url, init)
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* не JSON */ }
  if (!res.ok) {
    const err = new Error((json && (json.error || json.code)) || ('HTTP ' + res.status))
    err.status = res.status
    err.body = json || text.slice(0, 300)
    throw err
  }
  return json
}

/** Живая проба доставки: первые 4 КБ через /yt-audio. Звук не проигрывается. */
export async function probeDeliveryTrack(hubUrl, track, { timeoutMs = 60000, retries = 2, retryDelayMs = 1500 } = {}) {
  const base = hubUrl.replace(/\/$/, '')
  const url = base + '/yt-audio?artist=' + encodeURIComponent(track.artist || '') +
    '&title=' + encodeURIComponent(track.title || '') + '&q=high&prepare=1'
  let last = null
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await delay(retryDelayMs * attempt)
    const t0 = Date.now()
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    try {
      const res = await fetch(url, { headers: { Range: 'bytes=0-4095' }, signal: ctrl.signal })
      const ctype = String(res.headers.get('content-type') || '')
      if (res.status >= 200 && res.status < 300 && /^audio\//i.test(ctype)) {
        let bytes = 0
        let ttfbMs = null
        if (res.body) {
          const reader = res.body.getReader()
          try {
            while (bytes < 4096) {
              const { value, done } = await reader.read()
              if (done) break
              if (value && value.length) {
                if (ttfbMs == null) ttfbMs = Date.now() - t0
                bytes += value.length
              }
            }
          } finally { try { await reader.cancel() } catch { /* уже закрыт */ } }
        }
        clearTimeout(timer)
        if (bytes > 0) {
          return {
            ok: true, firstTry: attempt === 0, attempts: attempt + 1, busyRetries: attempt,
            status: res.status, ctype, bytes, ttfbMs: ttfbMs ?? (Date.now() - t0),
            error: '',
          }
        }
        last = { ok: false, firstTry: false, attempts: attempt + 1, busyRetries: attempt, status: res.status, ctype, bytes: 0, ttfbMs: null, busy: false, error: 'пустой аудио-ответ' }
        return last
      }
      const text = await res.text().catch(() => '')
      clearTimeout(timer)
      const busy = /"busy"\s*:\s*true/.test(text)
      last = {
        ok: false, firstTry: false, attempts: attempt + 1, busyRetries: attempt,
        status: res.status, ctype, bytes: 0, ttfbMs: null, busy,
        error: (text || ctype || ('HTTP ' + res.status)).slice(0, 180),
      }
      if (!busy) return last
    } catch (e) {
      clearTimeout(timer)
      const aborted = e && (e.name === 'AbortError' || e.name === 'TimeoutError')
      last = {
        ok: false, firstTry: false, attempts: attempt + 1, busyRetries: attempt,
        status: 0, ctype: '', bytes: 0, ttfbMs: null, busy: false,
        error: aborted ? 'timeout ' + timeoutMs + ' мс' : String((e && e.message) || e).slice(0, 180),
      }
      if (aborted) return last
    }
  }
  return last
}

export function deliveryCandidates(data, waveResults = [], n = 6) {
  const out = []
  const seen = new Set()
  const add = (t, origin) => {
    if (!t || !t.artist || !t.title) return
    if (t.songId || t.scUrl) return
    const key = normalizeKey(t.artist, t.title)
    if (!key || key === '|' || seen.has(key)) return
    seen.add(key)
    out.push({ artist: String(t.artist), title: String(t.title), origin })
  }
  for (const h of data.history.recent || []) add(h, 'history')
  for (const r of waveResults || []) add(r, 'wave')
  for (const pl of data.playlists || []) {
    for (const t of sampleEvenly(data.tracksByPlaylist.get(pl.id) || [], 12)) add(t, 'playlist')
  }
  return out.slice(0, Math.max(0, Number(n) || 0))
}

export async function probeDelivery(hubUrl, candidates, opts = {}) {
  const items = []
  for (let i = 0; i < candidates.length; i++) {
    const t = candidates[i]
    const res = await probeDeliveryTrack(hubUrl, t, opts)
    items.push({ artist: t.artist, title: t.title, origin: t.origin, ...res })
    if (i < candidates.length - 1) await delay(250)
  }
  const ok = items.filter((x) => x.ok)
  const firstTryOk = items.filter((x) => x.ok && x.firstTry)
  const ttfb = ok.map((x) => x.ttfbMs).filter(Number.isFinite)
  return {
    skipped: false,
    count: items.length,
    ok: ok.length,
    firstTryOk: firstTryOk.length,
    successRate: items.length ? ok.length / items.length : null,
    firstTryRate: items.length ? firstTryOk.length / items.length : null,
    busyAttempts: items.filter((x) => !x.firstTry && x.ok).length,
    busyRate: items.length ? items.filter((x) => x.busy || (!x.firstTry && x.ok)).length / items.length : null,
    ttfbP50Ms: median(ttfb),
    ttfbP90Ms: percentile(ttfb, 0.9),
    items,
  }
}

function pickSeeds(data, limit) {
  const preferred = data.playlists.slice().sort((a, b) => b.total - a.total)[0]
  if (preferred) {
    const list = data.tracksByPlaylist.get(preferred.id) || []
    return { source: 'playlist:' + preferred.name, playlistId: preferred.id, tracks: sampleEvenly(list, limit) }
  }
  if (data.history.count) {
    const uniq = []
    const seen = new Set()
    for (const h of data.history.recent) {
      if (!h.artist || !h.title) continue
      const k = normalizeKey(h.artist, h.title)
      if (seen.has(k)) continue
      seen.add(k)
      uniq.push({ artist: h.artist, title: h.title })
    }
    return { source: 'history', playlistId: null, tracks: sampleEvenly(uniq, limit) }
  }
  return { source: 'none', playlistId: null, tracks: [] }
}

/**
 * Аудит профиля через уже поднятый хаб. Профиль читается офлайн, хаб должен
 * смотреть в копию профиля (см. withProfileHub) — исходные данные не меняются.
 */
export async function auditHub({ hubUrl, profileDir, hubDataDir = profileDir, embedderUrl = null, opts = {} }) {
  const base = hubUrl.replace(/\/$/, '')
  const seedsLimit = Math.max(0, Number(opts.seeds ?? 10))
  const playlistLimit = Math.max(0, Number(opts.playlists ?? 2))
  const deliverySample = Math.max(0, Number(opts.deliverySample ?? 6))
  const timeoutMs = Math.max(1000, Number(opts.timeoutMs ?? 240000))
  const memoWaitMs = Math.max(0, Number(opts.memoWaitMs ?? 2300))
  const model = loadVectorModel(profileDir)
  let memo = loadMemoVectors(profileDir)
  const data = analyzeProfileFiles(profileDir, model, memo)
  const extraPlaylists = Array.isArray(opts.extraPlaylists) ? opts.extraPlaylists : []
  const extraIds = new Set(extraPlaylists.map((p) => p && p.id).filter(Boolean))
  const describedExtra = []
  for (const p of extraPlaylists) {
    const info = describePlaylist(p, model, memo)
    describedExtra.push(info)
    data.tracksByPlaylist.set(p.id, Array.isArray(p.tracks) ? p.tracks : [])
  }
  // Копия профиля для хаба уже содержит внешние плейлисты в catalog-playlists.json,
  // поэтому analyzeProfileFiles видит их как обычные. Отделяем их от собственных,
  // иначе --playlist проверялся бы дважды, а лимит --playlists съедался копией.
  data.playlists = [...data.playlists.filter((p) => !extraIds.has(p.id)), ...describedExtra]
  const health = await fetchJson(base + '/health', { timeoutMs: 5000 }).catch((e) => ({ error: String((e && e.message) || e) }))

  // --- 1. волна по плейлистам
  const playlistRuns = []
  const ownPlaylists = data.playlists.filter((p) => !extraIds.has(p.id))
  const auditPlaylists = [...ownPlaylists.slice(0, playlistLimit), ...describedExtra]
  for (const pl of auditPlaylists) {
    const tracks = data.tracksByPlaylist.get(pl.id) || []
    const t0 = Date.now()
    let json = null, error = '', status = 0
    try {
      const res = await fetch(base + '/wave-playlist?limit=24&playlistId=' + encodeURIComponent(pl.id), { signal: AbortSignal.timeout(timeoutMs) })
      status = res.status
      json = await res.json()
      if (!res.ok) error = json?.error || ('HTTP ' + res.status)
    } catch (e) { error = String((e && e.message) || e) }
    playlistRuns.push({
      playlist: pl, latencyMs: Date.now() - t0, status, error: error || json?.error || '',
      hubSeeds: Number(json?.seeds) || 0, results: Array.isArray(json?.results) ? json.results : [],
      first8: tracks.slice(0, 8),
    })
  }

  // --- 2. волна по трекам
  const seedPick = pickSeeds(data, seedsLimit)
  const trackRuns = []
  for (const seed of seedPick.tracks) {
    const key = normalizeKey(seed.artist, seed.title)
    const offlineReachable = Boolean(model.byKey.has(key) || memo.has(key))
    if (!offlineReachable && !embedderUrl) {
      trackRuns.push({ seed, offlineReachable, skipped: 'нет эмбеддера: сид не в каталоге и не в кэше', ok: false })
      continue
    }
    const q = 'limit=20&novelty=0.3&salt=42&seedArtist=' + encodeURIComponent(seed.artist || '') +
      '&seedTitle=' + encodeURIComponent(seed.title || '')
    const t0 = Date.now()
    let json = null, error = '', status = 0
    try {
      const res = await fetch(base + '/wave?' + q, { signal: AbortSignal.timeout(timeoutMs) })
      status = res.status
      json = await res.json()
      if (!res.ok) error = json?.error || ('HTTP ' + res.status)
    } catch (e) { error = String((e && e.message) || e) }
    const results = Array.isArray(json?.results) ? json.results : []
    trackRuns.push({
      seed, offlineReachable, latencyMs: Date.now() - t0, status, ok: results.length > 0,
      error: error || (results.length ? '' : (json?.error || json?.degraded || 'пустая выдача')),
      results,
    })
  }

  // --- 3. персональная волна и /wave/quality
  let personal = null
  if (data.listen.events > 0 && !opts.noPersonal) {
    const t0 = Date.now()
    let json = null, error = '', status = 0
    try {
      const res = await fetch(base + '/wave?limit=24&salt=1', { signal: AbortSignal.timeout(timeoutMs) })
      status = res.status
      json = await res.json()
      if (!res.ok) error = json?.error || ('HTTP ' + res.status)
    } catch (e) { error = String((e && e.message) || e) }
    personal = {
      latencyMs: Date.now() - t0, status, error: error || json?.error || '',
      results: Array.isArray(json?.results) ? json.results : [],
      onlineCount: Number(json?.onlineCount) || 0, localCount: Number(json?.localCount) || 0,
      evidence: json?.evidence ?? null, ready: json?.ready ?? null, source: json?.source || '',
      degraded: json?.degraded || null,
    }
  }
  let quality = data.qualityOffline
  try {
    const hubQuality = await fetchJson(base + '/wave/quality', { timeoutMs: 5000 })
    if (hubQuality && Number.isFinite(Number(hubQuality.starts))) {
      quality = {
        starts: Number(hubQuality.starts), finishes: Number(hubQuality.finishes),
        skips: Number(hubQuality.skips), saves: Number(hubQuality.saves),
        finishRate: hubQuality.finishRate ?? null, skipRate: hubQuality.skipRate ?? null, saveRate: hubQuality.saveRate ?? null,
        rapidSkips: Number(hubQuality.rapidSkips) || 0,
      }
    }
  } catch { /* оставляем офлайн-расчёт */ }

  // --- 4. доставка
  const waveForDelivery = [
    ...(playlistRuns[0]?.results || []),
    ...(personal?.results || []),
    ...(trackRuns.find((r) => r.results?.length)?.results || []),
  ]
  const candidates = deliveryCandidates(data, waveForDelivery, deliverySample)
  let delivery = { skipped: true, count: 0, items: [] }
  if (deliverySample > 0 && candidates.length && !opts.noDelivery) {
    delivery = await probeDelivery(base, candidates, { timeoutMs: Math.max(10000, Number(opts.deliveryTimeoutMs ?? 60000)) })
  }

  // seed-векторы хаб пишет в каталог, на котором запущен (копия профиля),
  // с задержкой 2 с — перечитываем именно оттуда, а не из исходного профиля.
  if (trackRuns.some((r) => r.results?.length && !r.offlineReachable) || playlistRuns.some((r) => r.results?.length)) {
    if (memoWaitMs) await delay(memoWaitMs)
    memo = loadMemoVectors(hubDataDir || profileDir)
  }

  // --- 5. пересчёт метрик с векторами
  const playlistMetrics = playlistRuns.map((run) => {
    const seedVecs = run.first8.map((t) => model.byKey.get(normalizeKey(t.artist, t.title))?.vec || memo.get(normalizeKey(t.artist, t.title))).filter(Boolean)
    const seedKeys = run.first8.map((t) => normalizeKey(t.artist, t.title))
    const ev = evaluateResults(run.results, {
      model, seedVectors: seedVecs, seedKeys, lang: run.playlist.dominantLang,
    })
    return {
      id: run.playlist.id, name: run.playlist.name, total: run.playlist.total,
      reachable: run.playlist.reachable, reachableShare: run.playlist.reachableShare,
      catalogMatched: run.playlist.catalogMatched, memoMatched: run.playlist.memoMatched,
      dominantLang: run.playlist.dominantLang,
      hubSeeds: run.hubSeeds, seedVectorsUsed: seedVecs.length, latencyMs: run.latencyMs, error: run.error,
      status: run.status, ...ev,
      // В ev.ruShare — доля русских в ВЫДАЧЕ; в отчёте ruShare плейлиста
      // означает сам плейлист (по нему проверка языка и строка «русских в плейлисте»).
      ruShare: run.playlist.ruShare,
      top5: run.results.slice(0, 5).map((r) => ({ artist: r.artist, title: r.title, source: r.source || '' })),
    }
  })

  const trackMetrics = trackRuns.map((run) => {
    const key = normalizeKey(run.seed.artist, run.seed.title)
    const seedVec = model.byKey.get(key)?.vec || memo.get(key) || null
    const seedLang = trackLang(run.seed.artist, run.seed.title)
    const ev = run.results?.length ? evaluateResults(run.results, { model, seedVectors: seedVec ? [seedVec] : null, seedKey: key, lang: seedLang }) : null
    return {
      artist: run.seed.artist, title: run.seed.title, seedLang, offlineReachable: !!run.offlineReachable,
      skipped: run.skipped || '', latencyMs: run.latencyMs ?? null, status: run.status ?? 0,
      ok: !!run.ok, error: run.error || '',
      resultCount: run.results?.length || 0,
      ...(ev || { count: 0, selfIndex: -1, top10Percentile: null, langMatch: null, onlineShare: null }),
      top5: (run.results || []).slice(0, 5).map((r) => ({ artist: r.artist, title: r.title, source: r.source || '' })),
    }
  })

  let personalMetrics = null
  if (personal) {
    const prof = readJsonFile(path.join(profileDir, 'taste-onboarding.json'), null)
    const profVec = Array.isArray(prof?.vec) && prof.vec.length ? Float32Array.from(prof.vec) : null
    const ev = personal.results.length ? evaluateResults(personal.results, { model, seedVectors: profVec ? [profVec] : null }) : null
    personalMetrics = {
      latencyMs: personal.latencyMs, status: personal.status, error: personal.error,
      resultCount: personal.results.length, onlineCount: personal.onlineCount, localCount: personal.localCount,
      evidence: personal.evidence, ready: personal.ready, source: personal.source, degraded: personal.degraded,
      ...(ev || { count: 0, top10Percentile: null, onlineShare: null, langMatch: null }),
      top5: personal.results.slice(0, 5).map((r) => ({ artist: r.artist, title: r.title, source: r.source || '' })),
    }
  }

  const publicData = {
    catalog: data.catalog, onboarding: data.onboarding, profile: data.profile,
    listen: data.listen, history: { count: data.history.count, sources: data.history.sources, onlineCount: data.history.onlineCount },
    playlists: data.playlists, seedVectors: data.seedVectors, libraryVectors: data.libraryVectors,
    unplayable: data.unplayable,
  }

  return {
    dir: profileDir,
    health,
    offline: publicData,
    metrics: {
      playlists: playlistMetrics,
      trackWave: {
        source: seedPick.source, sampled: seedPick.tracks.length,
        attempted: trackMetrics.filter((r) => !r.skipped).length,
        ok: trackMetrics.filter((r) => r.ok).length,
        skipped: trackMetrics.filter((r) => r.skipped).length,
        items: trackMetrics,
      },
      personal: personalMetrics,
      quality,
      delivery,
    },
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port
      srv.close(() => resolve(port))
    })
  })
}

function copyProfileDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true })
  const skip = new Set(['tmp', 'cache', 'models', 'webview', 'node_modules'])
  const skipFiles = new Set(['navidrome.db', 'navidrome.db-wal', 'navidrome.db-shm', 'mango-crash.log'])
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.isDirectory()) { if (!skip.has(entry.name)) continue; continue }
    if (!entry.isFile() || skipFiles.has(entry.name)) continue
    if (entry.name.endsWith('-wal') || entry.name.endsWith('-shm')) continue // переносим после основного файла
    fs.copyFileSync(path.join(src, entry.name), path.join(dst, entry.name))
  }
  for (const suffix of ['-wal', '-shm']) {
    try {
      const names = fs.readdirSync(src).filter((n) => n.endsWith(suffix) && !skipFiles.has(n))
      for (const n of names) fs.copyFileSync(path.join(src, n), path.join(dst, n))
    } catch { /* нет WAL — не страшно */ }
  }
  if (!fs.existsSync(path.join(dst, 'catalog.db'))) {
    const seed = path.join(ROOT, 'catalog-seed.db')
    if (fs.existsSync(seed)) fs.copyFileSync(seed, path.join(dst, 'catalog.db'))
  }
}

/**
 * Поднять изолированный хаб для профиля (копия + отдельный порт + кэши).
 * Колбэк получает hubUrl; после завершения процесс и временные файлы убираются.
 */
export async function withProfileHub(profileDir, { embedderUrl = null, copy = true, workDir = null, label = 'profile', extraEnv = {}, extraPlaylists = [] } = {}, fn) {
  const work = fs.mkdtempSync(path.join(workDir || os.tmpdir(), 'mango-agent-'))
  const dataDir = copy ? path.join(work, 'profile') : profileDir
  let child = null
  let logTail = ''
  try {
    if (copy) copyProfileDir(profileDir, dataDir)
    if (copy && extraPlaylists.length) {
      const file = path.join(dataDir, 'catalog-playlists.json')
      const store = readJsonFile(file, { playlists: [] })
      fs.mkdirSync(dataDir, { recursive: true })
      fs.writeFileSync(file, JSON.stringify(mergePlaylistStore(store, extraPlaylists)))
    }
    if (!fs.existsSync(path.join(dataDir, 'catalog.db'))) throw new Error('в профиле нет catalog.db: ' + profileDir)
    const port = await freePort()
    const env = {
      ...process.env,
      MANGO_DATA_DIR: dataDir,
      MANGO_AUDIO_CACHE: path.join(work, 'audio'),
      MANGO_LIBRARY: path.join(work, 'library'),
      MANGO_STAGING: path.join(work, 'staging'),
      MANGO_HUB_PORT: String(port),
      EMBEDDER_URL: embedderUrl || 'http://127.0.0.1:9',
      YT_WARM_MAX: '0',
      GROW_CAP: '1',
      YTDLP_TIMEOUT: '1',
      ...extraEnv,
    }
    child = spawn(process.execPath, [path.join(ROOT, 'tools', 'hub-server.mjs')], {
      cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    })
    const append = (chunk) => {
      logTail = (logTail + String(chunk)).slice(-6000)
    }
    child.stdout.on('data', append)
    child.stderr.on('data', append)
    const hubUrl = 'http://127.0.0.1:' + port
    let up = false
    const deadline = Date.now() + 30000
    while (Date.now() < deadline) {
      if (child.exitCode !== null) break
      try {
        const h = await fetchJson(hubUrl + '/health', { timeoutMs: 1500 })
        if (h && h.ok) { up = true; break }
      } catch { /* ещё стартует */ }
      await delay(250)
    }
    if (!up) {
      const tail = logTail.trim().split(/\r?\n/).slice(-8).join(' | ')
      throw new Error('хаб не поднялся' + (tail ? ': ' + tail : ''))
    }
    return await fn({ hubUrl, dataDir, workDir: work, logTail: () => logTail })
  } finally {
    if (child && child.exitCode === null) {
      try { child.kill() } catch { /* уже мёртв */ }
      for (let i = 0; i < 20 && child.exitCode === null; i++) await delay(100)
      if (child.exitCode === null) { try { child.kill('SIGKILL') } catch { /* игнор */ } }
    }
    try { fs.rmSync(work, { recursive: true, force: true }) } catch { /* временные файлы не критичны */ }
  }
}

/** Один реальный профиль: копия → хаб → auditHub. */
export async function auditProfile(profileDir, { embedderUrl = null, opts = {} } = {}) {
  const id = opts.id || path.basename(profileDir)
  try {
    const extraPlaylists = Array.isArray(opts.extraPlaylists) ? opts.extraPlaylists : []
    const result = await withProfileHub(profileDir, { embedderUrl, copy: true, workDir: opts.workDir, extraPlaylists }, async ({ hubUrl, dataDir }) => {
      const res = await auditHub({ hubUrl, profileDir: dataDir, hubDataDir: dataDir, embedderUrl, opts })
      return { ...res, dir: profileDir }
    })
    return { id, dir: profileDir, error: '', ...result }
  } catch (e) {
    return {
      id, dir: profileDir, error: String((e && e.message) || e),
      offline: null,
      metrics: { playlists: [], trackWave: { source: 'none', sampled: 0, attempted: 0, ok: 0, skipped: 0, items: [] }, personal: null, quality: null, delivery: { skipped: true, count: 0, items: [] } },
    }
  }
}

/** Синтетическая персона: свежий профиль из catalog-seed.db + онбординг по жанрам. */
export async function auditPersona(persona, { embedderUrl = null, deliverySample = 2, timeoutMs = 120000, workDir = null } = {}) {
  const work = fs.mkdtempSync(path.join(workDir || os.tmpdir(), 'mango-agent-persona-'))
  const profileDir = path.join(work, 'profile')
  fs.mkdirSync(profileDir, { recursive: true })
  const seed = path.join(ROOT, 'catalog-seed.db')
  const base = { id: persona.id, label: persona.label, clustersRequested: persona.clusters.slice(), error: '' }
  try {
    if (!fs.existsSync(seed)) throw new Error('нет catalog-seed.db — персоны недоступны')
    fs.copyFileSync(seed, path.join(profileDir, 'catalog.db'))
    fs.writeFileSync(path.join(profileDir, 'listen.json'), JSON.stringify({ v: 2, events: [] }))
    fs.writeFileSync(path.join(profileDir, 'history.json'), '[]')
    fs.writeFileSync(path.join(profileDir, 'catalog-playlists.json'), JSON.stringify({ playlists: [] }))
    const result = await withProfileHub(profileDir, { embedderUrl, copy: false, workDir, extraEnv: {} }, async ({ hubUrl, dataDir }) => {
      const clustersJson = await fetchJson(hubUrl + '/onboarding/clusters', { timeoutMs: timeoutMs })
      const clusters = Array.isArray(clustersJson?.clusters) ? clustersJson.clusters : []
      const picked = []
      for (const label of persona.clusters) {
        const c = clusters.find((x) => x.label === label || x.tag === label || x.tag === String(label).toLowerCase())
        if (c && !picked.some((p) => p.id === c.id)) picked.push(c)
      }
      if (!picked.length) throw new Error('не нашёл жанры онбординга: ' + persona.clusters.join(', '))
      const choiceStart = Date.now()
      await fetchJson(hubUrl + '/onboarding/choice', {
        method: 'POST', timeoutMs: 15000,
        body: { clusterIds: picked.map((c) => c.id), tags: [], artists: [] },
      })
      let progress = null
      for (let i = 0; i < Math.ceil(90000 / 500); i++) {
        await delay(500)
        progress = await fetchJson(hubUrl + '/onboarding/progress', { timeoutMs: 10000 }).catch(() => null)
        if (progress && !progress.running) break
      }
      const onboardingMs = Date.now() - choiceStart
      if (!progress || !progress.saved) throw new Error('онбординг не сохранился: ' + JSON.stringify(progress || {}).slice(0, 160))
      const model = loadVectorModel(dataDir)
      const profile = readJsonFile(path.join(dataDir, 'taste-onboarding.json'), null)
      const profVec = Array.isArray(profile?.vec) && profile.vec.length ? Float32Array.from(profile.vec) : null
      const t0 = Date.now()
      let waveJson = null, error = ''
      try { waveJson = await fetchJson(hubUrl + '/wave?limit=20&onboarding=1&salt=1', { timeoutMs }) } catch (e) { error = String((e && e.message) || e) }
      const results = Array.isArray(waveJson?.results) ? waveJson.results : []
      const ev = evaluateResults(results, { model, seedVectors: profVec ? [profVec] : null, lang: persona.expectLang || null })
      let delivery = { skipped: true, count: 0, items: [] }
      if (deliverySample > 0 && results.length) {
        const candidates = deliveryCandidates({ history: { recent: [] }, playlists: [] }, results, deliverySample)
        delivery = await probeDelivery(hubUrl, candidates, { timeoutMs: 60000 })
      }
      return {
        onboardingMs, clustersUsed: picked.map((c) => ({ id: c.id, label: c.label, tag: c.tag })),
        evidence: profile?.evidence ?? null,
        wave: {
          latencyMs: Date.now() - t0, error: error || waveJson?.error || '',
          onlineCount: Number(waveJson?.onlineCount) || 0, localCount: Number(waveJson?.localCount) || 0,
          ...ev, top5: results.slice(0, 5).map((r) => ({ artist: r.artist, title: r.title, source: r.source || '' })),
        },
        delivery,
      }
    })
    return { ...base, ...result }
  } catch (e) {
    return { ...base, error: String((e && e.message) || e), wave: null, delivery: { skipped: true, count: 0, items: [] } }
  } finally {
    try { fs.rmSync(work, { recursive: true, force: true }) } catch { /* игнор */ }
  }
}

export async function probeEmbedder(url) {
  if (!url) return null
  try {
    const r = await fetch(String(url).replace(/\/$/, '') + '/healthz', { signal: AbortSignal.timeout(2500) })
    if (!r.ok) return null
    const j = await r.json()
    return j && j.state === 'ok' ? String(url).replace(/\/$/, '') : null
  } catch { return null }
}

function pushCheck(checks, check) {
  checks.push({
    id: check.id, scope: check.scope || 'profile', targetId: check.targetId || '',
    name: check.name, status: check.status, value: check.value ?? null,
    target: check.target ?? null, detail: check.detail || '',
  })
}

function statusFrom(value, pass, warn, { higherIsBetter = true, failStrict = false } = {}) {
  if (value == null || !Number.isFinite(Number(value))) return 'skip'
  const v = Number(value)
  if (higherIsBetter) {
    if (v >= pass) return 'pass'
    if (v >= warn) return failStrict ? 'fail' : 'warn'
    return 'fail'
  }
  if (v <= pass) return 'pass'
  if (v <= warn) return failStrict ? 'fail' : 'warn'
  return 'fail'
}

/** Построить проверки по результатам профилей и персон. */
export function buildChecks(report) {
  const checks = []
  for (const p of report.profiles || []) {
    const tag = p.id
    if (p.error) {
      pushCheck(checks, { id: 'profile.load', targetId: tag, name: 'Профиль проверен', status: 'fail', detail: p.error })
      continue
    }
    const m = p.metrics || {}
    const tw = m.trackWave || { items: [] }
    const attempted = (tw.items || []).filter((r) => !r.skipped)
    const ok = attempted.filter((r) => r.ok)

    if (attempted.length) {
      const rate = ok.length / attempted.length
      pushCheck(checks, {
        id: 'wave.track.resolve', targetId: tag, name: 'Волна по треку собирается',
        status: statusFrom(rate, BARS.trackResolve, BARS.trackResolveWarn),
        value: round(rate), target: '≥ ' + BARS.trackResolve,
        detail: ok.length + '/' + attempted.length + ' сидов' + (attempted.length - ok.length ? '; пусто: ' + attempted.filter((r) => !r.ok).map((r) => r.artist + ' — ' + r.title).slice(0, 4).join('; ') : ''),
      })
      const selfTop = ok.filter((r) => r.selfIndex === 0).length
      pushCheck(checks, {
        id: 'wave.track.self', targetId: tag, name: 'Сид не стоит первым в своей волне',
        status: ok.length ? (selfTop === 0 ? 'pass' : 'fail') : 'skip',
        value: selfTop, target: '0 сидов на #1',
        detail: selfTop ? ok.filter((r) => r.selfIndex === 0).map((r) => r.artist + ' — ' + r.title).join('; ') : '',
      })
      const ruRuns = ok.filter((r) => r.seedLang === 'ru' && Number.isFinite(Number(r.langMatch)))
      if (ruRuns.length) {
        const avg = average(ruRuns.map((r) => Number(r.langMatch)))
        pushCheck(checks, {
          id: 'wave.track.lang', targetId: tag, name: 'Русский сид → русская волна',
          status: statusFrom(avg, BARS.trackLangRu, BARS.trackLangRuWarn),
          value: round(avg), target: '≥ ' + BARS.trackLangRu,
          detail: ruRuns.length + ' рус. сидов; худший ' + Math.round(Math.min(...ruRuns.map((r) => r.langMatch)) * 100) + '%',
        })
      }
      const uncovered = ok.filter((r) => !r.offlineReachable)
      if (uncovered.length) {
        const avg = average(uncovered.map((r) => Number(r.onlineShare) || 0)) || 0
        pushCheck(checks, {
          id: 'wave.track.online', targetId: tag, name: 'Волна по треку вне каталога добирает онлайн',
          status: avg >= BARS.trackOnlineIfUncovered ? 'pass' : 'fail',
          value: round(avg), target: '≥ ' + BARS.trackOnlineIfUncovered,
          detail: uncovered.length + ' сидов вне каталога/кэша; онлайн-доля в среднем ' + Math.round(avg * 100) + '%',
        })
      }
      const pcts = ok.map((r) => Number(r.top10Percentile)).filter(Number.isFinite)
      if (pcts.length) {
        const med = median(pcts)
        pushCheck(checks, {
          id: 'wave.track.relevance', targetId: tag, name: 'Близость волны к сиду (перцентиль каталога)',
          status: statusFrom(med, BARS.trackPercentile, BARS.trackPercentileWarn),
          value: round(med, 1), target: '≥ ' + BARS.trackPercentile + ' перцентиль',
          detail: 'медиана по ' + pcts.length + ' сидам',
        })
      }
      const lat = median(attempted.map((r) => r.latencyMs))
      if (lat != null) {
        pushCheck(checks, {
          id: 'wave.track.latency', targetId: tag, name: 'Задержка волны по треку',
          status: statusFrom(lat, BARS.trackLatencyWarnMs, BARS.trackLatencyFailMs, { higherIsBetter: false }),
          value: Math.round(lat), target: '≤ ' + BARS.trackLatencyWarnMs + ' мс',
          detail: 'медиана; первый холодный резолв сида',
        })
      }
      const div = average(ok.map((r) => Number(r.uniqueArtists10)))
      if (div != null) {
        pushCheck(checks, {
          id: 'wave.track.diversity', targetId: tag, name: 'Разнообразие артистов в топ-10',
          status: div >= BARS.trackDiversity10 ? 'pass' : 'warn',
          value: round(div, 1), target: '≥ ' + BARS.trackDiversity10,
        })
      }
    } else if (tw.skipped) {
      pushCheck(checks, { id: 'wave.track.resolve', targetId: tag, name: 'Волна по треку собирается', status: 'skip', value: null, target: '≥ ' + BARS.trackResolve, detail: 'сиды пропущены: нет эмбеддера или треков' })
    }

    for (const pl of m.playlists || []) {
      const id = 'wave.playlist.' + pl.id
      // Покрытие — снимок на старте: только что импортированный плейлист
      // почти не имеет векторов, их добирает фоновый прогрев. Поэтому низкое
      // покрытие — WARN, а не FAIL, если волна реально опирается на затравки
      // (≥ 3); FAIL только когда затравок совсем нет. Пользовательские
      // свойства волны (язык, онлайн-добор, близость, задержка) судятся строго.
      const covWarn = Number(pl.hubSeeds) >= 3
      pushCheck(checks, {
        id: id + '.coverage', targetId: tag, name: 'Плейлист «' + String(pl.name).slice(0, 28) + '»: покрытие волны',
        status: statusFrom(pl.reachableShare, BARS.playlistCoverage, BARS.playlistCoverageWarn) === 'pass'
          ? 'pass' : (covWarn ? 'warn' : 'fail'),
        value: round(pl.reachableShare), target: '≥ ' + BARS.playlistCoverage,
        detail: 'на старте ' + pl.reachable + ' из ' + pl.total + ' треков имеют вектор (каталог ' + pl.catalogMatched +
          ', кэш ' + pl.memoMatched + '); волна использовала затравок: ' + pl.hubSeeds +
          (covWarn && Number(pl.reachableShare) < BARS.playlistCoverage ? '; остальные векторы добирает фоновый прогрев' : ''),
      })
      if (Number(pl.reachableShare) < BARS.playlistCoverage) {
        pushCheck(checks, {
          id: id + '.online', targetId: tag, name: 'Плейлист «' + String(pl.name).slice(0, 28) + '»: онлайн-добор',
          status: (Number(pl.onlineShare) || 0) >= BARS.playlistOnlineIfUncovered ? 'pass' : 'fail',
          value: round(pl.onlineShare), target: '≥ ' + BARS.playlistOnlineIfUncovered + ' при покрытии < ' + BARS.playlistCoverage,
          detail: 'онлайн-треков в выдаче: ' + (pl.onlineCount || 0) + ' из ' + (pl.count || 0),
        })
      }
      if (pl.top10Percentile != null) {
        pushCheck(checks, {
          id: id + '.relevance', targetId: tag, name: 'Плейлист «' + String(pl.name).slice(0, 28) + '»: близость выдачи',
          status: statusFrom(pl.top10Percentile, BARS.playlistPercentile, BARS.playlistPercentileWarn),
          value: pl.top10Percentile, target: '≥ ' + BARS.playlistPercentile + ' перцентиль',
          detail: 'затравок у хаба ' + pl.hubSeeds + '; средняя близость топ-10 ' + pl.offlineTop10Sim,
        })
      }
      if (pl.langMatch != null) {
        const delta = Math.max(0, 1 - Number(pl.langMatch))
        pushCheck(checks, {
          id: id + '.lang', targetId: tag, name: 'Плейлист «' + String(pl.name).slice(0, 28) + '»: язык выдачи',
          status: statusFrom(delta, BARS.playlistLangDelta, BARS.playlistLangDeltaWarn, { higherIsBetter: false }),
          value: round(1 - delta), target: 'доля доминирующего языка ≥ ' + (1 - BARS.playlistLangDelta),
          detail: 'язык плейлиста: ' + (pl.dominantLang || '?') + ' (' + Math.round((pl.ruShare || 0) * 100) + '% рус.); выдача — ' + Math.round((pl.langMatch || 0) * 100) + '% совпало',
        })
      }
      if (pl.latencyMs != null && !pl.error) {
        pushCheck(checks, {
          id: id + '.latency', targetId: tag, name: 'Плейлист «' + String(pl.name).slice(0, 28) + '»: задержка',
          status: statusFrom(pl.latencyMs, BARS.playlistLatencyWarnMs, BARS.playlistLatencyFailMs, { higherIsBetter: false }),
          value: pl.latencyMs, target: '≤ ' + BARS.playlistLatencyWarnMs + ' мс',
        })
      }
      if (pl.error) {
        pushCheck(checks, { id: id + '.error', targetId: tag, name: 'Плейлист «' + String(pl.name).slice(0, 28) + '»: ответ хаба', status: 'fail', value: null, target: 'HTTP 200', detail: pl.error })
      }
    }

    const q = m.quality
    if (q && q.starts >= BARS.personalMinStarts) {
      const fr = Number(q.finishRate) || 0
      const rapid = Number(q.rapidSkips) || 0
      const rapidTest = q.finishes === 0 && fr < BARS.personalFinishWarn && q.starts > 0 &&
        q.skips > 0 && rapid >= 5 && rapid / q.skips >= BARS.personalRapidSkipShare
      pushCheck(checks, {
        id: 'wave.personal.finish', targetId: tag,
        name: rapidTest ? 'Персональная волна: удержание (быстрый скип-тест)' : 'Персональная волна: дослушивают',
        status: rapidTest ? 'warn' : statusFrom(fr, BARS.personalFinishRate, BARS.personalFinishWarn),
        value: round(fr), target: '≥ ' + BARS.personalFinishRate,
        detail: 'стартов ' + q.starts + ', дослушано ' + q.finishes + ', скипов ' + q.skips + ', лайков ' + q.saves + '; скип-рейт ' +
          (q.skipRate == null ? '?' : Math.round(q.skipRate * 100) + '%') +
          (rapidTest ? '; быстрых скипов <15%: ' + rapid + ' из ' + q.skips + ' скипов' +
            ' — похоже на быстрый скип-тест/аудит, а не на прослушивание; удержание не оценивается без реального прослушивания' : ''),
      })
    }
    if (m.personal && m.personal.resultCount != null) {
      const per = m.personal
      if (per.resultCount < 15) {
        pushCheck(checks, { id: 'wave.personal.results', targetId: tag, name: 'Персональная волна: длина выдачи', status: 'warn', value: per.resultCount, target: '≥ 15', detail: per.error || '' })
      }
      if (per.top10Percentile != null) {
        pushCheck(checks, {
          id: 'wave.personal.relevance', targetId: tag, name: 'Персональная волна: близость к профилю',
          status: statusFrom(per.top10Percentile, BARS.trackPercentile, BARS.trackPercentileWarn),
          value: per.top10Percentile, target: '≥ ' + BARS.trackPercentile + ' перцентиль',
          detail: 'онлайн ' + (per.onlineCount || 0) + ', локально ' + (per.localCount || 0),
        })
      }
    }

    const d = m.delivery
    if (d && !d.skipped && d.count) {
      pushCheck(checks, {
        id: 'delivery.success', targetId: tag, name: 'Доставка треков: успешные пробы',
        status: statusFrom(d.successRate, BARS.deliverySuccess, BARS.deliverySuccessWarn),
        value: round(d.successRate), target: '≥ ' + BARS.deliverySuccess,
        detail: d.ok + '/' + d.count + ' (с первой попытки ' + d.firstTryOk + ', после busy-ретрая ' + d.busyAttempts + ')' + (d.ok < d.count ? '; ошибки: ' + d.items.filter((x) => !x.ok).map((x) => x.artist + ' — ' + x.title + ': ' + (x.error || x.status)).slice(0, 3).join('; ') : ''),
      })
      pushCheck(checks, {
        id: 'delivery.busy', targetId: tag, name: 'Доставка: доля busy-ответов',
        status: statusFrom(d.busyRate, BARS.deliveryBusyWarn, BARS.deliveryBusyFail, { higherIsBetter: false }),
        value: round(d.busyRate), target: '≤ ' + BARS.deliveryBusyWarn,
        detail: '503 busy при быстром следующем запросе',
      })
      pushCheck(checks, {
        id: 'delivery.ttfb50', targetId: tag, name: 'Доставка: время до первого байта (p50)',
        status: statusFrom(d.ttfbP50Ms, BARS.deliveryTtfbP50Ms, BARS.deliveryTtfbP50WarnMs, { higherIsBetter: false }),
        value: d.ttfbP50Ms == null ? null : Math.round(d.ttfbP50Ms), target: '≤ ' + BARS.deliveryTtfbP50Ms + ' мс',
        detail: 'холодные пробы, без кэша аудио',
      })
      pushCheck(checks, {
        id: 'delivery.ttfb90', targetId: tag, name: 'Доставка: время до первого байта (p90)',
        status: statusFrom(d.ttfbP90Ms, BARS.deliveryTtfbP90Ms, BARS.deliveryTtfbP90WarnMs, { higherIsBetter: false }),
        value: d.ttfbP90Ms == null ? null : Math.round(d.ttfbP90Ms), target: '≤ ' + BARS.deliveryTtfbP90Ms + ' мс',
      })
    } else if (d && d.skipped) {
      pushCheck(checks, { id: 'delivery.success', targetId: tag, name: 'Доставка треков: успешные пробы', status: 'skip', value: null, target: '≥ ' + BARS.deliverySuccess, detail: 'пробы отключены или нет треков' })
    }
  }

  for (const persona of report.personas || []) {
    const tag = persona.id
    if (persona.error) {
      pushCheck(checks, { id: 'persona.' + tag + '.load', scope: 'persona', targetId: tag, name: 'Персона «' + persona.label + '»: онбординг и волна', status: 'fail', detail: persona.error })
      continue
    }
    const w = persona.wave || {}
    pushCheck(checks, {
      id: 'persona.' + tag + '.wave', scope: 'persona', targetId: tag, name: 'Персона «' + persona.label + '»: первая волна',
      status: w.count >= BARS.personaMinResults ? 'pass' : 'fail',
      value: w.count, target: '≥ ' + BARS.personaMinResults,
      detail: 'онлайн ' + (w.onlineCount || 0) + ', онбординг ' + persona.onboardingMs + ' мс' + (w.error ? '; ' + w.error : ''),
    })
    if (w.top10Percentile != null) {
      pushCheck(checks, {
        id: 'persona.' + tag + '.relevance', scope: 'persona', targetId: tag, name: 'Персона «' + persona.label + '»: близость к профилю',
        status: statusFrom(w.top10Percentile, BARS.personaPercentile, BARS.personaPercentileWarn),
        value: w.top10Percentile, target: '≥ ' + BARS.personaPercentile + ' перцентиль',
      })
    }
    if (persona.expectLang === 'ru' && w.ruShare != null) {
      pushCheck(checks, {
        id: 'persona.' + tag + '.lang', scope: 'persona', targetId: tag, name: 'Персона «' + persona.label + '»: русская выдача',
        status: statusFrom(w.ruShare, BARS.personaRuShare, BARS.personaRuShareWarn),
        value: w.ruShare, target: '≥ ' + BARS.personaRuShare,
      })
    }
    if (w.uniqueArtists10 != null) {
      pushCheck(checks, {
        id: 'persona.' + tag + '.diversity', scope: 'persona', targetId: tag, name: 'Персона «' + persona.label + '»: разнообразие артистов',
        status: w.uniqueArtists10 >= BARS.personaDiversity10 ? 'pass' : 'warn',
        value: w.uniqueArtists10, target: '≥ ' + BARS.personaDiversity10,
      })
    }
    const d = persona.delivery
    if (d && !d.skipped && d.count) {
      pushCheck(checks, {
        id: 'persona.' + tag + '.delivery', scope: 'persona', targetId: tag, name: 'Персона «' + persona.label + '»: доставка',
        status: d.successRate >= BARS.deliverySuccess ? 'pass' : (d.successRate >= 0.5 ? 'warn' : 'fail'),
        value: round(d.successRate), target: '≥ ' + BARS.deliverySuccess,
        detail: d.ok + '/' + d.count + (d.ok < d.count ? '; ошибки: ' + d.items.filter((x) => !x.ok).map((x) => (x.error || x.status)).slice(0, 2).join('; ') : ''),
      })
    }
  }
  return checks
}

export function summarizeChecks(checks) {
  const summary = { pass: 0, warn: 0, fail: 0, skip: 0, total: checks.length }
  for (const c of checks) summary[c.status] = (summary[c.status] || 0) + 1
  summary.status = summary.fail > 0 ? 'fail' : (summary.warn > 0 ? 'warn' : 'pass')
  return summary
}

const STATUS_LABEL = { pass: 'PASS', warn: 'WARN', fail: 'FAIL', skip: 'SKIP' }

function pctText(value) {
  return value == null ? '—' : Math.round(Number(value) * 100) + '%'
}

function msText(value) {
  if (value == null || !Number.isFinite(Number(value))) return '—'
  const n = Number(value)
  return n >= 1000 ? (n / 1000).toFixed(1).replace('.', ',') + ' с' : Math.round(n) + ' мс'
}

function topNames(list, n = 5) {
  return (list || []).slice(0, n).map((x) => (typeof x === 'string' ? x : x.artist + ' — ' + x.title)).join('; ')
}

/** Человекочитаемый отчёт (Markdown, по-русски). */
export function renderMarkdown(report) {
  const lines = []
  const sum = report.summary || {}
  lines.push('# Mango Agent — отчёт о рекомендациях и доставке')
  lines.push('')
  lines.push('Дата: ' + new Date(report.at).toLocaleString('ru-RU') + ' · время проверки: ' + msText(report.elapsedMs) + ' · эмбеддер: ' + (report.embedder || 'не подключён'))
  lines.push('')
  lines.push('**Итог: ' + String(sum.status || '?').toUpperCase() + '** — PASS ' + (sum.pass || 0) + ' · WARN ' + (sum.warn || 0) + ' · FAIL ' + (sum.fail || 0) + ' · SKIP ' + (sum.skip || 0))
  lines.push('')
  const bad = (report.checks || []).filter((c) => c.status === 'fail' || c.status === 'warn')
  if (bad.length) {
    lines.push('## Что требует внимания')
    lines.push('')
    for (const c of bad.slice(0, 20)) {
      lines.push('- **' + STATUS_LABEL[c.status] + '** [' + c.targetId + '] ' + c.name + (c.value != null ? ' — ' + c.value : '') + (c.target ? ' (планка ' + c.target + ')' : '') + (c.detail ? '. ' + c.detail : ''))
    }
    lines.push('')
  }
  lines.push('## Проверки')
  lines.push('')
  lines.push('| Профиль | Проверка | Значение | Планка | Статус |')
  lines.push('|---|---|---|---|---|')
  for (const c of report.checks || []) {
    const val = c.value == null ? '—' : String(c.value)
    const target = c.target == null ? '—' : String(c.target)
    lines.push('| ' + String(c.targetId) + ' | ' + c.name.replace(/\|/g, '/') + ' | ' + val + ' | ' + target + ' | ' + STATUS_LABEL[c.status] + ' |')
  }
  lines.push('')

  for (const p of report.profiles || []) {
    lines.push('## Профиль: ' + p.id)
    lines.push('')
    if (p.error) { lines.push('Ошибка: ' + p.error); lines.push(''); continue }
    const o = p.offline || {}
    const cat = o.catalog || {}
    const lis = o.listen || {}
    lines.push('- Каталог: ' + (cat.totalTracks ?? '?') + ' треков, векторов ' + (cat.vectors ?? '?') + '; язык каталога: русских ' + pctText(cat.ruShare) + '.')
    lines.push('- Онбординг: артистов ' + ((o.onboarding && o.onboarding.artists && o.onboarding.artists.length) || 0) + ', жанров ' + ((o.onboarding && o.onboarding.clusterIds && o.onboarding.clusterIds.length) || 0) + ', плейлистов ' + ((o.onboarding && (o.onboarding.playlistIds || []).length) || 0) + '; профиль: evidence ' + (o.profile?.evidence ?? '—') + ', вектор ' + (o.profile?.hasVec ? 'есть' : 'нет') + '.')
    lines.push('- Прослушивания: ' + (lis.events ?? 0) + ' событий, уникальных треков ' + (lis.uniqueTracks ?? 0) + '; лайков/дослушиваний ≥50% ' + (lis.goodTracks ?? 0) + ', быстрых скипов <15% ' + (lis.quickSkips ?? 0) + '; история ' + ((o.history && o.history.count) || 0) + ' (онлайн ' + ((o.history && o.history.onlineCount) || 0) + ').')
    lines.push('- Кэшей: seed-векторов ' + (o.seedVectors ?? 0) + ', библиотечных ' + (o.libraryVectors ?? 0) + '; недоступных в волне ' + (o.unplayable ?? 0) + '.')
    lines.push('')
    const m = p.metrics || {}
    for (const pl of m.playlists || []) {
      lines.push('**Волна по плейлисту «' + pl.name + '»**')
      lines.push('- Треков ' + pl.total + '; волне видны ' + pl.reachable + ' (' + pctText(pl.reachableShare) + '): каталог ' + pl.catalogMatched + ', кэш превью ' + pl.memoMatched + '; затравок у хаба ' + pl.hubSeeds + ' (векторов ' + pl.seedVectorsUsed + ').')
      lines.push('- Выдача: ' + (pl.count ?? 0) + ' треков, онлайн ' + (pl.onlineCount ?? 0) + ' (' + pctText(pl.onlineShare) + '), артистов в топ-10 ' + (pl.uniqueArtists10 ?? '—') + ', близость топ-10: ' + (pl.top10Percentile ?? '—') + '-й перцентиль (средний косинус ' + (pl.offlineTop10Sim ?? '—') + '), язык: ' + pctText(pl.langMatch) + ' совпало с доминирующим (' + (pl.dominantLang || '?') + '), русских в плейлисте ' + pctText(pl.ruShare) + ', задержка ' + msText(pl.latencyMs) + '.' + (pl.error ? ' Ошибка: ' + pl.error : ''))
      if (pl.tagsTop && Object.keys(pl.tagsTop).length) lines.push('- Жанры выдачи: ' + Object.entries(pl.tagsTop).map(([k, v]) => k + ' ' + v).join(', ') + '.')
      if (pl.top5 && pl.top5.length) lines.push('- Первые: ' + pl.top5.map((x) => x.artist + ' — ' + x.title).join('; ') + '.')
      lines.push('')
    }
    const tw = m.trackWave || { items: [] }
    lines.push('**Волна по треку** (' + (tw.source || '—') + '): попытка ' + tw.attempted + ', собралось ' + tw.ok + ', пропущено ' + tw.skipped + '.')
    for (const r of (tw.items || []).slice(0, 14)) {
      if (r.skipped) { lines.push('- ' + r.artist + ' — ' + r.title + ' — пропущен: ' + r.skipped); continue }
      lines.push('- ' + r.artist + ' — ' + r.title + ': ' + (r.ok ? r.count + ' треков, близость ' + (r.top10Percentile ?? '—') + ' перц., язык ' + pctText(r.langMatch) + ', онлайн ' + pctText(r.onlineShare) + ', ' + msText(r.latencyMs) : 'пусто (' + (r.error || 'ошибка') + ')') + (r.selfIndex === 0 ? ', СИД НА #1' : '') + (r.top5 && r.top5.length ? ' → ' + topNames(r.top5, 3) : '') + '.')
    }
    lines.push('')
    if (m.personal) {
      const per = m.personal
      lines.push('**Персональная волна**: ' + per.resultCount + ' треков, онлайн ' + per.onlineCount + ', локально ' + per.localCount + ', evidence ' + (per.evidence ?? '—') + ', ready ' + (per.ready ?? '—') + ', задержка ' + msText(per.latencyMs) + (per.top10Percentile != null ? ', близость к профилю ' + per.top10Percentile + '-й перцентиль' : '') + (per.error ? ', ошибка: ' + per.error : '') + '.')
      if (per.top5 && per.top5.length) lines.push('Первые треки: ' + topNames(per.top5, 5) + '.')
      lines.push('')
    }
    const q = m.quality
    if (q) {
      lines.push('**Поведение персональной волны** (/wave/quality): стартов ' + q.starts + ', дослушано ≥80% ' + q.finishes + ', скипов ' + q.skips + ', лайков ' + q.saves + '; finish-rate ' + pctText(q.finishRate) + ', skip-rate ' + pctText(q.skipRate) + '.')
      lines.push('')
    }
    const d = m.delivery
    if (d && !d.skipped && d.count) {
      lines.push('**Доставка** (первые 4 КБ через /yt-audio, холодный кэш): ' + d.ok + '/' + d.count + ' успешно (с первой попытки ' + d.firstTryOk + ', после busy-ретрая ' + d.busyAttempts + '); TTFB p50 ' + msText(d.ttfbP50Ms) + ', p90 ' + msText(d.ttfbP90Ms) + '.')
      for (const it of d.items || []) {
        lines.push('- ' + it.artist + ' — ' + it.title + ' [' + it.origin + ']: ' + (it.ok ? 'HTTP ' + it.status + ', ' + msText(it.ttfbMs) + ', ' + it.bytes + ' Б' + (it.firstTry ? '' : ' (после busy ×' + it.busyRetries + ')') : 'ОШИБКА ' + (it.status || '') + ' ' + (it.error || '')))
      }
      lines.push('')
    } else if (d && d.skipped) {
      lines.push('**Доставка**: пробы пропущены.')
      lines.push('')
    }
  }

  if ((report.personas || []).length) {
    lines.push('## Синтетические пользователи (персоны)')
    lines.push('')
    lines.push('| Персона | Жанры | Онбординг | Треков | Онлайн | Близость | Русских | Артистов в топ-10 | Доставка |')
    lines.push('|---|---|---|---|---|---|---|---|---|')
    for (const p of report.personas || []) {
      if (p.error) {
        lines.push('| ' + p.label + ' | ' + p.clustersRequested.join(', ') + ' | — | — | — | — | — | — | ошибка: ' + String(p.error).replace(/\|/g, '/').slice(0, 80) + ' |')
        continue
      }
      const w = p.wave || {}
      const d = p.delivery || {}
      lines.push('| ' + p.label + ' | ' + (p.clustersUsed || []).map((c) => c.label).join(', ') + ' | ' + msText(p.onboardingMs) + ' | ' + (w.count ?? 0) + ' | ' + (w.onlineCount ?? 0) + ' | ' + (w.top10Percentile != null ? w.top10Percentile + '-й перц.' : '—') + ' | ' + pctText(w.ruShare) + ' | ' + (w.uniqueArtists10 ?? '—') + ' | ' + (d && !d.skipped ? d.ok + '/' + d.count : '—') + ' |')
    }
    lines.push('')
    for (const p of report.personas || []) {
      if (p.error || !p.wave) continue
      lines.push('- ' + p.label + ': ' + topNames(p.wave.top5 || [], 5) + (p.wave.tagsTop && Object.keys(p.wave.tagsTop).length ? ' · жанры: ' + Object.entries(p.wave.tagsTop).map(([k, v]) => k + ' ' + v).join(', ') : ''))
    }
    lines.push('')
  }

  lines.push('## Планка и ограничения')
  lines.push('')
  lines.push('Планка — внутренняя продуктовая цель Mango, а не измерение Яндекса или Spotify: их закрытые рекомендательные системы недоступны для прямого замера. Агент проверяет свойства, которые пользователь чувствует сразу: сид не повторяется первым, язык сида соблюдается, непокрытый плейлист добирается онлайном, волна собирается почти всегда, доставка ≥95% и первый звук за секунды.')
  lines.push('')
  lines.push('Живые пробы доставки идут на копии профиля и холодном кэше аудио; они зависят от сети и YouTube, поэтому результат — срез на момент запуска. Синтетические персоны строятся из catalog-seed.db по выбранным жанрам и не заменяют реальных пользователей, но ловят регрессии онбординга и холодного старта.')
  lines.push('')
  return lines.join('\n')
}

/** Короткая сводка для stdout. */
export function formatCliSummary(report) {
  const sum = report.summary || {}
  const lines = []
  lines.push('Mango Agent: ' + String(sum.status || '?').toUpperCase() + ' | PASS ' + (sum.pass || 0) + ' WARN ' + (sum.warn || 0) + ' FAIL ' + (sum.fail || 0) + ' SKIP ' + (sum.skip || 0) + ' | ' + msText(report.elapsedMs))
  lines.push('Профили: ' + (report.profiles || []).map((p) => p.id + (p.error ? ' (ошибка)' : '')).join(', ') + ' | Персоны: ' + (report.personas || []).map((p) => p.id).join(', ') + ' | эмбеддер: ' + (report.embedder || 'нет'))
  for (const c of (report.checks || []).filter((c) => c.status === 'fail' || c.status === 'warn')) {
    lines.push(' ' + STATUS_LABEL[c.status] + ' [' + c.targetId + '] ' + c.name + (c.value != null ? ' = ' + c.value : '') + (c.target ? ' (нужно ' + c.target + ')' : '') + (c.detail ? ' — ' + c.detail : ''))
  }
  return lines.join('\n')
}

export function buildReport({ profiles = [], personas = [], embedder = null, at = Date.now(), elapsedMs = 0 } = {}) {
  const report = { agent: 'mango-agent', version: AGENT_VERSION, at: new Date(at).toISOString(), elapsedMs, embedder: embedder || null, bars: BARS, profiles, personas, checks: [], summary: {} }
  report.checks = buildChecks(report)
  report.summary = summarizeChecks(report.checks)
  return report
}

/** Главная точка: собрать профили/персон, проверить, вернуть отчёт. */
export async function runAgent(options = {}) {
  const t0 = Date.now()
  const opts = {
    seeds: 10, playlists: 2, deliverySample: 6, personaDelivery: 2, timeoutMs: 240000,
    workDir: null, ...options,
  }
  let embedder = opts.embedder || process.env.EMBEDDER_URL || null
  embedder = await probeEmbedder(embedder)
  const profileDirs = []
  for (const dir of opts.profiles || []) {
    const resolved = path.resolve(dir)
    if (!fs.existsSync(resolved)) throw new Error('профиль не найден: ' + resolved)
    if (!isProfileDir(resolved)) throw new Error('не похоже на профиль Mango (нет catalog.db или данных истории): ' + resolved)
    profileDirs.push(resolved)
  }
  if (opts.allUsers) {
    const root = path.resolve(opts.allUsers)
    if (!fs.existsSync(root)) throw new Error('каталог не найден: ' + root)
    for (const dir of findProfileDirs(root)) if (!profileDirs.includes(dir)) profileDirs.push(dir)
  }
  let personasOn = opts.personas === true
  if (!opts.profiles?.length && !opts.allUsers && opts.personas !== false) {
    const def = defaultProfileDir()
    if (def && isProfileDir(def) && !profileDirs.includes(def)) profileDirs.push(def)
    personasOn = opts.personas !== false && !(opts.extraPlaylists?.length)
  }
  if (opts.personas === false) personasOn = false

  const extraPlaylists = []
  for (const ref of opts.extraPlaylists || []) {
    const pl = await fetchYandexPlaylist(ref)
    if (!pl.tracks.length) throw new Error('в плейлисте нет треков: ' + ref)
    extraPlaylists.push(pl)
  }

  const profiles = []
  for (let i = 0; i < profileDirs.length; i++) {
    const dir = profileDirs[i]
    const res = await auditProfile(dir, {
      embedderUrl: embedder,
      opts: {
        id: path.basename(dir) || ('profile-' + (i + 1)),
        seeds: opts.seeds, playlists: opts.playlists,
        extraPlaylists,
        deliverySample: opts.noDelivery ? 0 : opts.deliverySample,
        noDelivery: !!opts.noDelivery, timeoutMs: opts.timeoutMs, workDir: opts.workDir,
      },
    })
    profiles.push(res)
  }
  const personas = []
  if (personasOn) {
    for (const persona of PERSONAS) {
      const res = await auditPersona(persona, {
        embedderUrl: embedder,
        deliverySample: opts.noDelivery ? 0 : opts.personaDelivery,
        timeoutMs: Math.min(opts.timeoutMs, 120000),
        workDir: opts.workDir,
      })
      personas.push(res)
    }
  }
  return buildReport({ profiles, personas, embedder, at: t0, elapsedMs: Date.now() - t0 })
}

export function parseArgs(argv) {
  const out = { profiles: [], extraPlaylists: [], personas: undefined }
  const take = (i) => (i + 1 < argv.length ? argv[i + 1] : '')
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--help' || a === '-h') { out.help = true; continue }
    if (a === '--profile' || a === '--data') { const v = take(i); out.profiles.push(v); i++; continue }
    if (a.startsWith('--profile=')) { out.profiles.push(a.slice(10)); continue }
    if (a === '--all-users') { out.allUsers = take(i); i++; continue }
    if (a.startsWith('--all-users=')) { out.allUsers = a.slice(12); continue }
    if (a === '--playlist') { out.extraPlaylists.push(take(i)); i++; continue }
    if (a.startsWith('--playlist=')) { out.extraPlaylists.push(a.slice(11)); continue }
    if (a === '--personas') { out.personas = true; continue }
    if (a === '--no-personas') { out.personas = false; continue }
    if (a === '--embedder') { out.embedder = take(i); i++; continue }
    if (a.startsWith('--embedder=')) { out.embedder = a.slice(11); continue }
    if (a === '--seeds') { out.seeds = Number(take(i)); i++; continue }
    if (a === '--delivery-sample') { out.deliverySample = Number(take(i)); i++; continue }
    if (a === '--playlists') { out.playlists = Number(take(i)); i++; continue }
    if (a === '--persona-delivery') { out.personaDelivery = Number(take(i)); i++; continue }
    if (a === '--timeout') { out.timeoutMs = Number(take(i)); i++; continue }
    if (a === '--delivery-timeout') { out.deliveryTimeoutMs = Number(take(i)); i++; continue }
    if (a === '--workdir') { out.workDir = take(i); i++; continue }
    if (a === '--no-delivery') { out.noDelivery = true; continue }
    if (a === '--no-personal') { out.noPersonal = true; continue }
    if (a === '--out') { out.out = take(i); i++; continue }
    if (a === '--markdown') { out.markdown = take(i); i++; continue }
    if (a === '--json') { out.json = take(i); i++; continue }
    if (a === '--quiet') { out.quiet = true; continue }
    if (a === '--strict') { out.strict = true; continue }
  }
  return out
}

const HELP = `Mango Agent — проверка доставки и рекомендаций Mango Music.

  node tools/mango-agent.mjs [опции]

  --profile <dir>            профиль (можно повторять; папка с catalog.db)
  --all-users <dir>          все профили в каталоге и подпапках
  --personas / --no-personas синтетические пользователи (по умолчанию — если нет --profile/--all-users)
  --embedder <url>           эмбеддер для холодных сидов (по умолчанию EMBEDDER_URL или 8090, если жив)
  --seeds <n>                треков в выборке «волны по треку» (10)
  --delivery-sample <n>      проб доставки на профиль (6)
  --playlists <n>            плейлистов профиля (2)
  --playlist <url|id>        проверить плейлист Яндекс Музыки по ссылке или id (можно повторять)
  --persona-delivery <n>     проб доставки на персону (2)
  --no-delivery              без живых проб доставки
  --timeout <ms>             таймаут запроса волны (240000)
  --out <dir>                сохранить markdown и json в каталог
  --markdown <file> --json <file>  сохранить отчёт в файлы
  --quiet                    только сводка
  --strict                   WARN тоже ненулевой код выхода
  --help

Профиль копируется во временный каталог; исходные данные и запущенное
приложение не изменяются. Код выхода: 0 — нет FAIL, 1 — есть FAIL, 2 — ошибка запуска.
`

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) { process.stdout.write(HELP); return 0 }
  const report = await runAgent(args)
  const md = renderMarkdown(report)
  if (!args.quiet) process.stdout.write(md + '\n')
  process.stdout.write(formatCliSummary(report) + '\n')
  let outDir = args.out
  if (outDir) {
    fs.mkdirSync(outDir, { recursive: true })
    const stamp = new Date(report.at).toISOString().replace(/[:.]/g, '-').slice(0, 19)
    args.markdown = args.markdown || path.join(outDir, 'mango-agent-' + stamp + '.md')
    args.json = args.json || path.join(outDir, 'mango-agent-' + stamp + '.json')
  }
  if (args.markdown) {
    fs.mkdirSync(path.dirname(path.resolve(args.markdown)), { recursive: true })
    fs.writeFileSync(args.markdown, md, 'utf8')
    process.stdout.write('Отчёт: ' + path.resolve(args.markdown) + '\n')
  }
  if (args.json) {
    fs.mkdirSync(path.dirname(path.resolve(args.json)), { recursive: true })
    fs.writeFileSync(args.json, JSON.stringify(report, null, 2) + '\n', 'utf8')
    process.stdout.write('JSON: ' + path.resolve(args.json) + '\n')
  }
  if (report.summary.fail > 0) return 1
  if (args.strict && report.summary.warn > 0) return 1
  return 0
}

const isEntry = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
if (isEntry) {
  main().then((code) => { process.exitCode = code }).catch((e) => {
    console.error('mango-agent: ' + String((e && e.stack) || e))
    process.exitCode = 2
  })
}
