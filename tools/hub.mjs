#!/usr/bin/env node
// Hub: каталоги (iTunes/Яндекс), поиск звука (YouTube/SoundCloud), скачивание с прогрессом
import fs from 'node:fs'
import path from 'node:path'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { cfg, DATA_DIR } from './config.mjs'
import { ensureNavidromeLibrary } from './navidrome-library.mjs'
import { readYmToken, verifyBySound } from './track-verify.mjs'
import { checkDownloaded } from './import-gate.mjs'
import { scSearchDirect, getScClientId, scArtworkUrl, resetScClientCache } from './sc-direct.mjs'
import { nodeJsRuntimeArgs } from './node-runtime.mjs'
import { publishTagged } from './import-art.mjs'
import { startAndWaitScan } from './library-scan.mjs'

const run = promisify(execFile)
// Пути и бинари — из настроек: data/config.json, env или автопоиск (tools/config.mjs).
const C = cfg()
const FF = C.paths.ffmpeg
const FFMPEG_DIR = FF ? path.dirname(FF) : ''
const STAGING = C.paths.staging
// Импорт кладём в подкаталог библиотеки: так его видно отдельно от основного фонда.
const LIBRARY = path.join(C.paths.library, 'Import')
const PY = C.paths.python || 'python'
// С 2025.11 yt-dlp требует внешний JS-рантайм для YouTube: без него не
// расшифровывается n-sig и часть форматов пропадает (симптом — «медленно»
// и 403). deno включён по умолчанию, но его нет — передаём тот node, что
// запустил хаб. Проверено: с этим флагом yt-dlp пишет «[jsc:node] Solving
// JS challenges using node», без него — «No supported JavaScript runtime».
const JS_RUNTIME = nodeJsRuntimeArgs()
const YM_TOKEN_FILE = C.paths.ymToken
import { recoverPlaylist, playlistPath, songPath, parseSong, sameRecording, transferSuffix } from './ym-transfer.mjs'
const YM_API = 'https://api.music.yandex.net'

// недавно сыгранное: повторный запуск волны/станции не должен начинать с того же трека
const RECENT = new Map()
const recentGet = (key) => RECENT.get(key) || []
function recentPush(key, ids) {
  const cur = RECENT.get(key) || []
  RECENT.set(key, [...ids, ...cur.filter((x) => !ids.includes(x))].slice(0, 160))
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-zа-я0-9]+/gi, ' ').trim()
const tokens = (s) => norm(s).split(' ').filter((w) => w.length > 1)
const safe = (s) => String(s || '').replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 100)

/**
 * Метка для отклонённого файла: дата И время.
 *
 * С одной датой два отказа одного трека за день перезаписывали друг друга, и
 * первая копия — единственное доказательство подмены — терялась.
 */
const badStamp = () => new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')

export function artistParts(name) {
  return String(name || '')
    .replace(/\s*-\s*Topic$/i, '')
    .split(/\s*(?:,|&|\bfeat\.|\bft\.|featuring|\bx\b|×)\s*/i)
    .map((x) => x.replace(/\([^)]*\)/g, '').trim())
    .filter((x) => x.length > 1)
}

function cleanArtist(name) {
  return artistParts(name)[0] || String(name || '').trim()
}

/**
 * Убрать из названия повторённого артиста: на SoundCloud трек часто назван
 * «Artist - Track», и в библиотеке получалось «Artist - Artist - Track».
 *
 * Сравнение по префиксу строки, а не через RegExp из имени артиста: имя может
 * содержать точки, скобки и звёзды, и собранная из него регулярка ломается.
 */
export function stripArtistPrefix(title, artist) {
  const t = String(title || '')
  const a = String(artist || '').trim()
  if (!t || !a) return t
  if (t.slice(0, a.length).toLowerCase() !== a.toLowerCase()) return t
  // После имени должен идти разделитель, иначе это просто трек с тем же началом.
  const rest = t.slice(a.length).replace(/^[\s]*[-\u2013\u2014][\s]*/, '')
  if (rest === t.slice(a.length)) return t
  return rest.trim() || t
}

/**
 * Разобрать название SoundCloud на артиста и трек.
 *
 * На SC настоящий артист часто стоит в названии, а uploader — это канал:
 * «Ural Mountains - Hardtekk (Slowed)» у uploader «Rukaasuu». Если показать это
 * как есть, в плеере будет «Rukaasuu — Ural Mountains - Hardtekk (Slowed)»,
 * то есть чужое имя вместо артиста.
 *
 * Режем только при явном разделителе и только если левая часть похожа на имя
 * артиста: без скобок и квадратных скобок (иначе «Track (Remix) - Radio» сломается).
 */
export function splitScTitle(title, uploader) {
  const t = String(title || '').trim()
  const up = String(uploader || '').trim()
  if (!t) return { artist: up, title: t }
  // Сначала пробуем убрать uploader-префикс: тогда artist остаётся uploader.
  const stripped = stripArtistPrefix(t, up)
  if (stripped !== t) return { artist: up, title: stripped }
  const m = /^([^-–—()\[\]]{2,60}?)\s*[-–—]\s*(.+)$/.exec(t)
  if (!m) return { artist: up, title: t }
  const left = m[1].trim()
  const right = m[2].trim()
  if (left.length < 2 || right.length < 2) return { artist: up, title: t }
  return { artist: left, title: right }
}

function scoreCandidate(c, wantTitle, wantArtists, wantDur) {
  const ct = tokens(c.title)
  const tt = tokens(wantTitle)
  const titleHits = tt.length ? tt.filter((w) => ct.includes(w)).length / tt.length : 0
  let artistScore = 0
  if (wantArtists.length) {
    let hits = 0
    for (const a of wantArtists) {
      const at = tokens(a)
      if (at.length && at.every((w) => ct.includes(w))) hits++
    }
    artistScore = hits / wantArtists.length
  }
  let durScore = 0
  if (wantDur && c.duration) {
    const diff = Math.abs(c.duration - wantDur)
    durScore = diff <= 6 ? 1 : Math.max(0, 1 - diff / 60)
  }
  // Канал, совпадающий с артистом, — сильный признак оригинала: у reupload'ов
  // в названии артист тоже есть, а канал чужой. Лишние версии (slowed, reverb,
  // sped up, remix, cover) при запросе оригинала штрафуем, иначе при пустой
  // длительности они выигрывали по числу совпавших слов.
  const channels = tokens(c.channel || '')
  let channelScore = 0
  if (wantArtists.length && channels.length) {
    let hits = 0
    for (const a of wantArtists) {
      const at = tokens(a)
      if (at.length && at.every((w) => channels.includes(w))) hits++
    }
    channelScore = hits / wantArtists.length
  }
  const extra = versionFlags(c.title).filter((f) => !versionFlags(wantTitle).includes(f))
  const missing = versionFlags(wantTitle).filter((f) => !versionFlags(c.title).includes(f))
  return titleHits * 2 + artistScore * 1.5 + durScore * 1.2 + channelScore * 2 - extra.length * 5 - missing.length * 5
}

/**
 * Версия записи по названию: slowed/reverb/sped/remix/cover и т.п.
 *
 * Нужна, чтобы «GUNSHOT» не превращался в «Gunshot (slowed & reverb)», если у
 * трека не указана длительность: slowed-версия ловила совпадение по словам и
 * выигрывала у оригинала, а проверка звука потом браковала уже скачанный файл.
 */
