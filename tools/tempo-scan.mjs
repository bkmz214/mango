#!/usr/bin/env node
/**
 * Темп каталога: считает BPM превью и кладёт в кэш `data/tempo.json`.
 *
 * Зачем отдельный проход, а не на лету в волне: один трек — это скачивание
 * превью плюс декодирование ffmpeg, около 0.7 с. На 4731 треках это почти
 * час, и делать это внутри запроса нельзя.
 *
 * Кэш инкрементальный и переживает перезапуск: считаем только то, чего в нём
 * нет. Ключ — `trackKey(artist, title)`, значение — `{bpm, confidence, at}`.
 * Ошибки тоже
 * кэшируются (`bpm: 0`), иначе битое превью будет пробоваться заново вечно.
 *
 *   node tools/tempo-scan.mjs [--limit 200] [--concurrency 4] [--force]
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs'
import path from 'node:path'
import { cfg, DATA_DIR } from './config.mjs'
import { estimateBpm, foldTempo } from './tempo.mjs'
import { openCatalog } from './catalog.mjs'
import { trackKey } from './rank.mjs'

const run = promisify(execFile)
const SR = 22050
const SECONDS = 30

const arg = (name, def) => {
  const i = process.argv.indexOf('--' + name)
  if (i < 0) return def
  const v = process.argv[i + 1]
  return v && !v.startsWith('--') ? v : true
}

const LIMIT = Number(arg('limit', 200)) || 200
const CONCURRENCY = Math.max(1, Math.min(8, Number(arg('concurrency', 4)) || 4))
const FORCE = Boolean(arg('force', false))

const root = cfg().root
// Кэш живёт в данных профиля, а не в корне проекта: иначе изолированный
// профиль (MANGO_DATA_DIR) читал бы чужой темп — так уже случалось при замерах.
const CACHE = path.join(DATA_DIR, 'tempo.json')

export function readTempoCache(file = CACHE) {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'))
    return j && typeof j === 'object' && j.tracks ? j : { v: 1, tracks: {} }
  } catch { return { v: 1, tracks: {} } }
}

export function saveTempoCache(cache, file = CACHE) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const tmp = file + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(cache))
    fs.renameSync(tmp, file)
  } catch (e) { console.error('tempo cache:', String((e && e.message) || e)) }
}

/** BPM одного трека по URL превью. Возвращает {bpm, confidence}; 0 при сбое. */
export async function bpmOfUrl(url, { ffmpeg = cfg().paths.ffmpeg, tmpDir = path.join(root, '_tmp'), sr = SR, seconds = SECONDS } = {}) {
  fs.mkdirSync(tmpDir, { recursive: true })
  const tmp = path.join(tmpDir, 'tempo-' + Math.random().toString(36).slice(2) + '.m4a')
  try {
    const res = await fetch(url)
    if (!res.ok) throw new Error('HTTP ' + res.status)
    fs.writeFileSync(tmp, Buffer.from(await res.arrayBuffer()))
    const { stdout } = await run(ffmpeg, [
      '-v', 'error', '-i', tmp, '-t', String(seconds), '-ac', '1', '-ar', String(sr), '-f', 'f32le', '-',
    ], { maxBuffer: 1024 * 1024 * 64, encoding: 'buffer' })
    const n = Math.floor(stdout.length / 4)
    if (n < sr) return { bpm: 0, confidence: 0 }
    const x = new Float32Array(n)
    for (let i = 0; i < n; i += 1) x[i] = stdout.readFloatLE(i * 4)
    return estimateBpm(x, sr)
  } finally {
    try { fs.unlinkSync(tmp) } catch { /* уже нет */ }
  }
}

async function main() {
  const db = openCatalog(path.join(root, 'data', 'catalog.db'))
  const cache = readTempoCache()
  const rows = db.prepare("SELECT id, artist, title, preview_url FROM tracks WHERE preview_url <> '' ORDER BY id").all()
  // Ключ — trackKey(artist, title): он стабилен между установками, а tracks.id нет.
  const todo = FORCE ? rows : rows.filter((r) => !cache.tracks[trackKey(r.artist, r.title)])
  const batch = todo.slice(0, LIMIT)
  console.log(`в каталоге ${rows.length}, в кэше ${Object.keys(cache.tracks).length}, считать ${batch.length}`)

  const t0 = Date.now()
  let done = 0
  let ok = 0
  let idx = 0

  async function worker() {
    while (idx < batch.length) {
      const r = batch[idx]
      idx += 1
      let res = { bpm: 0, confidence: 0 }
      try { res = await bpmOfUrl(r.preview_url) } catch (e) { res.error = String((e && e.message) || e).slice(0, 80) }
      // ambiguity хранится вместе с темпом: по ней видно, стоит ли верить
      // октаве конкретного трека (см. tools/tempo.mjs).
      cache.tracks[trackKey(r.artist, r.title)] = { bpm: res.bpm, confidence: res.confidence, ambiguity: res.ambiguity, at: Date.now() }
      done += 1
      if (res.bpm > 0) ok += 1
      if (done % 25 === 0) {
        saveTempoCache(cache)
        const el = (Date.now() - t0) / 1000
        console.log(`  ${done}/${batch.length}, ${(el / done).toFixed(2)} с/трек, осталось ~${Math.round((batch.length - done) * el / done)} с`)
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, worker))
  saveTempoCache(cache)
  console.log(`готово: ${ok} из ${batch.length} с темпом, ${((Date.now() - t0) / 1000).toFixed(0)} с`)
  console.log(`кэш: ${CACHE} (${Object.keys(cache.tracks).length} записей)`)
  db.close?.()
}

if (process.argv[1] && process.argv[1].endsWith('tempo-scan.mjs')) main()
