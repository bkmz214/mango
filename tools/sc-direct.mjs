// Прямой клиент публичного поиска SoundCloud без запуска Python/yt-dlp.
// У SoundCloud yt-dlp 2026 регулярно падает «Unable to extract client id» (2–5 с
// и таймаут), тогда как api-v2.soundcloud.com отвечает за 0.2–0.4 с. client_id
// берём из публичных JS-бандлов soundcloud.com и кэшируем.
import { normWords, diceSim } from './catalog-search.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
const ID_TTL_MS = 20 * 60 * 1000
const DISK_TTL_MS = 24 * 60 * 60 * 1000
const DEFAULT_CACHE_FILE = path.join(os.tmpdir(), 'mango-sc-client-id.json')

let cachedId = ''
let cachedAt = 0
let inflight = null

function readDiskId(cacheFile) {
  try {
    const j = JSON.parse(fs.readFileSync(cacheFile, 'utf8'))
    if (!/^[A-Za-z0-9]{32}$/.test(String(j?.id || ''))) return ''
    if (Date.now() - Number(j.at || 0) > DISK_TTL_MS) return ''
    return String(j.id)
  } catch { return '' }
}

function writeDiskId(cacheFile, id) {
  try { fs.writeFileSync(cacheFile, JSON.stringify({ id, at: Date.now() })) } catch { /* best effort */ }
}

export function resetScClientCache({ cacheFile = DEFAULT_CACHE_FILE, keepDisk = false } = {}) {
  cachedId = ''
  cachedAt = 0
  inflight = null
  if (!keepDisk) { try { fs.rmSync(cacheFile, { force: true }) } catch { /* best effort */ } }
}

export function findScClientId(js) {
  const m = /client_id\s*["':=]+\s*["']?([a-zA-Z0-9]{32})/.exec(String(js || ''))
  return m ? m[1] : ''
}

export function getScClientId({ fetchImpl = globalThis.fetch, timeoutMs = 8000, cacheFile = DEFAULT_CACHE_FILE } = {}) {
  if (cachedId && Date.now() - cachedAt < ID_TTL_MS) return Promise.resolve(cachedId)
  if (inflight) return inflight
  inflight = (async () => {
    let lastErr = null
    for (const page of ['https://soundcloud.com/discover', 'https://soundcloud.com/']) {
      try {
        const r = await fetchImpl(page, {
          headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(timeoutMs),
        })
        if (!r || !r.ok) { lastErr = new Error('SoundCloud: страница не открылась (' + (r && r.status) + ')'); continue }
        const html = await r.text()
        const scripts = [...new Set([
          ...[...html.matchAll(/src=["'](https:\/\/[a-z0-9-]+\.sndcdn\.com\/assets\/[^"']+\.js)["']/gi)].map(m => m[1]),
          ...[...html.matchAll(/https:\/\/[a-z0-9-]+\.sndcdn\.com\/assets\/[A-Za-z0-9._-]+\.js/g)].map(m => m[0]),
        ])]
        const tail = scripts.slice(-8).reverse()
        const texts = await Promise.all(tail.map(async (u) => {
          try {
            const sr = await fetchImpl(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(timeoutMs) })
            return sr && sr.ok ? await sr.text() : ''
          } catch { return '' }
        }))
        for (const js of texts) {
          const id = findScClientId(js)
          if (id) {
            cachedId = id
            cachedAt = Date.now()
            writeDiskId(cacheFile, id)
            return id
          }
        }
      } catch (e) { lastErr = e }
    }
    // SoundCloud иногда отдаёт страницу-заглушку без бандлов или режет сеть:
    // последний рабочий client_id из кэша (до суток) лучше, чем сразу отказ резерва.
    const diskId = readDiskId(cacheFile)
    if (diskId) return diskId
    throw lastErr || new Error('SoundCloud: client_id не найден')
  })().finally(() => { inflight = null })
  return inflight
}

/**
 * Обложка SoundCloud из API приходит как `…-large.jpg` — это 100×100 px.
 * В плеере она растягивается на ~400 px и мылится, поэтому просим у CDN
 * `t500x500`. Ссылки без известного размера оставляем как есть.
 */
