#!/usr/bin/env node
// Mango Music — импорт плейлистов Яндекс.Музыки через device-flow OAuth
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { cfg } from './config.mjs'
import { verifyBySound } from './track-verify.mjs'
import { checkDownloaded } from './import-gate.mjs'

const CLIENT_ID = '23cabbbdc6cd418abb4b39c32c41195d'
const CLIENT_SECRET = '53bc75238f0c4d08a118e51fe9203300'
const OAUTH = 'https://oauth.yandex.ru'
const API = 'https://api.music.yandex.net'
const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\//, ''))
const TOKEN_FILE = path.join(HERE, '.ym-token.json')
const STAGING = cfg().paths.staging
// Библиотека здесь не пишется: импорт кладёт проверенные файлы в staging, а в
// библиотеку их переносит человек (см. последнюю строку importPlaylist). Гейт
// поэтому стоит ДО staging — иначе непроверенный файл просто ждал бы переноса.

const UA = 'MangoMusic/0.1 (Windows)'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function loadToken() {
  try {
    return JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8'))
  } catch {
    return null
  }
}

function saveToken(t) {
  fs.writeFileSync(TOKEN_FILE, JSON.stringify(t, null, 2))
}

async function api(endpoint, token) {
  const r = await fetch(API + endpoint, {
    headers: { Authorization: 'OAuth ' + token, 'User-Agent': UA, 'Accept-Language': 'ru' },
  })
  if (!r.ok) throw new Error('API ' + endpoint + ' -> ' + r.status + ' ' + (await r.text()).slice(0, 200))
  return r.json()
}

async function login() {
  const deviceId = 'mango-' + Math.random().toString(36).slice(2, 12)
  const body = new URLSearchParams({ client_id: CLIENT_ID, device_id: deviceId, device_name: 'Mango Music' })
  const r = await fetch(OAUTH + '/device/code', { method: 'POST', body })
  const code = await r.json()
  if (!code.device_code) throw new Error('device/code failed: ' + JSON.stringify(code))
  console.log('ОТКРОЙ: ' + (code.verification_url || 'https://ya.ru/device'))
  console.log('КОД:    ' + code.user_code)
  console.log('Ждём подтверждения…')
  const interval = (code.interval || 5) * 1000
  const deadline = Date.now() + (code.expires_in || 300) * 1000
  while (Date.now() < deadline) {
    await sleep(interval)
    const tr = await fetch(OAUTH + '/token', {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'device_code',
        code: code.device_code,
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
      }),
    })
    const tok = await tr.json()
    if (tok.access_token) {
      const acc = await api('/account/status', tok.access_token)
      const uid = acc?.result?.account?.uid
      saveToken({ token: tok.access_token, uid, savedAt: new Date().toISOString() })
      console.log('OK: токен получен, uid=' + uid)
      return
    }
    if (tok.error && tok.error !== 'authorization_pending') {
      throw new Error('token: ' + tok.error + ' ' + (tok.error_description || ''))
    }
    process.stdout.write('.')
  }
  throw new Error('код истёк, запусти login заново')
}

async function playlists(token, uid) {
  const data = await api(`/users/${uid}/playlists/list`, token)
  const list = (data.result || []).map((p) => ({
    kind: p.kind,
    title: p.title,
    tracks: p.track_count ?? (p.tracks ? p.tracks.length : 0),
    owner: p.owner?.login || '',
  }))
  list.forEach((p, i) => console.log(`${i + 1}. [${p.kind}] ${p.title} — ${p.tracks} треков`))
  return list
}

async function playlistTracks(token, uid, kind) {
  const data = await api(`/users/${uid}/playlists/${kind}`, token)
  return (data.result?.tracks || []).filter(Boolean)
}

async function downloadUrl(token, trackId, albumId) {
  const info = await api(`/tracks/${trackId}:${albumId}/download-info`, token)
  const items = info.result || []
  const mp3 = items.filter((i) => i.codec === 'mp3').sort((a, b) => b.bitrate - a.bitrate)[0]
  const chosen = mp3 || items[0]
  if (!chosen) throw new Error('нет download-info')
  const xmlRes = await fetch(chosen.downloadInfoUrl)
  const xml = await xmlRes.text()
  const get = (tag) => (xml.match(new RegExp('<' + tag + '>([^<]+)</' + tag + '>')) || [])[1]
  const host = get('host')
  const p = get('path')
  const ts = get('ts')
  const s = get('s')
  if (!host || !p || !ts || !s) throw new Error('не разобрал download-info xml')
  const ext = chosen.codec === 'mp3' ? 'mp3' : 'aac'
  return { url: `https://${host}/get-${ext === 'mp3' ? 'mp3' : 'aac'}/${s}/${ts}${p}`, codec: chosen.codec, bitrate: chosen.bitrate }
}