export function versionFlags(text) {
  const t = String(text || '').toLowerCase()
  const out = []
  if (/super[\s-]*slow|ultra[\s-]*slow|\bslow/.test(t)) out.push('slowed')
  if (/reverb/.test(t)) out.push('reverb')
  if (/sped[\s-]*up|speed[\s-]*up|nightcore/.test(t)) out.push('sped')
  if (/bass[\s-]*(boost|boosted)/.test(t)) out.push('bass')
  if (/\b(remix|rmx)\b/.test(t)) out.push('remix')
  if (/\bcover\b/.test(t)) out.push('cover')
  if (/\b(instrumental|karaoke|8d)\b/.test(t)) out.push('instrumental')
  return out
}

export async function pickVideo(query, wantTitle, wantArtists, wantDur) {
  const { stdout } = await run(PY, [
    '-m', 'yt_dlp', 'ytsearch6:' + query,
    '--flat-playlist', '--dump-json', '--no-warnings', '--quiet',
  ], { timeout: 90000, maxBuffer: 1024 * 1024 * 16 })
  const cands = []
  for (const line of stdout.split('\n')) {
    if (!line.trim()) continue
    try {
      const j = JSON.parse(line)
      cands.push({ id: j.id, title: j.title || '', duration: Math.round(j.duration || 0), channel: j.uploader || '' })
    } catch { /* skip */ }
  }
  if (!cands.length) return null
  cands.sort((a, b) => scoreCandidate(b, wantTitle, wantArtists, wantDur) - scoreCandidate(a, wantTitle, wantArtists, wantDur))
  return candidateConfident(cands[0], wantTitle, wantArtists, wantDur) ? cands[0] : null
}

/**
 * Есть ли уверенность, что кандидат — это тот самый трек.
 *
 * Зачем порог. Раньше pickVideo возвращал cands[0] без проверки: если все шесть
 * кандидатов чужие, в библиотеку ложился «наименее далёкий из плохих». Так
 * появились файлы с верным названием и чужой музыкой — замер 2026-12-10, 10 из
 * 48. Имя и обложка подмену не выдают, поэтому решать должно совпадение слов.
 *
 * Правила намеренно мягкие: у slowed-версий и ремастеров название бывает
 * переставлено. Отсекаем только заведомо чужое.
 */
export function candidateConfident(cand, wantTitle, wantArtists, wantDur) {
  if (!cand) return false
  const ct = tokens(cand.title)
  const tt = tokens(wantTitle)
  const titleHits = tt.length ? tt.filter((w) => ct.includes(w)).length / tt.length : 1
  // Версия записи должна совпадать: slowed/sped/remix не подставляем под
  // оригинал и наоборот — даже если название и длительность «в допуске».
  const wantFlags = versionFlags(wantTitle)
  const candFlags = versionFlags(cand.title)
  if (candFlags.length !== wantFlags.length || candFlags.some((f) => !wantFlags.includes(f))) return false
  let artistHits = 0
  for (const a of wantArtists || []) {
    const at = tokens(a)
    if (at.length && at.every((w) => ct.includes(w))) artistHits += 1
  }
  // Название не совпало ни одним словом — это не тот трек, что бы там ни было
  // с темпом и длительностью.
  if (tt.length && titleHits === 0) return false
  // Длительность мимо допуска — это другая версия или другой трек. Допуск 15%
  // и не меньше 15 с: у slowed-версий длина отличается законно, но источник
  // уже описывает именно ту версию, которую просят, поэтому сверять есть с чем.
  // Замер: NBA x MYLANCORE — 164.6 с против 130.9 с (26%), ENIGMA — 306 против
  // 102.6 (198%). Порог 35% пропускал первое.
  const durOff = wantDur && cand.duration ? Math.abs(cand.duration - wantDur) : 0
  if (wantDur && cand.duration && durOff > Math.max(15, wantDur * 0.15)) return false
  // Ни артиста, ни большей части названия — уверенности нет.
  if (!artistHits && titleHits < 0.6) return false
  return true
}

export let currentChild = null

export function killCurrentChild() {
  try { if (currentChild) { currentChild.kill('SIGKILL'); currentChild = null } } catch { /* ignore */ }
}

// одна загрузка за раз: параллельные yt-dlp/ffmpeg писали в один staging-файл
let dlChain = Promise.resolve()
function withDownloadLock(fn) {
  const p = dlChain.then(() => fn())
  dlChain = p.then(() => {}, () => {})
  return p
}

const YT_DL_TIMEOUT = 20 * 60 * 1000
// Сколько раз перезапускать yt-dlp на отказе. Каждый запуск = свежий
// ре-экстракт URL, то есть другой edge-сервер googlevideo.
const YT_ATTEMPTS = 3
function runWithProgress(args, onProgress, timeoutMs = YT_DL_TIMEOUT) {
  return new Promise((resolve, reject) => {
    const child = spawn(PY, args, { windowsHide: true })
    currentChild = child
    let err = ''
    let out = ''
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      try { child.kill('SIGKILL') } catch { /* ignore */ }
      if (currentChild === child) currentChild = null
      reject(new Error('yt-dlp: таймаут ' + Math.round(timeoutMs / 1000) + ' с'))
    }, timeoutMs)
    if (timer.unref) timer.unref()
    const onData = (chunk) => {
      const text = String(chunk)
      if (out.length < 8192) out += text
      for (const line of text.split(/[\r\n]+/)) {
        const m = line.match(/\[download\]\s+([0-9.]+)%/)
        if (m && onProgress) onProgress(Math.min(100, Math.round(Number(m[1]))))
      }
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', (c) => { if (err.length < 8192) err += String(c) })
    child.on('error', (e) => {
      clearTimeout(timer)
      if (settled) return
      settled = true
      reject(e)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (currentChild === child) currentChild = null
      if (settled) return
      settled = true
      if (code === 0) resolve(out)
      else reject(new Error((err || out).slice(-400) || 'yt-dlp exit ' + code))
    })
  })
}

import { deezerMetadata } from './catalog-search.mjs'

export async function deezerSearch(q, limit = 12) {
  const url = 'https://api.deezer.com/search?q=' + encodeURIComponent(q) + '&limit=' + limit
  const j = await (await fetch(url, { signal: AbortSignal.timeout(4000) })).json()
  return (j.data || []).map((t) => ({
    id: String(t.id),
    title: t.title,
    artist: (t.artist && t.artist.name) || '',
    album: (t.album && t.album.title) || '',
    cover: (t.album && t.album.cover_medium) || '',
    duration: t.duration,
    preview: t.preview || '',
    explicit: t.explicit_lyrics ? 1 : 0,
    source: 'deezer',
    ...deezerMetadata(t),
  }))
}

export async function deezerTrack(id) {
  const t = await (await fetch('https://api.deezer.com/track/' + id)).json()
  if (!t || t.error) throw new Error('deezer track ' + id + ' not found')
  return {
    id: String(t.id),
    title: t.title,
    artist: (t.artist && t.artist.name) || '',
    album: (t.album && t.album.title) || '',
    cover: (t.album && t.album.cover_medium) || '',
    duration: t.duration,
    explicit: t.explicit_lyrics ? 1 : 0,
    source: 'deezer',
    ...deezerMetadata(t),
  }
}

/**
 * Поиск именно артистов и групп (entity=musicArtist): по названию группы поиск треков
 * отдаёт сольников, а этот — саму группу («Кино», «Мумий Тролль», «AC/DC»).
 */
