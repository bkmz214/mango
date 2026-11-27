#!/usr/bin/env node
// Проставляет каждому треку уникальный альбом (album = название трека),
// теги title/artist/album/album_artist и вшивает обложку из iTunes (fallback Deezer).
// Обложка ищется только во внешних источниках; существующая в файле не используется.
// Запись во временный файл рядом с оригиналом + атомарная подмена.
import fs from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { cfg } from './config.mjs'
import { itunesSearch, deezerSearch } from './hub.mjs'

const run = promisify(execFile)
const FF = cfg().paths.ffmpeg
const FFPROBE = cfg().paths.ffprobe
const LIB = cfg().paths.library
const DL_TIMEOUT_MS = 8000
const MAX_COVER_BYTES = 2 * 1024 * 1024
const REPORT = path.join(process.cwd(), '.tmp', 'cover-report.json')

const argv = process.argv.slice(2)
const FORCE = argv.includes('--force')
const li = argv.indexOf('--limit')
const LIMIT = li >= 0 ? Math.max(0, parseInt(argv[li + 1] || '0', 10) || 0) : 0

function walk(dir) {
  const out = []
  let entries
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const e of entries) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) out.push(...walk(p))
    else if (/\.(mp3|m4a)$/i.test(e.name) && !/\.part\d+\./i.test(e.name)) out.push(p)
  }
  return out
}

async function probe(file) {
  try {
    const { stdout } = await run(FFPROBE, ['-v', 'error', '-show_entries', 'format_tags=title,artist,album,album_artist',
      '-show_entries', 'stream=index,codec_type', '-of', 'json', file])
    const j = JSON.parse(stdout || '{}')
    const tags = (j.format && j.format.tags) || {}
    const streams = j.streams || []
    return { tags, hasPic: streams.some((s) => s.codec_type === 'video'), ok: true }
  } catch (e) { return { tags: {}, hasPic: false, ok: false, err: e.message } }
}

function parseName(file) {
  const base = path.basename(file).replace(/\.[^.]+$/, '')
  const m = base.match(/^(.+?)\s+-\s+(.+)$/)
  let artist = m ? m[1].trim() : ''
  let title = m ? m[2].trim() : base
  artist = artist.replace(/\s*-\s*Topic$/i, '').trim()
  title = title.replace(/^Topic\s*-\s*/i, '').trim()
  return { artist: artist || 'Unknown', title: title || base }
}

const norm = (x) => (x || '').toLowerCase().replace(/[^a-zа-яё0-9]+/gi, ' ').trim()
const toks = (x) => norm(x).split(' ').filter((w) => w.length > 1)

function pick(list, artist, title) {
  const wantT = toks(title)
  const wantA = toks(artist)
  let best = null
  let bestScore = 0
  for (const r of list || []) {
    if (!r || !r.cover) continue
    const rt = norm(r.title)
    const ra = norm(r.artist)
    let ts = 1
    if (wantT.length) ts = wantT.filter((w) => rt.includes(w)).length / wantT.length
    let as = 1
    if (wantA.length) as = wantA.filter((w) => ra.includes(w)).length / wantA.length
    const score = ts * 0.65 + as * 0.35
    if (ts >= 0.6 && score > bestScore) { best = r; bestScore = score }
  }
  return best
}

async function findCover(artist, title) {
  const queries = [artist + ' ' + title, title, artist + ' ' + title.split(/\s*[-–—]\s*/)[0]].filter(Boolean)
  const seen = new Set()
  for (const q of queries) {
    if (seen.has(q)) continue
    seen.add(q)
    try {
      const hit = pick(await itunesSearch(q, 8), artist, title)
      if (hit) return { url: hit.cover, src: 'itunes', match: hit.title }
    } catch { /* следующий источник */ }
  }
  for (const q of queries) {
    try {
      const hit = pick(await deezerSearch(q, 10), artist, title)
      if (hit) return { url: hit.cover, src: 'deezer', match: hit.title }
    } catch { /* пропуск */ }
  }
  return null
}

async function fetchImage(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(DL_TIMEOUT_MS), headers: { 'User-Agent': 'MangoMusic/0.1' } })
  if (!res.ok) throw new Error('http ' + res.status)
  const ct = (res.headers.get('content-type') || '').toLowerCase()
  if (ct && !ct.startsWith('image/')) throw new Error('content-type ' + ct)
  const len = Number(res.headers.get('content-length') || 0)
  if (len > MAX_COVER_BYTES) throw new Error('слишком большая обложка ' + len)
  const buf = Buffer.from(await res.arrayBuffer())
  if (!buf.length) throw new Error('пустой ответ')
  if (buf.length > MAX_COVER_BYTES) throw new Error('слишком большая обложка ' + buf.length)
  const magic = buf.subarray(0, 4)
  const jpg = magic[0] === 0xff && magic[1] === 0xd8
  const png = magic[0] === 0x89 && magic[1] === 0x50
  if (!jpg && !png) throw new Error('не изображение')
  return buf
}