async function trackMeta(token, trackId) {
  const data = await api(`/tracks/${trackId}`, token)
  return (data.result || [])[0]
}

function safeName(s) {
  return String(s || '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
}

/** Длительность файла. 0 — если ffprobe нет или файл битый. */
function probeDuration(file) {
  const fp = cfg().paths.ffprobe
  if (!fp) return 0
  try {
    const out = execFileSync(fp, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' })
    return Number(String(out).trim()) || 0
  } catch {
    return 0
  }
}

/**
 * Проверка «тот ли трек скачался» ДО того, как файл попадёт в библиотеку.
 *
 * Раньше этот путь не проверял ничего: байты из download-info писались в
 * staging и уезжали в библиотеку как есть. Совпавшая длительность подделку не
 * ловит — её ловит только звук (docs/AUDIO-FINGERPRINT-MEASUREMENT.md), поэтому
 * сверяются обе заслонки. Сама логика — в tools/import-gate.mjs, одна на все
 * три пути записи. Возвращает false, если файл надо выбросить.
 */
async function checkTrack({ file, artist, title, token, wantDur }) {
  const gate = await checkDownloaded({
    file,
    artist,
    title,
    token,
    ffmpeg: cfg().paths.ffmpeg,
    workDir: path.join(STAGING, '.ref'),
    wantDur,
    probeDuration,
    verifyBySound,
  })
  if (!gate.ok) {
    console.log('  ОТКЛОНЕНО: ' + gate.reason)
    return false
  }
  if (gate.sound && gate.sound.verdict === 'same') console.log('  звук совпал: ' + gate.sound.score.toFixed(3))
  else if (gate.sound) console.log('  звук не проверен: ' + gate.sound.reason)
  return true
}

async function importPlaylist(token, uid, kind, limit) {
  const tracks = await playlistTracks(token, uid, kind)
  fs.mkdirSync(STAGING, { recursive: true })
  console.log('треков в плейлисте: ' + tracks.length)
  let ok = 0
  const slice = limit ? tracks.slice(0, limit) : tracks
  for (const [i, t] of slice.entries()) {
    const trackId = t.id || t.track?.id
    const albumId = t.albumId || t.track?.albumId
    if (!trackId || !albumId) continue
    try {
      const meta = await trackMeta(token, trackId)
      const artist = safeName((meta.artists || []).map((a) => a.name).join(', ') || 'Unknown')
      const title = safeName(meta.title || 'track')
      const album = safeName(meta.albums?.[0]?.title || '')
      const dl = await downloadUrl(token, trackId, albumId)
      const res = await fetch(dl.url)
      if (!res.ok) throw new Error('download ' + res.status)
      const buf = Buffer.from(await res.arrayBuffer())
      const base = `${artist} - ${title}`
      const raw = path.join(STAGING, base + '.' + (dl.codec === 'mp3' ? 'mp3' : 'aac'))
      fs.writeFileSync(raw, buf)
      const wantDur = Math.round((meta.durationMs || 0) / 1000)
      if (!await checkTrack({ file: raw, artist, title, token, wantDur })) {
        fs.rmSync(raw, { force: true })
        throw new Error('проверка не пройдена')
      }
      console.log(`[${i + 1}/${slice.length}] ${base} (${Math.round(buf.length / 1024)} КБ)`)
      ok++
    } catch (e) {
      console.log(`[${i + 1}/${slice.length}] ПРОПУСК: ${e.message}`)
    }
  }
  console.log(`скачано: ${ok}`)
  console.log('дальше: navidrome подхватит staging после переноса в library')
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2)
  if (cmd === 'login') return login()
  const saved = loadToken()
  if (!saved?.token) throw new Error('нет токена: сначала node tools/ym-import.mjs login')
  if (cmd === 'playlists') return playlists(saved.token, saved.uid)
  if (cmd === 'import') {
    const kind = args[0]
    const limit = args[1] ? Number(args[1]) : 0
    if (!kind) throw new Error('укажи kind плейлиста')
    return importPlaylist(saved.token, saved.uid, kind, limit)
  }
  console.log('команды: login | playlists | import <kind> [limit]')
}

// Запуск только при прямом вызове файла, а не при импорте из теста:
// иначе `node --test` на импорте этого модуля начинал бы качать плейлист.
const invokedDirectly = process.argv[1] && /ym-import\.mjs$/.test(process.argv[1].replace(/\\/g, '/'))
if (invokedDirectly) {
  main().catch((e) => {
    console.error('ОШИБКА: ' + e.message)
    process.exit(1)
  })
}

export { checkTrack, probeDuration, downloadUrl, safeName, importPlaylist }