export async function itunesArtistSearch(q, limit = 12) {
  const url = 'https://itunes.apple.com/search?media=music&entity=musicArtist&limit=' + limit + '&term=' + encodeURIComponent(q)
  const j = await (await fetch(url, { signal: AbortSignal.timeout(4000) })).json()
  return (j.results || []).map((a) => String(a.artistName || '').trim()).filter(Boolean)
}

export async function itunesSearch(q, limit = 12) {
  const url = 'https://itunes.apple.com/search?media=music&limit=' + limit + '&term=' + encodeURIComponent(q)
  const j = await (await fetch(url, { signal: AbortSignal.timeout(4000) })).json()
  return (j.results || []).map((t) => ({
    id: 'itunes:' + t.trackId,
    title: t.trackName || '',
    artist: t.artistName || '',
    album: t.collectionName || '',
    cover: (t.artworkUrl100 || '').replace('100x100', '600x600'),
    preview: t.previewUrl || '',
    duration: Math.round((t.trackTimeMillis || 0) / 1000),
    // Жанр нужен пополнению каталога: без него трек не попадёт в жанровые станции.
    genre: String(t.primaryGenreName || '').trim(),
    releaseDate: t.releaseDate || null,
    year: Number(/^\d{4}(?=-)/.exec(t.releaseDate || '')?.[0]) || null,
    explicit: t.trackExplicitness === 'explicit' || t.collectionExplicitness === 'explicit' ? 1 : 0,
    source: 'itunes',
  }))
}

export function ymTokenRecord() {
  try { const j = JSON.parse(fs.readFileSync(YM_TOKEN_FILE, 'utf8')); return j && typeof j === 'object' ? j : {} } catch { return {} }
}

export function ymToken() {
  return ymTokenRecord().token || ''
}

/**
 * Состояние доступа к Яндексу. Токен может лежать на диске и при этом быть
 * мёртвым: подписка кончилась или токен отозвали. Тогда поиск молча отдаёт
 * пусто, и это выглядит как «поиск стал хуже», а не как «источник отвалился».
 * Поэтому любой 401/403 запоминаем и показываем в интерфейсе честно.
 */
let YM_AUTH = { state: 'unknown', at: 0, reason: '' }

/**
 * tokenOverride — только для тестов: иначе состояние не проверить, не трогая
 * настоящий файл токена пользователя.
 */
export function ymAuthState(tokenOverride) {
  const token = tokenOverride === undefined ? ymToken() : tokenOverride
  if (!token) return { state: 'none', at: 0, reason: 'токен не подключён' }
  // Час: после успешного запроса старую ошибку больше не показываем.
  if (YM_AUTH.state === 'expired' && Date.now() - YM_AUTH.at > 60 * 60 * 1000) {
    YM_AUTH = { state: 'unknown', at: 0, reason: '' }
  }
  return { ...YM_AUTH }
}

export function ymAuthOk() {
  if (YM_AUTH.state !== 'ok') YM_AUTH = { state: 'ok', at: Date.now(), reason: '' }
}

/** Сброс запомненного состояния — для тестов и после повторного входа. */
export function ymAuthReset() {
  YM_AUTH = { state: 'unknown', at: 0, reason: '' }
}

/** Вызывать сразу после fetch к Яндексу: 401/403 — токен мёртв. */
export function ymAuthCheck(res) {
  try {
    if (!res) return
    if (res.status === 401 || res.status === 403) {
      YM_AUTH = { state: 'expired', at: Date.now(), reason: 'токен истёк или подписка закончилась' }
      return
    }
    if (res.ok) ymAuthOk()
  } catch { /* заголовки недоступны — не наша беда */ }
}

const YM_HEADERS = () => ({ Authorization: 'OAuth ' + ymToken(), 'User-Agent': 'MangoMusic/0.1' })

function ymTrack(t) {
  const album = (t.albums || [])[0] || {}
  const cover = t.coverUri || album.coverUri || ''
  return {
    id: 'ym:' + t.id + ':' + (album.id || ''),
    title: t.title || '',
    artist: (t.artists || []).map((a) => a.name).join(', '),
    album: album.title || '',
    cover: cover ? 'https://' + cover.replace('%%', '600x600') : '',
    duration: Math.round((t.durationMs || 0) / 1000),
    explicit: t.explicit ? 1 : 0,
    source: 'yandex',
  }
}

/** «Моя волна» из Яндекса: персональная станция пользователя. */
export async function ymWave(limit = 20) {
  if (!ymToken()) return []
  const out = []
  const seen = new Set()
  for (let round = 0; round < 8 && out.length < limit * 2; round++) {
    const r = await fetch(YM_API + '/rotor/station/user:onyourwave/tracks?settings2=true', {
      headers: YM_HEADERS(), signal: AbortSignal.timeout(6000),
    })
    const j = await r.json()
    const seq = ((j.result || {}).sequence || [])
    for (const s of seq) {
      const t = s.track
      if (!t || !t.id || seen.has(t.id)) continue
      seen.add(t.id)
      out.push(t)
    }
  }
  const recent = recentGet('wave')
  const fresh = out.filter((t) => !recent.includes(t.id))
  const picked = (fresh.length >= Math.min(8, limit) ? fresh : out).slice(0, limit)
  recentPush('wave', picked.map((t) => t.id))
  return picked.map(ymTrack)
}

/** Похожие треки на конкретный трек Яндекса (id вида 1234:5678). */
export async function ymSimilar(trackId, limit = 20) {
  if (!ymToken() || !trackId) return []
  const r = await fetch(YM_API + '/tracks/' + trackId + '/similar?limit=' + limit, {
    headers: YM_HEADERS(), signal: AbortSignal.timeout(6000),
  })
  const j = await r.json()
  const sim = (j.result || {}).similarTracks || j.result || []
  return (Array.isArray(sim) ? sim : []).map((x) => x.track || x).filter((t) => t && t.title).slice(0, limit).map(ymTrack)
}

/** Обратная связь для обучения волны: like / dislike / skip. */
export async function ymFeedback(trackId, type, batchId) {
  if (!ymToken() || !trackId) return { ok: false }
  const r = await fetch(YM_API + '/rotor/station/user:onyourwave/feedback', {
    method: 'POST',
    headers: { ...YM_HEADERS(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ type, trackId: String(trackId), batchId: batchId || undefined }),
    signal: AbortSignal.timeout(6000),
  })
  return { ok: r.status === 200, status: r.status }
}

/** Станции настроений/занятий/жанров. */
export async function ymStations() {
  if (!ymToken()) return []
  const r = await fetch(YM_API + '/rotor/stations/list', { headers: YM_HEADERS(), signal: AbortSignal.timeout(6000) })
  const j = await r.json()
  return (j.result || []).map((row) => {
    const s = row.station || row
    const id = s.id || {}
    return {
      id: (id.type || '') + ':' + (id.tag || ''),
      name: s.name || '',
      kind: id.type || '',
      image: s.fullImageUrl ? 'https://' + String(s.fullImageUrl).replace('%%', '300x300') : '',
      color: (s.icon && s.icon.backgroundColor) || '#2a2136',
    }
  }).filter((s) => s.name && s.id !== ':')
}

/** Треки произвольной станции (жанр/настроение/активность). */
export async function ymStationTracks(stationId, limit = 20) {
  if (!ymToken() || !stationId) return []
  const r = await fetch(YM_API + '/rotor/station/' + encodeURIComponent(stationId) + '/tracks?settings2=true', {
    headers: YM_HEADERS(), signal: AbortSignal.timeout(6000),
  })
  const j = await r.json()
  const seq = ((j.result || {}).sequence || [])
  const all = seq.map((s) => s.track).filter(Boolean)
  const key = 'st:' + stationId
  const recent = recentGet(key)
  const fresh = all.filter((t) => !recent.includes(t.id))
  const picked = (fresh.length >= 6 ? fresh : all).slice(0, limit)
  recentPush(key, picked.map((t) => t.id))
  return picked.map(ymTrack)
}

