#!/usr/bin/env node
// Сидинг каталога по артистам: для каждого имени ищем треки в iTunes и складываем годные
// в data/catalog.db. Отличие от catalog-seed.mjs: не «жанровые запросы», а конкретные артисты,
// плюс фильтр мусора (slowed/nightcore/tribute/karaoke, без обложки, короткие превью).
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import { openCatalog, upsertTrack, countTracks } from './catalog.mjs'
import { artistKey, catalogArtists, readGraph } from './catalog-graph.mjs'

const UA = 'MangoMusic/1.0 (+local personal music app)'

/** Мусорные версии: обработки, трибьюты, караоке — в фонд не берём. */
export const JUNK_TITLE = /\b(slowed|sped\s*up|speed\s*up|nightcore|super\s*slowed|ultra\s*slowed|reverb|8d\s*audio|tribute|karaoke|made\s*famous|in\s*the\s*style\s*of|instrumental|cover\s*version)\b/i

export function isJunkTitle(title) {
  return JUNK_TITLE.test(String(title || ''))
}

const RU_TRANSLIT = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' }

export function translitRu(text) {
  let out = ''
  for (const ch of String(text || '').toLowerCase()) out += RU_TRANSLIT[ch] !== undefined ? RU_TRANSLIT[ch] : ch
  return out.replace(/[^a-z0-9]+/g, '')
}

function editDistanceAtMost(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i]
    let best = i
    for (let j = 1; j <= b.length; j += 1) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      if (cur[j] < best) best = cur[j]
    }
    if (best > max) return max + 1
    prev = cur
  }
  return prev[b.length]
}

/** «Скриптонит» ~ «Skryptonite»: одно имя в двух алфавитах. */
export function sameArtist(a, b) {
  const la = String(a || '').toLowerCase().trim()
  const lb = String(b || '').toLowerCase().trim()
  if (!la || !lb) return false
  if (la === lb) return true
  const ta = translitRu(la)
  const tb = translitRu(lb)
  if (!ta || !tb) return false
  if (ta === tb) return true
  return ta.length >= 4 && tb.length >= 4 && editDistanceAtMost(ta, tb, 2) <= 2
}

export function artistParts(raw) {
  return String(raw || '')
    .split(/\s*(?:,|;|\/|&|\bfeat\.?\b|\bft\.?\b|\bwith\b)\s*/i)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2)
}

/** Годится ли трек из выдачи iTunes: превью, обложка, не мусорная версия. */
export function isFundTrack(track) {
  const ms = Number(track?.trackTimeMillis || 0)
  if (!track || !track.previewUrl || !track.trackName || !track.artistName) return false
  if (ms < 45_000) return false
  if (!track.artworkUrl100) return false
  if (isJunkTitle(track.trackName)) return false
  if (isJunkTitle(track.collectionName)) return false
  return true
}

async function fetchJson(url, { attempts = 3 } = {}) {
  let lastErr
  for (let i = 0; i < attempts; i += 1) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) })
      // iTunes отвечает 403 при частых запросах — это тоже «подожди», а не «нет данных».
      if (res.status === 403 || res.status === 429 || res.status >= 500) {
        await new Promise((r) => setTimeout(r, 1500 * (i + 1)))
        lastErr = new Error(`HTTP ${res.status}`)
        continue
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return await res.json()
    } catch (err) {
      lastErr = err
      await new Promise((r) => setTimeout(r, 900 * (i + 1)))
    }
  }
  throw lastErr
}

/**
 * Найти исполнителя и вернуть его треки.
 * Поиск по названию ищет ПЕСНИ («BONES» -> Imagine Dragons — Bones), поэтому сначала
 * ищем самого артиста (entity=musicArtist), потом тянем его треки по artistId.
 * @returns {Promise<{songs: object[], artistId: number|null}>}
 */
export async function findArtistSongs(name, { fetchJson: fetchJsonImpl = fetchJson } = {}) {
  const wanted = String(name || '').trim()
  if (!wanted) return { songs: [], artistId: null }
  let artists = []
  try {
    const j = await fetchJsonImpl('https://itunes.apple.com/search?media=music&entity=musicArtist&limit=10&term=' + encodeURIComponent(wanted))
    artists = j.results || []
  } catch {
    artists = []
  }
  const exact = artists.find((a) => String(a.artistName || '').toLowerCase().trim() === wanted.toLowerCase())
  const fuzzy = artists.find((a) => sameArtist(a.artistName, wanted))
  const hit = exact || fuzzy
  if (!hit || !hit.artistId) return { songs: [], artistId: null }
  try {
    const l = await fetchJsonImpl('https://itunes.apple.com/lookup?id=' + encodeURIComponent(hit.artistId) + '&entity=song&limit=50')
    const songs = (l.results || []).filter((x) => x.wrapperType === 'track' || x.kind === 'song')
    return { songs, artistId: Number(hit.artistId) }
  } catch (err) {
    return { songs: [], artistId: Number(hit.artistId) || null, error: String(err.message || err) }
  }
}

/**
 * Добавляет треки конкретных артистов.
 * @returns {Promise<{artist: string, added: number, found: number}[]>}
 */