// Атомарная подмена: пишем рядом, затем rename поверх оригинала.
function replaceAtomic(tmp, file) {
  try {
    fs.renameSync(tmp, file)
    return
  } catch (e) {
    const bak = file + '.bak-old'
    fs.rmSync(bak, { force: true })
    fs.renameSync(file, bak)
    try {
      fs.renameSync(tmp, file)
      fs.rmSync(bak, { force: true })
    } catch (e2) {
      try { fs.renameSync(bak, file) } catch { /* оставляем как есть */ }
      throw e2
    }
  }
}

const mp3 = (f) => /\.mp3$/i.test(f)

async function tagFile(file, meta, coverBuf) {
  const tmp = file.replace(/\.(mp3|m4a)$/i, '.part' + process.pid + '.$1')
  const coverPath = tmp + '.cover'
  const args = ['-y', '-v', 'error', '-i', file]
  if (coverBuf) { fs.writeFileSync(coverPath, coverBuf); args.push('-i', coverPath) }
  args.push('-map', '0:a')
  if (coverBuf) args.push('-map', '1:v')
  if (mp3(file)) {
    args.push('-c:a', 'copy')
    if (coverBuf) args.push('-c:v', 'mjpeg', '-disposition:v', 'attached_pic', '-metadata:s:v', 'title=Album cover', '-metadata:s:v', 'comment=Cover (front)')
    args.push('-id3v2_version', '3')
  } else {
    args.push('-c', 'copy')
    if (coverBuf) args.push('-c:v', 'copy', '-disposition:v', 'attached_pic')
  }
  args.push('-map_metadata', '0',
    '-metadata', 'title=' + meta.title,
    '-metadata', 'artist=' + meta.artist,
    '-metadata', 'album=' + meta.album,
    '-metadata', 'album_artist=' + meta.album_artist,
    '-metadata', 'track=1',
    tmp)
  try {
    await run(FF, args, { timeout: 180000, maxBuffer: 8 * 1024 * 1024 })
    const st = fs.statSync(tmp)
    if (!st.size) throw new Error('пустой выходной файл')
    replaceAtomic(tmp, file)
  } finally {
    fs.rmSync(tmp, { force: true })
    fs.rmSync(coverPath, { force: true })
  }
}

const usedAlbums = new Set()
function albumFor(artist, title) {
  let album = title
  let n = 1
  while (usedAlbums.has(norm(artist) + '|' + norm(album))) album = title + ' #' + (++n)
  usedAlbums.add(norm(artist) + '|' + norm(album))
  return album
}

const files = walk(LIB).sort()
const target = LIMIT > 0 ? files.slice(0, LIMIT) : files
const report = { total: files.length, target: target.length, force: FORCE, taggedWithCover: 0, taggedNoCover: 0, skippedHasCover: 0, failed: 0, noSource: [], failedFiles: [], albums: [] }

for (const file of target) {
  const base = path.basename(file)
  try {
    if (!FORCE && (await probe(file)).hasPic) { report.skippedHasCover++; console.log('есть обложка, пропуск: ' + base); continue }
    const parsed = parseName(file)
    const album = albumFor(parsed.artist, parsed.title)
    const meta = { title: parsed.title, artist: parsed.artist, album, album_artist: parsed.artist }
    let coverBuf = null
    const found = await findCover(parsed.artist, parsed.title)
    if (found) {
      try { coverBuf = await fetchImage(found.url) } catch (e) {
        report.failedFiles.push({ file: base, stage: 'download', error: String(e && e.message || e).slice(0, 120) })
      }
    } else {
      report.noSource.push(base)
    }
    await tagFile(file, meta, coverBuf)
    const check = await probe(file)
    const okTags = check.tags.title === meta.title && check.tags.artist === meta.artist &&
      check.tags.album === meta.album && check.tags.album_artist === meta.album_artist
    const okPic = coverBuf ? check.hasPic : true
    if (!okTags || !okPic) {
      report.failedFiles.push({ file: base, stage: 'verify', tags: okTags, pic: okPic })
      report.failed++
      console.log('проверка не прошла: ' + base + ' tags=' + okTags + ' pic=' + okPic)
      continue
    }
    if (coverBuf) report.taggedWithCover++; else report.taggedNoCover++
    report.albums.push({ file: base, artist: meta.artist, title: meta.title, album: meta.album, cover: found ? found.src : null })
    console.log((coverBuf ? 'обложка(' + found.src + '): ' : 'без обложки: ') + base + ' -> album="' + album + '"')
  } catch (e) {
    report.failed++
    report.failedFiles.push({ file: base, stage: 'tag', error: String(e && e.message || e).slice(0, 160) })
    console.log('ошибка, файл не тронут: ' + base + ' — ' + String(e && e.message || e).slice(0, 100))
  }
}

fs.mkdirSync(path.dirname(REPORT), { recursive: true })
fs.writeFileSync(REPORT, JSON.stringify(report, null, 1))
console.log('итог: всего ' + report.total + ', в прогоне ' + report.target + ', с обложкой ' + report.taggedWithCover +
  ', без обложки(теги проставлены) ' + report.taggedNoCover + ', пропущено (уже были) ' + report.skippedHasCover +
  ', ошибок ' + report.failed + ', уникальных альбомов ' + new Set(report.albums.map((a) => a.album)).size)