export async function ymSearch(q, limit = 10, { requireSuccess = false } = {}) {
  const token = ymToken()
  if (!token && requireSuccess) throw Error('YM_SEARCH_UNAVAILABLE')
  if (!token) return []
  const r = await fetch(YM_API + '/search?text=' + encodeURIComponent(q) + '&type=track&page=0', {
    headers: { Authorization: 'OAuth ' + token, 'User-Agent': 'MangoMusic/0.1' },
    signal: AbortSignal.timeout(4500),
  })
  ymAuthCheck(r)
  // 401 не бросаем: поиск склеивает несколько источников, и падать из-за
  // одного мёртвого токена незачем. Просто отдаём пусто и запоминаем причину.
  if (!r.ok && requireSuccess) throw Error('YM_SEARCH_UNAVAILABLE')
  if (!r.ok) return []
  const j = await r.json()
  // A malformed successful response is not evidence that the recording is absent.
  if (requireSuccess && (!j?.result || (j.result.tracks != null && !Array.isArray(j.result.tracks.results)))) {
    throw Error('YM_SEARCH_UNAVAILABLE')
  }
  const tracks = ((j.result || {}).tracks || {}).results || []
  return tracks.slice(0, limit).map((t) => {
    const album = (t.albums || [])[0] || {}
    const cover = t.coverUri || album.coverUri || ''
    return {
      id: 'ym:' + t.id + ':' + (album.id || ''),
      title: ymTrackTitle(t.title, t.version),
      artist: (t.artists || []).map((a) => a.name).join(', '),
      album: album.title || '',
      cover: cover ? 'https://' + cover.replace('%%', '600x600') : '',
      duration: Math.round((t.durationMs || 0) / 1000),
      explicit: t.explicit ? 1 : 0,
      source: 'yandex',
    }
  })
}

export function ymTrackTitle(title, version) {
  const name = (title || '').trim()
  const suffix = (version || '').trim()
  if (!name || !suffix || name.toLowerCase().endsWith(`(${suffix.toLowerCase()})`)) return name
  return `${name} (${suffix})`
}

function flatFromJson(stdout, mapFn) {
  const out = []
  for (const line of stdout.split('\n')) {
    if (!line.trim()) continue
    try { out.push(mapFn(JSON.parse(line))) } catch { /* skip */ }
  }
  return out
}

export async function ytSearch(q, limit = 8) {
  const { stdout } = await run(PY, [
    '-m', 'yt_dlp', 'ytsearch' + limit + ':' + q,
    '--flat-playlist', '--dump-json', '--no-warnings', '--quiet',
  ], { timeout: 60000, maxBuffer: 1024 * 1024 * 12 })
  return flatFromJson(stdout, (j) => ({
    id: 'yt:' + j.id,
    url: 'https://www.youtube.com/watch?v=' + j.id,
    title: j.title || '',
    artist: j.uploader || j.channel || '',
    cover: 'https://i.ytimg.com/vi/' + j.id + '/hqdefault.jpg',
    duration: Math.round(j.duration || 0),
    explicit: 0,
    source: 'youtube',
  }))
}

export async function scSearch(q, limit = 6, timeout = 45000) {
  // Быстрый путь без Python: api-v2.soundcloud.com с client_id из JS-бандлов (~0.3 с
  // вместо 4–9 с и падений «Unable to extract client id» у yt-dlp). Если сам API
  // ответил (даже пусто) — не тратим ещё 6 с на запуск yt-dlp с тем же поиском.
  const directTimeout = Math.max(1200, Math.min(timeout - 1500, 6000))
  let directError = null
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await scSearchDirect(q, { limit, timeoutMs: directTimeout, splitScTitle })
    } catch (e) {
      directError = e
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 200))
        try { resetScClientCache() } catch { /* best effort */ }
      }
    }
  }
  console.log('[sc-search] прямой API недоступен, fallback yt-dlp:', String(directError?.message || directError).slice(0, 100))
  const clientId = await getScClientId({ timeoutMs: 4000 }).catch(() => '')
  const pyOpts = 'quiet=True, no_warnings=True, cachedir=False, extract_flat=True, skip_download=True, socket_timeout=3, extractor_retries=0, retries=0' +
    (clientId ? ", extractor_args={'soundcloud': {'client_id': [" + JSON.stringify(clientId) + "]}}" : '')
  const { stdout } = await run(PY, [
    // Берём только выдачу: обработка каждой обложки может исчерпать весь таймаут.
    '-X', 'utf8', '-c', [
      'import json, sys, yt_dlp',
      'with yt_dlp.YoutubeDL(dict(' + pyOpts + ')) as y:',
      '    result = y.extract_info(sys.argv[1], download=False, process=False)',
      '    for row in result["entries"]:',
      '        if row and row.get("id"): print(json.dumps({k:row.get(k) for k in ("id","uploader","title","duration","url","thumbnails")}))',
    ].join('\n'), 'scsearch' + limit + ':' + q,
  ], { timeout, maxBuffer: 1024 * 1024 * 12 })
  return flatFromJson(stdout, (j) => {
    const uploader = j.uploader || ''
    const rawTitle = j.title || ''
    // На SoundCloud название часто начинается с артиста: «Artist - Track».
    // Без чистки файл в библиотеке получался «Artist - Artist - Track».
    const parsed = splitScTitle(rawTitle, uploader)
    return {
    id: 'sc:' + j.id,
    url: j.url || '',
    title: parsed.title || rawTitle,
    artist: parsed.artist || uploader,
    cover: scArtworkUrl(j.thumbnails && j.thumbnails.length ? j.thumbnails[j.thumbnails.length - 1].url : ''),
    duration: Math.round(j.duration || 0),
    explicit: 0,
    source: 'soundcloud',
    }
  })
}


export function ytCoverFallbacks(url) {
  const m = /^https?:\/\/i\d*\.ytimg\.com\/(?:vi|vi_webp)\/([A-Za-z0-9_-]{11})(?:\/|$)/i.exec(String(url || ''))
  return m ? [
    'https://i.ytimg.com/vi/' + m[1] + '/maxresdefault.jpg',
    'https://i.ytimg.com/vi/' + m[1] + '/hqdefault.jpg',
  ] : []
}

