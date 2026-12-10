// tools/track-verify.mjs — проверка «тот ли трек скачался» на этапе импорта.
//
// Зачем. До этого импорт сверял только длительность. Подделка с верным
// названием, артистом и длиной проходила насквозь: замер 2026-12-10 показал
// файлы, где длина совпала секунда в секунду (183/183, 113/113), а звук был
// чужой. Отличить такое по метаданным нельзя — только по звуку.
//
// Откуда эталон. Из Яндекса: полный трек, а не 30-секундное превью. Превью
// Deezer/iTunes проверялись и не годятся — два эталона ОДНОГО трека не
// совпадают друг с другом, потому что в перкуссивной музыке хромаграмма не
// видит структуру. Подробности и числа: docs/AUDIO-FINGERPRINT-MEASUREMENT.md.
//
// Как считаем. Огибающая энергии (`track-match.mjs`), порог 0.75. Замер:
// верные 0.948–0.998, подмены 0.328–0.502. Зазор 0.446.
//
// Что делаем с результатом. Ничего не удаляем молча. Вердикт возвращается
// наверх, а файл переименовывается вызывающим кодом: подмена должна быть
// видна, а не исчезнуть.

import fs from 'node:fs'
import path from 'node:path'
import { compareFiles, MATCH_MIN } from './track-match.mjs'

const YM_API = 'https://api.music.yandex.net'

/**
 * Токен Яндекса: сначала из конфига приложения, потом из старого места.
 *
 * @param {{ymToken?: string}} [cfg]  разрешённые настройки (tools/config.mjs)
 * @param {string} [root]             корень проекта для старого пути
 * @returns {string}
 */
export function readYmToken(cfg, root = process.cwd()) {
  const fromCfg = cfg && cfg.paths && cfg.paths.ymToken
  if (fromCfg) {
    try {
      const t = JSON.parse(fs.readFileSync(fromCfg, 'utf8')).token
      if (t) return String(t)
    } catch { /* путь есть, файла нет — пробуем старое место */ }
  }
  for (const p of [path.join(root, 'tools', '.ym-token.json'), path.join(root, 'data', 'ym-token.json')]) {
    try {
      const t = JSON.parse(fs.readFileSync(p, 'utf8')).token
      if (t) return String(t)
    } catch { /* следующее место */ }
  }
  return ''
}

/**
 * Ищет трек в Яндексе по артисту и названию.
 *
 * @param {string} token
 * @param {string} artist
 * @param {string} title
 * @returns {Promise<{id: string, albumId: string, duration: number} | null>}
 */
export async function ymFind(token, artist, title) {
  if (!token) return null
  const q = [artist, title].filter(Boolean).join(' ').trim()
  if (!q) return null
  const r = await fetch(`${YM_API}/search?text=${encodeURIComponent(q)}&type=all&page=0`, {
    headers: { Authorization: 'OAuth ' + token },
    signal: AbortSignal.timeout(15000),
  })
  if (!r.ok) return null
  const t = ((await r.json())?.result?.tracks?.results || [])[0]
  if (!t) return null
  return {
    id: String(t.id),
    albumId: String(t.albums?.[0]?.id || ''),
    duration: Math.round((t.durationMs || 0) / 1000),
  }
}

/**
 * Скачивает эталон из Яндекса.
 *
 * Формат ссылки — `host/get-mp3/s/ts+path`. Именно `<path>`: тега `<p>` в XML
 * нет, и подстановка пустого значения давала битый URL с ответом 410, что
 * выглядело как троттлинг. Тот же формат в `ym-import.mjs`, где всегда работало.
 *
 * @returns {Promise<string>} путь к скачанному файлу
 */
export async function ymFetchReference(token, track, outFile, { attempts = 3 } = {}) {
  let lastErr = null
  for (let a = 0; a < attempts; a += 1) {
    try {
      const di = await fetch(`${YM_API}/tracks/${track.id}:${track.albumId}/download-info`, {
        headers: { Authorization: 'OAuth ' + token },
        signal: AbortSignal.timeout(15000),
      })
      if (!di.ok) throw new Error('download-info ' + di.status)
      const items = (await di.json()).result || []
      const chosen = items.filter((i) => i.codec === 'mp3').sort((x, y) => y.bitrateInKbps - x.bitrateInKbps)[0] || items[0]
      if (!chosen) throw new Error('нет вариантов загрузки')
      const xml = await (await fetch(chosen.downloadInfoUrl, { signal: AbortSignal.timeout(15000) })).text()
      const get = (tag) => (xml.match(new RegExp('<' + tag + '>([^<]+)</' + tag + '>')) || [])[1]
      const ext = chosen.codec === 'mp3' ? 'mp3' : 'aac'
      const host = get('host')
      const s = get('s')
      const ts = get('ts')
      const p = get('path')
      if (!host || !s || !ts || !p) throw new Error('download-info без host/s/ts/path')
      const res = await fetch(`https://${host}/get-${ext}/${s}/${ts}${p}`, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(60000),
      })
      if (!res.ok) throw new Error('файл ' + res.status)
      fs.writeFileSync(outFile, Buffer.from(await res.arrayBuffer()))
      return outFile
    } catch (e) {
      lastErr = e
      // Настоящий троттлинг бывает: пауза и повтор лечат. Но 410 бывает и от
      // битого URL — поэтому ошибка называется своим кодом, а не «блокировка».
      if (a < attempts - 1) await new Promise((r) => setTimeout(r, 3000 * (a + 1)))
    }
  }
  throw lastErr || new Error('эталон не скачался')
}

/**
 * Проверяет скачанный файл по звуку.
 *
 * @param {object} opts
 * @param {string} opts.file        проверяемый файл
 * @param {string} opts.artist
 * @param {string} opts.title
 * @param {string} opts.token       токен Яндекса (пустой — проверка невозможна)
 * @param {string} opts.ffmpeg
 * @param {string} opts.workDir     куда положить эталон
 * @returns {Promise<{ verdict: 'same'|'different'|'unchecked', score: number, reason: string }>}
 */
export async function verifyBySound({ file, artist, title, token, ffmpeg, workDir }) {
  if (!token) return { verdict: 'unchecked', score: 0, reason: 'нет токена Яндекса' }
  if (!ffmpeg) return { verdict: 'unchecked', score: 0, reason: 'нет ffmpeg' }
  let ref = ''
  try {
    const track = await ymFind(token, artist, title)
    if (!track) return { verdict: 'unchecked', score: 0, reason: 'в Яндексе не нашлось' }
    fs.mkdirSync(workDir, { recursive: true })
    ref = path.join(workDir, 'ref-' + track.id + '.mp3')
    if (!fs.existsSync(ref)) await ymFetchReference(token, track, ref)
    const { score, same } = compareFiles(file, ref, ffmpeg)
    return {
      verdict: same ? 'same' : 'different',
      score,
      reason: same ? '' : `звук не совпал: ${score.toFixed(3)} при пороге ${MATCH_MIN}`,
    }
  } catch (e) {
    return { verdict: 'unchecked', score: 0, reason: String((e && e.message) || e).slice(0, 120) }
  } finally {
    // Эталон оставляем в workDir: повторная проверка того же трека не должна
    // тянуть его заново. Чистка — по размеру каталога, а не сразу.
  }
}