export function scArtworkUrl(raw) {
  const u = String(raw || '').trim()
  if (!/^https?:\/\//i.test(u)) return ''
  return u.replace(
    /^(https?:\/\/[^/]+\/artworks-.+)-(?:large|badge|tiny|small|crop|mini|original|t\d+x\d+)(\.(?:jpe?g|png|webp))(\?.*)?$/i,
    '$1-t500x500$2$3',
  )
}

export function mapScCollection(collection, { splitScTitle } = {}) {
  const rows = []
  for (const t of Array.isArray(collection) ? collection : []) {
    if (!t || t.id == null) continue
    const url = String(t.permalink_url || '').trim()
    if (!url) continue
    const uploader = String(t.user?.username || t.user?.full_name || '').trim()
    const rawTitle = String(t.title || '').trim()
    const parsed = splitScTitle ? splitScTitle(rawTitle, uploader) : { artist: uploader, title: rawTitle }
    rows.push({
      id: 'sc:' + t.id,
      url,
      title: parsed.title || rawTitle,
      artist: parsed.artist || uploader,
      // Исходный uploader: splitScTitle мог забрать имя артиста из названия,
      // и тогда канал — единственное место, где виден второй соавтор.
      uploader,
      // Только обложка трека. Аватар загрузчика (user.avatar_url) — не обложка:
      // при artwork_url=null он показывал в плеере случайное лицо с канала.
      cover: scArtworkUrl(t.artwork_url),
      duration: Math.max(0, Math.round(Number(t.duration || 0) / 1000)),
      policy: String(t.policy || ''),
      explicit: 0,
      source: 'soundcloud',
    })
  }
  return rows
}

async function searchOnce(q, limit, cid, timeoutMs, fetchImpl) {
  const u = 'https://api-v2.soundcloud.com/search/tracks?q=' + encodeURIComponent(q) +
    '&client_id=' + encodeURIComponent(cid) + '&limit=' + encodeURIComponent(limit)
  const r = await fetchImpl(u, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) })
  if (r && (r.status === 401 || r.status === 403)) {
    const err = new Error('SoundCloud: HTTP ' + r.status)
    err.httpStatus = r.status
    throw err
  }
  if (!r || !r.ok) {
    const err = new Error('SoundCloud: HTTP ' + (r ? r.status : 0))
    err.httpStatus = r ? r.status : 0
    throw err
  }
  return r.json()
}

export async function scSearchDirect(q, { limit = 8, timeoutMs = 6000, fetchImpl = globalThis.fetch, splitScTitle } = {}) {
  const query = String(q || '').trim()
  if (!query) return []
  let cid = await getScClientId({ fetchImpl, timeoutMs: Math.min(timeoutMs, 8000) })
  let data
  try {
    data = await searchOnce(query, limit, cid, timeoutMs, fetchImpl)
  } catch (e) {
    if (e && (e.httpStatus === 401 || e.httpStatus === 403)) {
      resetScClientCache()
      cid = await getScClientId({ fetchImpl, timeoutMs: Math.min(timeoutMs, 8000) })
      data = await searchOnce(query, limit, cid, timeoutMs, fetchImpl)
    } else throw e
  }
  return mapScCollection(data?.collection, { splitScTitle })
}

export function scYtDlpArgs(clientId) {
  return clientId ? ['--extractor-args', 'soundcloud:client_id=' + clientId] : []
}

const tokensOf = (s) => normWords(s).split(' ').filter(w => w.length > 1)
const VERSIONS = /\b(?:remix|cover|slowed|sped|speed|live|instrumental|nightcore|reverb|extended|tiktok)\b/gi

/**
 * Выбор полной версии на SoundCloud: базовые слова названия без жанровых скобок,
 * точное совпадение версий (slowed/remix не подменяют оригинал), наличие артиста
 * в кредитах и отсев коротких сниппетов (<35 с — превью не нужны).
 */