async function fetchCover(url, base) {
  if (!url) return null
  const link = String(url)
  if (!/^https?:\/\//i.test(link)) return null
  const candidates = [...new Set([...ytCoverFallbacks(link), link])]
  for (const target of candidates) {
    try {
      const r = await fetch(target, {
        signal: AbortSignal.timeout(8000),
        headers: { 'User-Agent': 'MangoMusic/0.1' },
      })
      if (!r.ok) continue
      const len = Number(r.headers.get('content-length') || 0)
      if (len > 2 * 1024 * 1024) continue
      const buf = Buffer.from(await r.arrayBuffer())
      if (!buf.length || buf.length > 2 * 1024 * 1024) continue
      fs.mkdirSync(STAGING, { recursive: true })
      const file = path.join(STAGING, base + '-cover.jpg')
      fs.writeFileSync(file, buf)
      return file
    } catch { /* следующий вариант */ }
  }
  return null
}

export async function embedCover(mp3, coverFile, meta) {
  if (!coverFile) return false
  const isMp4 = /\.(m4a|mp4|aac)$/i.test(mp3)
  const tmp = mp3.replace(/(\.[a-z0-9]+)$/i, '-tagged$1')
  const cleanT = String(meta.title || '').replace(/^\s*Topic\s*-\s*/i, '').trim()
  try {
    const args = [
      '-y', '-v', 'error',
      '-i', mp3,
      '-i', coverFile,
      '-map', '0:a', '-map', '1:v',
    ]
    if (isMp4) args.push('-c', 'copy', '-c:v', 'copy')
    else args.push('-c:a', 'copy', '-c:v', 'mjpeg')
    args.push('-disposition:v', 'attached_pic')
    if (!isMp4) args.push('-id3v2_version', '3')
    args.push(
      '-metadata:s:v', 'title=Album cover',
      '-metadata:s:v', 'comment=Cover (front)',
      '-metadata', 'title=' + cleanT,
      '-metadata', 'artist=' + meta.artist,
      '-metadata', 'album=' + ((meta.ymImportId && meta.album) || cleanT || 'Импорт'),
      '-metadata', 'album_artist=' + meta.artist,
      tmp,
    )
    await run(FF, args, { timeout: 120000 })
    if (fs.existsSync(tmp) && fs.statSync(tmp).size > 1024) {
      fs.renameSync(tmp, mp3)
      return true
    }
  } catch { /* без обложки тоже играет */ }
  fs.rmSync(tmp, { force: true })
  return false
}

export function downloadTrack(meta, onLog = () => {}, onProgress = () => {}) {
  return withDownloadLock(() => downloadTrackInner(meta, onLog, onProgress))
}

/**
 * Длительность файла в секундах через ffprobe. 0 — не прочитать.
 * Нужна, чтобы отличить «скачался нужный трек» от «скачался чужой с тем же
 * названием»: имя и обложка подмену не выдают, а длина выдаёт.
 */
async function probeDuration(file) {
  const ffprobe = FF ? FF.replace(/ffmpeg(\.exe)?$/i, 'ffprobe$1') : 'ffprobe'
  try {
    const { stdout } = await run(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { timeout: 30000 })
    return Number(String(stdout).trim()) || 0
  } catch { return 0 }
}

async function downloadTrackInner(meta, onLog = () => {}, onProgress = () => {}) {
  // ID из выдачи задаёт конкретную версию, даже если клиент не передал URL.
  const sourceId = String(meta.id || '')
  const videoId = sourceId.startsWith('yt:') ? sourceId.slice(3) : null
  if (videoId !== null && !/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
    throw new Error('Некорректный ID ролика YouTube')
  }
  fs.mkdirSync(STAGING, { recursive: true })
  fs.mkdirSync(LIBRARY, { recursive: true })

  let target = videoId ? 'https://www.youtube.com/watch?v=' + videoId : meta.url || ''
  if (!target) {
    const parts = artistParts(meta.artist)
    const primary = cleanArtist(meta.artist)
    const title = String(meta.title || '')
    const tries = [
      (primary + ' ' + title).trim(),
      (parts.slice(0, 2).join(' ') + ' ' + title).trim(),
      (title + ' ' + primary).trim(),
      title.trim(),
    ].filter((x, i, arr) => x.length > 1 && arr.indexOf(x) === i)
    for (const q of tries) {
      try {
        // БЕЗ суффикса « audio». Это не стилистика: замер 2026-12-10 показал,
        // что «nashi ENIGMA audio» возвращает с YouTube «COSMO» и «KALYPSO»,
        // а «nashi ENIGMA» — правильные ENIGMA/slowed/super slowed. На запрос
        // «SXLSH panamera x hoodtrap audio» не приходит вообще ничего.
        // Именно из-за этого суффикса в библиотеку попадали чужие треки:
        // pickVideo честно выбирал лучшего из мусора.
        const pick = await pickVideo(q, title, parts, meta.duration)
        if (pick && pick.id) { target = 'https://www.youtube.com/watch?v=' + pick.id; break }
      } catch { /* next */ }
    }
  }
  // Раньше здесь стоял фолбэк `ytsearch1:` — первый результат вслепую. Именно он
  // и заносил в библиотеку чужие треки: искать «хоть что-нибудь» хуже, чем
  // честно сказать «не нашёл». Пусть человек решит сам, а не получит подмену.
  if (!target) {
    throw new Error('не нашёл подходящий ролик для «' + cleanArtist(meta.artist) + ' — ' + String(meta.title || '') + '»: ни один кандидат не совпал по названию')
  }
  const query = target

  const cleanA = cleanArtist(meta.artist)
  const cleanT = String(meta.title || '').replace(/^\s*Topic\s*-\s*/i, '').trim()
  // В Windows регистр пути незначим, а регистр ID значим. Суффикс — после обрезки имени.
  const suffix = videoId ? ' [yt-' + Buffer.from(videoId).toString('hex') + ']' : meta.ymImportId ? transferSuffix(meta) : ''
  const base = safe(cleanA + ' - ' + cleanT) + suffix
  const stag = base + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
  const outTpl = path.join(STAGING, stag + '.%(ext)s')
  onLog('качаю: ' + base)

  // Ретрай с РЕ-ЭКСТРАКТОМ. Внутренние повторы yt-dlp долбят тот же битый
  // URL, поэтому «Giving up after 10 retries» ничего не лечит: отказ приходит
  // от конкретного edge-сервера googlevideo (rr1---sn-...), а новый запуск
  // разрешает URL заново и обычно попадает на рабочий.
  const raw = path.join(STAGING, stag + '.mp3')
  let dlErr = null
  for (let attempt = 1; attempt <= YT_ATTEMPTS; attempt++) {
    try {
      if (attempt > 1) onLog('повтор ' + attempt + '/' + YT_ATTEMPTS + ': ' + base)
      await runWithProgress([
        '-m', 'yt_dlp',
        ...JS_RUNTIME,
        // Для точного videoId дефолтный клиент часто получает 403 на CDN
        // (замер 2026-12-26), тогда как visionos отдаёт файл без PO-токена.
        ...(videoId ? ['--ignore-config', '--extractor-args', 'youtube:player_client=' + String(process.env.YT_YTDLP_CLIENT || 'visionos')] : []),
        query,
        '-x', '--audio-format', 'mp3', '--audio-quality', '0',
        '--no-playlist', '--no-warnings', '--newline',
        '--retries', '2', '--fragment-retries', '2',
        '--ffmpeg-location', FFMPEG_DIR,
        '-o', outTpl,
      ], onProgress)
      // Код выхода 0 ещё не значит «скачалось»: ytsearch может выбрать мёртвый
      // ролик, yt-dlp завершится успешно, а файла не будет. Раньше это вылетало
      // наружу без повтора — теперь считается поводом попробовать снова.
      if (!fs.existsSync(raw)) throw new Error('файл не появился после yt-dlp')
      dlErr = null
      break
    } catch (e) {
      dlErr = e
      if (attempt < YT_ATTEMPTS) await new Promise((r) => setTimeout(r, 1200 * attempt))
    }
  }
  if (dlErr) throw dlErr

  // Проверка «а то ли скачалось» ДО записи в библиотеку.
  //
  // Две заслонки, и обе нужны. Первая — длительность: замер 2026-12-10, из 48
  // файлов 10 оказались чужими (ENIGMA 306 с против 102.6 у источника).
  // Вторая — звук: подделка с верным названием, артистом и длиной первую
  // заслонку проходит (GoldZoro 183/183, NIGHTFXRCE 113/113 — и оба чужие).
  // Метаданные такое не ловят, только огибающая. Замер: верные 0.95-0.998,
  // подмены 0.33-0.50, порог 0.75. Подробности — docs/AUDIO-FINGERPRINT-MEASUREMENT.md.
  // Две заслонки в одном месте (tools/import-gate.mjs): длительность и звук.
  // Звук сверяется ВСЕГДА, даже когда длительности нет: именно совпавшая
  // длина и была дырой (GoldZoro 183/183 — подмена). Эталон — полный трек из
  // Яндекса, не превью: у перкуссивной музыки превью не даёт разделения.
  {
    const gate = await checkDownloaded({
      file: raw,
      artist: cleanA,
      title: cleanT,
      token: readYmToken(cfg()),
      ffmpeg: FF,
      workDir: path.join(STAGING, '.ref'),
      wantDur: meta.duration,
      probeDuration,
      // Ролик выбран пользователем по ссылке (yt:<videoId>): подмена исключена
      // самим URL. Сверка с поиском Яндекса браковала бы каверы и версии,
      // которых нет в каталоге — для точного ID оставляем только проверку длины.
      verifyBySound: videoId ? async () => ({ verdict: 'unchecked' }) : verifyBySound,
    })
    if (!gate.ok) {
      // Не удаляем молча: подмена переименовывается и остаётся для разбора.
      const bad = path.join(LIBRARY, base + '.mp3.bad-' + badStamp())
      try {
        fs.mkdirSync(LIBRARY, { recursive: true })
        fs.copyFileSync(raw, bad)
      } catch { /* копия не удалась — ниже всё равно отказ */ }
      fs.rmSync(raw, { force: true })
      throw new Error(gate.reason + ' (копия: ' + path.basename(bad) + ')')
    }
    if (gate.sound && gate.sound.verdict === 'same') onLog('звук совпал: ' + gate.sound.score.toFixed(3))
    else if (gate.sound) onLog('звук не проверен: ' + gate.sound.reason)
  }

  const final = path.join(LIBRARY, base + '.mp3')
  const tagged = path.join(STAGING, stag + '.tagged.mp3')
  await run(FF, [
    '-y', '-v', 'error', '-i', raw, '-c', 'copy',
    '-metadata', 'title=' + cleanT,
    '-metadata', 'artist=' + meta.artist,
    '-metadata', 'album=' + ((meta.ymImportId && meta.album) || cleanT || 'Импорт'),
    '-metadata', 'album_artist=' + meta.artist,
    tagged,
  ], { timeout: 120000 })
  fs.rmSync(raw, { force: true })
  const coverFile = await fetchCover(meta.cover, stag)
  await publishTagged(tagged, final, coverFile, (file, art) => embedCover(file, art, meta))
  onProgress(100)
  onLog('готово: ' + base)
  return final
}

/** Прямая ссылка на mp3 из Яндекса — играем сразу, без скачивания в библиотеку. */
/** Чистая классификация отказа download-info: снятый трек (no-rights) — не смерть токена. */
export function classifyYmDownloadFailure(status, bodyText = '') {
  let msg = ''
  try { msg = String(JSON.parse(bodyText)?.result?.message || '') } catch { /* не JSON */ }
  const noRights = status === 403 && (msg === 'no-rights' || /no-rights|track-download-info-error/i.test(bodyText))
  if (status === 403 && noRights) {
    return { kind: 'unavailable', code: 'YM_TRACK_UNAVAILABLE', message: 'яндекс: эта запись недоступна (снята правообладателем или нет прав)' }
  }
  if (status === 401 || status === 403) {
    return { kind: 'expired', code: 'YM_TOKEN_EXPIRED', message: 'яндекс: сессия истекла — войди заново в «Импорте»' }
  }
  return { kind: 'http', code: 'YM_HTTP_' + status, message: 'яндекс: ошибка потока HTTP ' + status }
}

/** Чистый обмен refresh_token на новую пару токенов (для тестов fetch подменяется). */
export async function ymRefreshExchange(refreshToken, fetchImpl = fetch) {
  if (!refreshToken) return null
  try {
    const r = await fetchImpl('https://oauth.yandex.ru/token', {
      method: 'POST',
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: YM_CLIENT_ID, client_secret: YM_CLIENT_SECRET }),
      signal: AbortSignal.timeout(10000),
    })
    const j = await r.json().catch(() => ({}))
    if (!r.ok || !j?.access_token) return null
    return { token: j.access_token, refreshToken: j.refresh_token || refreshToken, expiresIn: Number(j.expires_in) || 0 }
  } catch { return null }
}