export async function seedByArtists(db, { artists, perArtist = 8, fetchJson: fetchJsonImpl = fetchJson, pauseMs = 700, log = () => {} }) {
  const report = []
  for (const raw of artists) {
    const name = String(raw || '').trim()
    if (!name) continue
    let songs = []
    try {
      const found = await findArtistSongs(name, { fetchJson: fetchJsonImpl })
      songs = found.songs
      if (!found.artistId) {
        log(`artist ${name}: в iTunes такого исполнителя нет`)
        report.push({ artist: name, added: 0, found: 0 })
        await new Promise((r) => setTimeout(r, pauseMs))
        continue
      }
    } catch (err) {
      log(`artist ${name}: ${err.message}`)
      report.push({ artist: name, added: 0, found: 0, error: String(err.message || err) })
      await new Promise((r) => setTimeout(r, pauseMs))
      continue
    }
    // Треки получены по artistId — это уже его собственные, имена коллабораций не фильтруем.
    const mine = songs.filter((t) => isFundTrack(t))
    let added = 0
    for (const t of mine) {
      if (added >= perArtist) break
      try {
        upsertTrack(db, {
          artist: t.artistName,
          title: t.trackName,
          album: t.collectionName || null,
          preview_url: t.previewUrl,
          cover_url: (t.artworkUrl100 || '').replace('/100x100bb', '/600x600bb') || null,
          genre: t.primaryGenreName || null,
          popularity: Math.max(0, 100 - added),
        })
        added += 1
      } catch (err) {
        log(`upsert ${name}: ${err.message}`)
      }
    }
    report.push({ artist: name, added, found: mine.length })
    log(`${name}: ${added}/${mine.length}`)
    await new Promise((r) => setTimeout(r, pauseMs))
  }
  return report
}

/** Удаляет из каталога мусорные версии (slowed/nightcore/tribute/караоке). */
export function cleanJunk(db, { apply = false } = {}) {
  const rows = db.prepare('SELECT id, artist, title FROM tracks').all()
  const bad = rows.filter((r) => isJunkTitle(r.title))
  if (apply && bad.length) {
    // node:sqlite не даёт db.transaction — обходимся обычным проходом.
    const del = db.prepare('DELETE FROM tracks WHERE id = ?')
    for (const r of bad) del.run(r.id)
  }
  return { found: bad.length, removed: apply ? bad.length : 0, sample: bad.slice(0, 8).map((r) => `${r.artist} — ${r.title}`) }
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------
async function libraryArtists() {
  const base = process.env.NAVI_BASE || 'http://127.0.0.1:4533/rest'
  const auth = process.env.NAVI_QUERY || 'u=admin&p=REDACTED_PWD&v=1.16.1&c=Mango&f=json'
  const res = await fetch(`${base}/getArtists?${auth}`, { signal: AbortSignal.timeout(10000) })
  const j = await res.json()
  const idx = (((j['subsonic-response'] || {}).artists || {}).index) || []
  const names = []
  for (const group of idx) for (const a of group.artist || []) if (a && a.name) names.push(a.name)
  return names
}

function parseArgs(argv) {
  const out = { artists: [], perArtist: 8, apply: false, clean: false, limit: 0, fromLibrary: false, fromGraph: false, minTracks: 2 }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    if (a === '--from-library') out.fromLibrary = true
    else if (a === '--from-graph') out.fromGraph = true
    else if (a === '--min-tracks') out.minTracks = Number(argv[(i += 1)] || 2)
    else if (a === '--apply') out.apply = true
    else if (a === '--clean') out.clean = true
    else if (a === '--artists') out.artists.push(...String(argv[(i += 1)] || '').split(',').map((s) => s.trim()).filter(Boolean))
    else if (a === '--per-artist') out.perArtist = Number(argv[(i += 1)] || 8)
    else if (a === '--limit') out.limit = Number(argv[(i += 1)] || 0)
  }
  return out
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  const db = openCatalog(process.env.CATALOG_FILE || 'data/catalog.db')
  const before = countTracks(db)

  if (opts.clean) {
    const res = cleanJunk(db, { apply: opts.apply })
    console.log(`мусорных версий: ${res.found}${opts.apply ? `, удалено ${res.removed}` : ' (dry-run, добавь --apply)'}`)
    for (const s of res.sample) console.log('  ', s)
  }

  let artists = [...opts.artists]
  if (opts.fromLibrary) artists = artists.concat(await libraryArtists())
  if (opts.fromGraph) {
    // Артисты из графа, которых в каталоге нет или почти нет: они и расширяют охват.
    const graph = readGraph()
    const have = new Map(catalogArtists(db).map((a) => [a.key, a.tracks]))
    // Входящие связи = сколько артистов каталога назвали его похожим. Сидимся от самых связанных.
    const indeg = new Map()
    for (const node of Object.values(graph.nodes || {})) {
      for (const toKey of Object.keys(node.related || {})) indeg.set(toKey, (indeg.get(toKey) || 0) + 1)
    }
    const fresh = Object.entries(graph.nodes || {})
      .filter(([, n]) => (have.get(artistKey(n.name)) || 0) < opts.minTracks)
      .sort((a, b) => (indeg.get(b[0]) || 0) - (indeg.get(a[0]) || 0))
      .map(([, n]) => n.name)
    console.log('из графа: артистов ' + Object.keys(graph.nodes || {}).length + ', новых для каталога ' + fresh.length)
    artists = artists.concat(fresh)
  }
  artists = [...new Set(artists.map((a) => a.trim()).filter(Boolean))]
  if (opts.limit) artists = artists.slice(0, opts.limit)

  if (artists.length) {
    console.log(`артистов: ${artists.length}, до ${opts.perArtist} треков на каждого`)
    const report = await seedByArtists(db, { artists, perArtist: opts.perArtist, log: (m) => console.log(' ', m) })
    const added = report.reduce((s, r) => s + r.added, 0)
    const empty = report.filter((r) => !r.added)
    console.log(`добавлено: ${added}; артистов без треков: ${empty.length}${empty.length ? ' — ' + empty.slice(0, 10).map((r) => r.artist).join(', ') : ''}`)
  }

  const after = countTracks(db)
  console.log(`треков в каталоге: ${before} → ${after}`)
  db.close()
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().catch((err) => {
    console.error(err)
    process.exit(1)
  })
}
