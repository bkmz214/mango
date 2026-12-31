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
import { normArtist, translitRu } from './grow-sources.mjs'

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
/**
 * Совпадают ли названия по словам.
 *
 * Нужна, чтобы отличить два разных исхода:
 *   «эталон нашёлся, но звук другой»  — подмена, приговор;
 *   «в источнике нет такого трека»    — проверять нечем, приговора нет.
 * Без этого чужой трек из выдачи давал «не прошло проверку» и верная
 * загрузка выбрасывалась.
 *
 * @param {string} a
 * @param {string} b
 * @returns {number} доля общих значимых слов, 0..1
 */
export function titleOverlap(a, b) {
  const words = (t) => String(t || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-zа-яё0-9]+/gi, ' ')
    .split(' ')
    .filter((w) => w.length > 2)
  const A = words(a)
  const B = new Set(words(b))
  if (!A.length || !B.size) return 0
  let hits = 0
  for (const w of A) if (B.has(w)) hits += 1
  return hits / A.length
}

/** Ниже этого названия считаются разными треками, и звук сверять не с чем. */
export const TITLE_MATCH_MIN = 0.5

/**
 * Подходит ли эталон из Яндекса под исполнителя скачиваемого трека.
 *
 * Раньше ymFindAll не сохранял артистов, и verifyBySound сравнивал файл со
 * всеми «Лиза» из выдачи — включая Андрея Губина. Официальный Face — Лиза
 * (которого в Яндексе нет) получал «звук не совпал 0.623» и выбрасывался.
 * Сравниваем в обе стороны: «Face Music» (канал YouTube) и «Face» — один
 * артист; «Face» и «Андрей Губин» — разные.
 */
export function referenceArtistMatches(requested, artists) {
  const clean = (s) => normArtist(s).replace(/\b(?:music|official|tv|vevo|topic)\b/g, '').replace(/\s+/g, ' ').trim()
  const req = clean(requested)
  if (!req) return false
  // «A, B» и «A & B» — составной кредит; сверяем и целиком, и по участникам.
  const reqParts = String(requested || '')
    .split(/\s*(?:,|&|\bfeat\.?\b|\bft\.?\b|\band\b)\s*/i)
    .map(clean)
    .filter(Boolean)
  const list = Array.isArray(artists) ? artists : [artists]
  return list.some((name) => {
    const ref = clean(name)
    if (!ref) return false
    if (req === ref || translitRu(req) === translitRu(ref)) return true
    return reqParts.some((part) => part === ref || translitRu(part) === translitRu(ref))
  })
}

/**
 * Какая версия трека названа в строке: slowed, sped up, nightcore, оригинал.
 *
 * Зачем. Звук может совпасть, а название врать: файл назван «Super Slowed»,
 * внутри обычный slowed; назван slowed, внутри оригинал. Для человека это
 * важно — он искал замедленную версию, а получил другую.
 *
 * Замер 2026-12-10: DJ TÖRKE назван slowed, внутри оригинал (0.920 с
 * оригиналом, 0.033 со slowed); DXNOHU назван super slowed, внутри slowed.
 */
export function versionKind(text) {
  const t = String(text || '').toLowerCase()
  // Порядок важен: «super slowed» содержит «slowed», проверяем специфичное первым.
  if (/super[\s-]*slow/.test(t) || /ultra[\s-]*slow/.test(t)) return 'super-slowed'
  if (/slow/.test(t)) return 'slowed'
  if (/sped[\s-]*up|speed[\s-]*up|nightcore/.test(t)) return 'sped'
  if (/bass[\s-]*boost/.test(t)) return 'bass-boost'
  return 'original'
}

/**
 * Варианты поискового запроса, от точного к широкому.
 *
 * Полное имя файла сужает выдачу: на «DXNOHU - destiny (Super Slowed)» Яндекс
 * отдаёт ОДИН результат, на «DXNOHU destiny» — четыре, включая нужную версию.
 * Та же болезнь, что суффикс « audio» в чате №27: лишние символы ломают выдачу.
 *
 * @param {string} text
 * @returns {string[]}
 */
export function queryVariants(text) {
  const base = String(text || '').trim()
  const out = []
  const push = (q) => {
    const t = q.replace(/\s+/g, ' ').trim()
    if (t.length > 1 && !out.includes(t)) out.push(t)
  }
  push(base)
  // Без скобок и их содержимого: «(Super Slowed)», «(Official)».
  push(base.replace(/\([^)]*\)/g, ' '))
  // Дефисы и подчёркивания — в пробелы: «zany - slowed» -> «zany slowed».
  push(base.replace(/[-_–—]+/g, ' '))
  push(base.replace(/\([^)]*\)/g, ' ').replace(/[-_–—]+/g, ' '))
  // Первые три слова: длинный хвост только мешает.
  const words = base.replace(/\([^)]*\)/g, ' ').replace(/[-_–—]+/g, ' ').split(/\s+/).filter(Boolean)
  if (words.length > 3) push(words.slice(0, 3).join(' '))
  return out
}