let ymRefreshing = null
async function ymTryRefresh() {
  if (ymRefreshing) return ymRefreshing
  ymRefreshing = (async () => {
    const rec = ymTokenRecord()
    const next = await ymRefreshExchange(rec.refreshToken)
    if (!next) return ''
    ymSaveToken(next.token, rec.uid || '', { refreshToken: next.refreshToken, expiresIn: next.expiresIn })
    ymAuthOk()
    return next.token
  })().finally(() => { ymRefreshing = null })
  return ymRefreshing
}

export async function ymStreamUrl(trackId) {
  const tid = String(trackId || '').replace(/^ym:/, '')
  let token = ymToken()
  if (!token || !tid) throw new Error('нет токена Яндекса')
  const fetchDl = (t) => fetch(YM_API + '/tracks/' + encodeURIComponent(tid) + '/download-info', {
    headers: { Authorization: 'OAuth ' + t, 'User-Agent': 'MangoMusic/0.1' }, signal: AbortSignal.timeout(7000),
  })
  let dlRes = await fetchDl(token)
  // Автопродление: при настоящем 401 пробуем refresh_token один раз и повторяем запрос.
  if (dlRes.status === 401) {
    try { dlRes.body?.cancel() } catch { /* ignore */ }
    const fresh = await ymTryRefresh()
    if (fresh) { token = fresh; dlRes = await fetchDl(token) }
  }
  if (dlRes.ok) ymAuthCheck(dlRes)
  if (!dlRes.ok) {
    const body = await dlRes.text().catch(() => '')
    const failure = classifyYmDownloadFailure(dlRes.status, body)
    if (failure.kind === 'expired') ymAuthCheck({ status: 401, ok: false })
    else if (failure.kind === 'unavailable') ymAuthOk()
    throw Object.assign(new Error(failure.message), { code: failure.code, kind: failure.kind })
  }
  const info = await dlRes.json()
  const raw = info && info.result
  const items = Array.isArray(raw) ? raw : Array.isArray(raw && raw.entries) ? raw.entries : []
  if (!items.length) throw new Error('яндекс: download-info пустой по треку ' + trackId)
  const best = items.filter((i) => i.codec === 'mp3' && i.bitrateInKbps >= 192).sort((a, b) => b.bitrateInKbps - a.bitrateInKbps)[0]
    || items.filter((i) => i.codec === 'mp3').sort((a, b) => b.bitrateInKbps - a.bitrateInKbps)[0]
    || items[0]
  if (!best) throw new Error('яндекс: не найден поток для трека ' + trackId)
  const xml = await (await fetch(best.downloadInfoUrl, { signal: AbortSignal.timeout(7000) })).text()
  const get = (tag) => (xml.match(new RegExp('<' + tag + '>([^<]+)</' + tag + '>')) || [])[1]
  const ext = best.codec === 'mp3' ? 'mp3' : 'aac'
  return { url: 'https://' + get('host') + '/get-' + ext + '/' + get('s') + '/' + get('ts') + get('path'), ext }
}