export function scMatchTrack(items, artist, title, { release = null, verifiedReserve = null } = {}) {
  const wantBase = normWords(String(title || '').replace(/[([{][^\])}]*[)\]}]/g, ' ')) || normWords(title)
  const wantFull = normWords(title)
  const wantArtists = tokensOf(artist)
  if (!wantBase) return null
  let best = null
  let bestScore = 0
  for (const it of Array.isArray(items) ? items : []) {
    if (!it?.url) continue
    // Короткий клип/превью не выдаём за полный трек.
    // Короткий клип/превью не выдаём за полный трек. policy=SNIP — обрезанное превью Go+.
    if (it.policy === 'SNIP') continue
    if (it.duration != null && Number(it.duration) > 0 && Number(it.duration) < 35) continue
    if (release && verifiedReserve && !verifiedReserve(it, release)) continue
    // splitScTitle иногда меняет стороны («Track - Artist»): слова ищем в связке артист+название.
    const have = normWords(it.title)
    const combined = normWords([it.artist, it.title].join(' '))
    const haveWords = combined.split(' ')
    if (!combined || !wantBase.split(' ').every(w => haveWords.includes(w))) continue
    if (String(combined.match(VERSIONS)) !== String(wantFull.match(VERSIONS))) continue
    const credits = new Set(tokensOf([it.artist, it.title].join(' ')))
    const allArtists = wantArtists.every(w => credits.has(w))
    // Учитываем хотя бы первого артиста: на SC заливщик часто не пишет второго фитующего.
    if (wantArtists.length && !allArtists && !credits.has(wantArtists[0])) continue
    let score = diceSim(wantBase, have) * 3
    if (allArtists) score += 2
    if (artist && normWords(it.artist).includes(normWords(String(artist).split(',')[0]))) score += 1
    if (score > bestScore) { bestScore = score; best = it }
  }
  return best
}

const SEED_VARIANT_OK = new Set(['slowed', 'sped', 'speed', 'nightcore', 'reverb'])
const SEED_RISKY = /\b(?:remix|cover|live|instrumental|extended|tiktok|mashup|bootleg|remake|karaoke|acapella|rework)\b/g
const compactWords = (s) => normWords(s).replace(/ /g, '')
const versionTags = (s) => new Set((normWords(s).match(VERSIONS) || []).map((t) => t.toLowerCase()))

/**
 * Подбор звука на SoundCloud для ВЕКТОРА сида, когда превью Deezer/iTunes нет
 * (редкий/андеграунд-трек). Мягче scMatchTrack: замедленная/ускоренная версия
 * того же релиза даёт близкий вектор, а разница «don't»/«dont» и суффикса в
 * скобках не должна оставлять волну без затравки. При этом все заявленные
 * артисты и базовое название обязательны, а ремикс/кавер/лайв отсекаются.
 * Для доставки по-прежнему используется строгий scMatchTrack.
 */
export function scMatchSeed(items, artist, title) {
  const wantBase = compactWords(String(title || '').replace(/[([{][^\])}]*[)\]}]/g, ' ')) || compactWords(title)
  const wantArtists = tokensOf(artist)
  if (!wantBase || !wantArtists.length) return null
  const wantTags = versionTags(title)
  let best = null
  let bestScore = 0
  for (const it of Array.isArray(items) ? items : []) {
    if (!it?.url) continue
    if (it.policy === 'SNIP') continue
    if (it.duration != null && Number(it.duration) > 0 && Number(it.duration) < 35) continue
    const all = [it.artist, it.title].join(' ')
    const credits = new Set(tokensOf([all, it.uploader].filter(Boolean).join(' ')))
    if (!wantArtists.every((w) => credits.has(w))) continue
    const extraTags = (normWords(all).match(VERSIONS) || []).map((t) => t.toLowerCase())
      .filter((t) => !wantTags.has(t))
    if (extraTags.some((t) => !SEED_VARIANT_OK.has(t))) continue
    const extraRisky = (normWords(all).match(SEED_RISKY) || []).map((t) => t.toLowerCase())
      .filter((t) => !wantTags.has(t))
    if (extraRisky.length) continue
    const haveTags = versionTags(all)
    const sameTags = haveTags.size === wantTags.size && [...haveTags].every((t) => wantTags.has(t))
    const speedOnlyExtra = wantTags.size === 0 && extraTags.every((t) => SEED_VARIANT_OK.has(t))
    if (!sameTags && !speedOnlyExtra) continue
    const haveCompact = compactWords(all)
    if (!haveCompact.includes(wantBase)) continue
    let score = diceSim(wantBase, haveCompact) * 3
    if (sameTags) score += 2
    if (compactWords([it.title, it.artist].join(' ')).includes(wantBase)) score += 0.5
    if (score > bestScore) { bestScore = score; best = it }
  }
  return best
}