export async function ymFindAll(token, artist, title, limit = 5) {
  if (!token) return []
  const base = [artist, title].filter(Boolean).join(' ').trim()
  if (!base) return []

  const seen = new Map()
  for (const q of queryVariants(base)) {
    if (seen.size >= limit) break
    try {
      const r = await fetch(`${YM_API}/search?text=${encodeURIComponent(q)}&type=all&page=0`, {
        headers: { Authorization: 'OAuth ' + token },
        signal: AbortSignal.timeout(15000),
      })
      if (!r.ok) continue
      for (const t of ((await r.json())?.result?.tracks?.results || [])) {
        if (!seen.has(t.id)) {
          seen.set(t.id, {
            id: String(t.id),
            albumId: String(t.albums?.[0]?.id || ''),
            duration: Math.round((t.durationMs || 0) / 1000),
            title: String(t.title || ''),
            artists: (t.artists || []).map((a) => String(a?.name || '')).filter(Boolean),
          })
        }
        if (seen.size >= limit) break
      }
    } catch { /* пробуем следующий вариант */ }
  }
  return [...seen.values()].slice(0, limit)
}

/**
 * Первый кандидат. Оставлен для совместимости; для проверки звука нужен
 * ymFindAll — первый в выдаче нередко оказывается другой версией.
 *
 * @returns {Promise<{id: string, albumId: string, duration: number} | null>}
 */
export async function ymFind(token, artist, title) {
  return (await ymFindAll(token, artist, title, 1))[0] || null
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

  let tracks = []
  try {
    // Берём шире, чем 5: поиск по «Face Лиза» верхними строками отдаёт чужих
    // «Лиза», и нужный исполнитель может оказаться ниже.
    tracks = await ymFindAll(token, artist, title, 12)
  } catch (e) {
    return { verdict: 'unchecked', score: 0, reason: 'поиск: ' + String((e && e.message) || e).slice(0, 100) }
  }
  if (!tracks.length) return { verdict: 'unchecked', score: 0, reason: 'в Яндексе не нашлось' }

  // Сверять slowed-файл с оригиналом бессмысленно: темп разный, и верная
  // загрузка получит «не совпало». Поэтому эталон должен быть той же версии.
  // Нет такой версии в источнике — проверять нечем, и это unchecked, а не
  // приговор (случай NIGHTFXRCE: назван slowed, в Яндексе только оригиналы).
  const wantKind = versionKind(title)
  const sameKind = tracks.filter((t) => versionKind(t.title) === wantKind)
  if (!sameKind.length) {
    return {
      verdict: 'unchecked',
      score: 0,
      reason: `в источнике нет версии «${wantKind}»`,
      refs: 0,
      refTitle: '',
    }
  }

  // Сравнивать можно только с эталоном того же артиста и того же названия.
  // Иначе «в источнике нет такого трека» превращалось в приговор «звук не
  // совпал» из-за чужих одноимённых песен.
  const comparable = sameKind.filter((t) =>
    referenceArtistMatches(artist, t.artists) &&
    (titleOverlap(title, t.title) >= TITLE_MATCH_MIN || titleOverlap(t.title, title) >= TITLE_MATCH_MIN)
  )
  if (!comparable.length) {
    return {
      verdict: 'unchecked',
      score: 0,
      reason: 'в источнике нет трека этого исполнителя',
      refs: 0,
      refTitle: '',
    }
  }

  fs.mkdirSync(workDir, { recursive: true })
  let best = { score: -1, same: false, title: '' }
  let lastErr = null
  let checked = 0

  for (const track of comparable) {
    const ref = path.join(workDir, 'ref-' + track.id + '.mp3')
    try {
      if (!fs.existsSync(ref)) await ymFetchReference(token, track, ref)
      const { score, same } = compareFiles(file, ref, ffmpeg)
      checked += 1
      if (score > best.score) best = { score, same, title: track.title }
      // Уверенное совпадение: дальше качать незачем.
      if (best.score >= 0.9) break
    } catch (e) {
      lastErr = e
    }
  }

  if (!checked) {
    return { verdict: 'unchecked', score: 0, reason: 'эталон: ' + String((lastErr && lastErr.message) || 'не скачался').slice(0, 100) }
  }
  if (best.same) {
    return { verdict: 'same', score: best.score, reason: '', refs: checked, refTitle: best.title }
  }
  // Ни один кандидат не прошёл порог. Но прежде чем выносить приговор, надо
  // убедиться, что сравнивали вообще с тем треком: если в выдаче Яндекса
  // нашего названия нет, низкое сходство ничего не доказывает.
  const overlap = titleOverlap(title, best.title)
  if (overlap < TITLE_MATCH_MIN) {
    return {
      verdict: 'unchecked',
      score: best.score,
      reason: `в источнике нет такого трека (ближайший: «${String(best.title).slice(0, 40)}»)`,
      refs: checked,
      refTitle: best.title,
    }
  }
  return {
    verdict: 'different',
    score: best.score,
    reason: `звук не совпал: ${best.score.toFixed(3)} при пороге ${MATCH_MIN} (${checked} эталонов)`,
    refs: checked,
    refTitle: best.title,
  }
}