export function ymDownload(meta, onLog = () => {}, onProgress = () => {}) {
  return withDownloadLock(() => ymDownloadInner(meta, onLog, onProgress))
}

async function ymDownloadInner(meta, onLog = () => {}, onProgress = () => {}) {
  const token = ymToken()
  if (!token) throw new Error('нет токена Яндекса')
  const tid = String(meta.id || '').replace(/^(?:cat:)?ym:/i, '').split(':')[0].trim()
  if (!/^\d+$/.test(tid)) throw new Error('яндекс: некорректный ID трека ' + String(meta.id || ''))
  onLog('яндекс: ' + meta.artist + ' — ' + meta.title)
  const fetchDl = (t) => fetch(YM_API + '/tracks/' + encodeURIComponent(tid) + '/download-info', {
    headers: { Authorization: 'OAuth ' + t, 'User-Agent': 'MangoMusic/0.1' },
    signal: AbortSignal.timeout(7000),
  })
  let dlRes = await fetchDl(token)
  if (dlRes.status === 401) {
    try { dlRes.body?.cancel() } catch { /* ignore */ }
    const fresh = await ymTryRefresh()
    if (fresh) dlRes = await fetchDl(fresh)
  }
  if (dlRes.ok) ymAuthCheck(dlRes)
  if (!dlRes.ok) {
    const bodyText = await dlRes.text().catch(() => '')
    const failure = classifyYmDownloadFailure(dlRes.status, bodyText)
    if (failure.kind === 'expired') ymAuthCheck({ status: 401, ok: false })
    else if (failure.kind === 'unavailable') ymAuthOk()
    throw Object.assign(new Error(failure.message), { code: failure.code, kind: failure.kind })
  }
  const info = await dlRes.json()
  const res = info && info.result
  const items = Array.isArray(res) ? res : Array.isArray(res && res.entries) ? res.entries : []
  if (!items.length) throw new Error('яндекс: download-info пустой по треку ' + meta.id)
  const best = items.filter((i) => i.codec === 'mp3').sort((a, b) => b.bitrate - a.bitrate)[0] || items[0]
  if (!best) throw new Error('яндекс: не найден поток для трека ' + meta.id)
  const xmlRes = await fetch(best.downloadInfoUrl, { signal: AbortSignal.timeout(7000) })
  if (!xmlRes.ok) throw new Error('яндекс: не удалось получить адрес потока (HTTP ' + xmlRes.status + ')')
  const xml = await xmlRes.text()
  const get = (tag) => (xml.match(new RegExp('<' + tag + '>([^<]+)</' + tag + '>')) || [])[1]
  if (!get('host') || !get('path')) throw new Error('яндекс: пустой ответ адреса потока')
  const ext = best.codec === 'mp3' ? 'mp3' : 'aac'
  const url = 'https://' + get('host') + '/get-' + ext + '/' + get('s') + '/' + get('ts') + get('path')
  const bytesRes = await fetch(url, { signal: AbortSignal.timeout(7000) })
  if (!bytesRes.ok) throw new Error('яндекс: ошибка загрузки файла HTTP ' + bytesRes.status)
  const bytes = Buffer.from(await bytesRes.arrayBuffer())
  // 100% ставим ПОСЛЕ проверки: иначе полоса стоит на 100%, пока качается
  // эталон и считается отпечаток (десятки секунд), а при отказе остаётся 100%.
  fs.mkdirSync(STAGING, { recursive: true })
  fs.mkdirSync(LIBRARY, { recursive: true })
  const cleanA = cleanArtist(meta.artist)
  const cleanT = String(meta.title || '').replace(/^\s*Topic\s*-\s*/i, '').trim()
  const base = safe(cleanA + ' - ' + cleanT) + transferSuffix({ ...meta, id: 'ym:' + tid, fromCatalog: false })
  const stag = base + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
  const raw = path.join(STAGING, stag + '.' + ext)
  fs.writeFileSync(raw, bytes)

  // Проверка «тот ли файл» ДО записи в библиотеку.
  //
  // Раньше Яндекс-путь не проверял НИЧЕГО: байты писались и сразу тегировались.
  // Именно так в библиотеку попали подмены, которые потом вылавливал аудит
  // (docs/audit-library-20261210.md). Заслонки те же, что у YouTube-пути, и по
  // той же причине: совпавшая длительность подделку не ловит, её ловит только
  // звук. Эталон — Яндекс, поэтому совпадение здесь ожидается высокое; ловится
  // не «чужой источник», а «download-info отдал не тот трек».
  {
    const gate = await checkDownloaded({
      file: raw,
      artist: cleanA,
      title: cleanT,
      token,
      ffmpeg: FF,
      workDir: path.join(STAGING, '.ref'),
      wantDur: meta.duration,
      probeDuration,
      verifyBySound,
    })
    if (!gate.ok) {
      // Не удаляем молча: подмена остаётся рядом для разбора.
      const bad = path.join(LIBRARY, base + '.' + ext + '.bad-' + badStamp())
      try {
        fs.copyFileSync(raw, bad)
      } catch { /* копия не удалась — ниже всё равно отказ */ }
      fs.rmSync(raw, { force: true })
      throw new Error(gate.reason + ' (копия: ' + path.basename(bad) + ')')
    }
    if (gate.sound && gate.sound.verdict === 'same') onLog('звук совпал: ' + gate.sound.score.toFixed(3))
    else if (gate.sound) onLog('звук не проверен: ' + gate.sound.reason)
  }
  onProgress(100)

  const final = path.join(LIBRARY, base + (ext === 'mp3' ? '.mp3' : '.m4a'))
  const tagArgs = ['-y', '-v', 'error', '-i', raw, '-c', 'copy',
    '-metadata', 'title=' + cleanT,
    '-metadata', 'artist=' + meta.artist,
    '-metadata', 'album=' + (meta.album || cleanT || 'Импорт'),
    '-metadata', 'album_artist=' + meta.artist]
  if (ext === 'mp3') tagArgs.push('-id3v2_version', '3')
  const tagged = path.join(STAGING, stag + '.tagged' + path.extname(final))
  tagArgs.push(tagged)
  await run(FF, tagArgs, { timeout: 120000 })
  fs.rmSync(raw, { force: true })
  const coverFile = await fetchCover(meta.cover, stag)
  await publishTagged(tagged, final, coverFile, (file, art) => embedCover(file, art, meta))
  onLog('готово: ' + base)
  return final
}


export function ymSaveToken(token, uid, extra = {}) {
  const prev = ymTokenRecord()
  const refreshToken = extra.refreshToken || prev.refreshToken || undefined
  const expiresAt = extra.expiresIn ? new Date(Date.now() + Number(extra.expiresIn) * 1000).toISOString() : prev.expiresAt
  const data = { token, uid, savedAt: new Date().toISOString(), ...(refreshToken ? { refreshToken } : {}), ...(expiresAt ? { expiresAt } : {}) }
  fs.writeFileSync(YM_TOKEN_FILE, JSON.stringify(data, null, 2))
}

const YM_CLIENT_ID = '23cabbbdc6cd418abb4b39c32c41195d'
const YM_CLIENT_SECRET = '53bc75238f0c4d08a118e51fe9203300'

export async function ymLoginStart() {
  const deviceId = 'mango-' + Math.random().toString(36).slice(2, 12)
  const body = new URLSearchParams({ client_id: YM_CLIENT_ID, device_id: deviceId, device_name: 'Mango Music' })
  const r = await fetch('https://oauth.yandex.ru/device/code', { method: 'POST', body })
  const j = await r.json()
  if (!j.device_code) throw new Error('device/code failed')
  return { deviceCode: j.device_code, userCode: j.user_code, url: j.verification_url || 'https://ya.ru/device', interval: (j.interval || 5) * 1000, expiresIn: j.expires_in }
}

export async function ymLoginPoll(deviceCode) {
  const r = await fetch('https://oauth.yandex.ru/token', {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'device_code',
      code: deviceCode,
      client_id: YM_CLIENT_ID,
      client_secret: YM_CLIENT_SECRET,
    }),
  })
  const j = await r.json()
  if (j.access_token) {
    let uid = ''
    try {
      const acc = await fetch(YM_API + '/account/status', { headers: { Authorization: 'OAuth ' + j.access_token } }).then((x) => x.json())
      uid = String(acc?.result?.account?.uid || '')
    } catch { /* ignore */ }
    ymSaveToken(j.access_token, uid, { refreshToken: j.refresh_token, expiresIn: j.expires_in })
    ymAuthOk()
    return { ok: true, uid }
  }
  if (j.error === 'authorization_pending') return { ok: false, pending: true }
  return { ok: false, error: j.error || 'unknown' }
}

export async function ymTasteLists() {
  if (!ymToken()) throw new Error('Войди в Яндекс Музыку')
  async function get(route) {
    const res = await fetch(YM_API + route, { headers: YM_HEADERS(), signal: AbortSignal.timeout(12000) })
    ymAuthCheck(res)
    if (!res.ok) throw new Error('Не удалось получить коллекцию')
    return (await res.json()).result
  }
  const uid = String((await get('/account/status'))?.account?.uid || '')
  if (!/^\d+$/.test(uid)) throw new Error('Аккаунт недоступен')
  const lists = await get(`/users/${uid}/playlists/list`)
  return [{kind:3,title:'Мне нравится'}, ...lists.filter(p => Number(p.kind) !== 3 && /^\d+$/.test(String(p.kind)))].map(p => ({
    title: p.title, liked: Number(p.kind) === 3, url: `https://music.yandex.ru/users/${uid}/playlists/${p.kind}`,
  }))
}

export async function ymPlaylistTracks(url, kind = 'playlist') {
  const apiPath = kind === 'song' ? songPath(url) : playlistPath(url)
  const token = ymToken()
  const publicLink = kind === 'playlist' && apiPath.startsWith('/playlist/')
  if (!token && !publicLink) throw new Error('нет токена Яндекса — нужен вход')
  const anonymousHeaders = { 'User-Agent': 'MangoMusic/0.1' }
  let headers = token ? { ...anonymousHeaders, Authorization: 'OAuth ' + token } : anonymousHeaders
  const signal = AbortSignal.timeout(20000)
  let r = await fetch(YM_API + apiPath, { headers, signal })
  if (token) ymAuthCheck(r)
  if (publicLink && token && [401, 403].includes(r.status)) {
    headers = anonymousHeaders
    r = await fetch(YM_API + apiPath, { headers, signal })
  }
  if (!r.ok) throw new Error(publicLink && [401, 403].includes(r.status)
    ? 'Плейлист недоступен без входа в Яндекс Музыку'
    : `Яндекс: ссылка недоступна (${r.status})`)
  if (kind === 'song') return parseSong((await r.json()).result, apiPath)
  return recoverPlaylist((await r.json()).result, apiPath, async ids => {
    const response = await fetch(YM_API + '/tracks', {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ 'track-ids': ids.join(',') }), signal: AbortSignal.timeout(8000),
    })
    if (!response.ok) return null
    return (await response.json()).result
  })
}

export async function hasYmRecording(track) {
  const base = safe(cleanArtist(track.artist) + ' - ' + track.title.replace(/^\s*Topic\s*-\s*/i, '').trim())
  if (fs.existsSync(path.join(LIBRARY, base + transferSuffix(track) + '.mp3'))) return true
  const q = cfg().navidrome.query
  try {
    const query = encodeURIComponent(track.artist + ' ' + track.title)
    const r = await fetch(`http://127.0.0.1:4533/rest/search3?${q}&query=${query}&songCount=25`, { signal: AbortSignal.timeout(5000) })
    const songs = (await r.json())['subsonic-response']?.searchResult3?.song || []
    return songs.some(s => sameRecording(track, s))
  } catch { return false }
}


export async function libraryHas(title, artist) {
  const q = cfg().navidrome.query
  const norm = (x) => String(x || '').toLowerCase().replace(/[^a-zа-я0-9]+/gi, ' ').trim()
  const toks = (x) => norm(x).split(' ').filter((w) => w.length > 1)
  try {
    const url = 'http://127.0.0.1:4533/rest/search3?' + q + '&query=' + encodeURIComponent(artist + ' ' + title) + '&songCount=10'
    const j = await (await fetch(url)).json()
    const songs = ((j['subsonic-response'] || {}).searchResult3 || {}).song || []
    const want = toks(title)
    if (!want.length) return false
    return songs.some((s) => {
      const st = norm(s.title)
      const hits = want.filter((w) => st.includes(w)).length
      return hits / want.length >= 0.8
    })
  } catch { return false }
}


export async function libraryTitles() {
  const q = cfg().navidrome.query
  const set = new Set()
  try {
    const j = await (await fetch('http://127.0.0.1:4533/rest/getRandomSongs?size=2000&' + q)).json()
    const songs = ((j['subsonic-response'] || {}).randomSongs || {}).song || []
    for (const s of songs) {
      if (!s.title) continue
      set.add(String(s.title).toLowerCase().replace(/[^a-zа-я0-9]+/gi, ' ').trim())
    }
  } catch { /* пусто */ }
  return set
}

export async function scanLibrary() {
  const c = cfg()
  // База могла быть создана старым шаблоном без строки library — тогда
  // Navidrome отвечает «no libraries available for scanning». Восстанавливаем
  // запись перед каждым сканом: это дешёвый SELECT и INSERT только при нуле.
  try {
    const repair = ensureNavidromeLibrary({
      dbPath: path.join(DATA_DIR, 'navidrome.db'),
      libraryPath: c.paths.library,
    })
    if (repair.changed) console.log('[library] в базе Navidrome не было библиотеки — запись создана')
  } catch (e) {
    console.warn('[library] проверка записи библиотеки: ' + String((e && e.message) || e).slice(0, 120))
  }
  // Важно: адрес берём из настроек (MANGO_NAVI_BASE), а не хардкодим 4533 —
  // иначе при своём Navidrome скан уходил чужому серверу.
  const r = await startAndWaitScan({
    base: c.navidrome.base,
    query: c.navidrome.query,
    timeoutMs: 30000,
  })
  if (!r.ok) console.warn('[scan] ' + r.reason)
  return r.ok
}

if (process.argv[1] && process.argv[1].endsWith('hub.mjs')) {
  const [cmd, ...args] = process.argv.slice(2)
  if (cmd === 'search') {
    const res = await itunesSearch(args.join(' '))
    res.forEach((t, i) => console.log((i + 1) + '. ' + t.artist + ' — ' + t.title))
  } else if (cmd === 'get') {
    const meta = await itunesSearch(args.join(' '))
    if (!meta.length) throw new Error('не найдено')
    const file = await downloadTrack(meta[0], (m) => console.log(m), (p) => process.stdout.write('\r' + p + '%'))
    await scanLibrary()
    console.log('\nв библиотеке: ' + file)
  } else {
    console.log('команды: search <запрос> | get <запрос>')
  }
}
