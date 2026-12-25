// Вытеснение кэша аудио по ОБЪЁМУ, а не по возрасту.
//
// Почему так: раньше кэш чистился по TTL (48 ч) и по счётчику файлов (400).
// Оба правила плохие. TTL выбрасывает трек, который слушали вчера, но не
// трогает мусор, скачанный минуту назад. Счётчик файлов режет по количеству,
// хотя место ещё есть, и при этом не ограничивает объём: 400 файлов по 8 МБ —
// это 3.2 ГБ, а 400 файлов по 1 МБ — всего 400 МБ.
//
// Правило площадок простое: сколько влезло — столько и живёт, вытесняется
// самый давний (LRU по mtime). Потолок задаётся в мегабайтах.
import fs from 'node:fs'
import path from 'node:path'

/**
 * Потолок по умолчанию — 1.5 ГБ.
 *
 * Было 3 ГБ «на глаз». Замер 2026-12-06: медиана трека 3.1 МБ (129 kbps AAC),
 * значит 1500 МБ — это ~480 треков, неделя обычного слушания. Дальше старые
 * вытесняются, и место не растёт никогда: приложение не должно весить как игра.
 * Кому мало — MANGO_YT_CACHE_MB.
 *
 * Ниже 250 МБ не опускаем: иначе кэш бесполезен.
 */
export const DEFAULT_CAP_MB = 1500
export const MIN_CAP_MB = 250

/** Потолок из MANGO_YT_CACHE_MB (МБ), с защитой от мусора в переменной. */
export function capMbFromEnv(env = process.env) {
  const raw = Number(env.MANGO_YT_CACHE_MB || DEFAULT_CAP_MB)
  if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_CAP_MB
  return Math.max(MIN_CAP_MB, Math.round(raw))
}

/**
 * Сколько занято в каталоге: файлы, байты.
 * Файлы, которые не удалось прочитать (заняты другим процессом), пропускаются.
 */
export function cacheStats(dir) {
  let files = 0
  let bytes = 0
  try {
    for (const name of fs.readdirSync(dir)) {
      try {
        const st = fs.statSync(path.join(dir, name))
        if (st.isFile()) { files += 1; bytes += st.size }
      } catch { /* файл занят или исчез — пропускаем */ }
    }
  } catch { /* каталога ещё нет */ }
  return { files, bytes }
}

/**
 * LRU-вытеснение: удаляет самые давние файлы, пока суммарный объём не влезет
 * в capBytes. Срезает до keepRatio от потолка, а не ровно до потолка — иначе
 * чистка запускалась бы на каждый следующий трек.
 *
 * Возвращает { removed, freed, total, over }.
 */
export function evictLru(dir, capBytes, { keepRatio = 0.85, now = () => Date.now() } = {}) {
  const cap = Number(capBytes)
  if (!Number.isFinite(cap) || cap <= 0) return { removed: 0, freed: 0, total: 0, over: false }

  let rows = []
  try {
    for (const name of fs.readdirSync(dir)) {
      try {
        const p = path.join(dir, name)
        const st = fs.statSync(p)
        if (st.isFile()) rows.push({ p, size: st.size, t: st.mtimeMs })
      } catch { /* занят */ }
    }
  } catch { return { removed: 0, freed: 0, total: 0, over: false } }

  let total = rows.reduce((a, r) => a + r.size, 0)
  if (total <= cap) return { removed: 0, freed: 0, total, over: false }

  rows.sort((a, b) => a.t - b.t)
  const target = cap * keepRatio
  let removed = 0
  let freed = 0
  for (const r of rows) {
    if (total <= target) break
    try {
      fs.rmSync(r.p, { force: true })
      total -= r.size
      freed += r.size
      removed += 1
    } catch { /* занят — оставляем, попробуем в следующий раз */ }
  }
  return { removed, freed, total, over: total > cap }
}

/**
 * Удобная обёртка: каталог + потолок в мегабайтах.
 * Явно переданный capMb не зажимается до MIN_CAP_MB — это довод программиста,
 * а не пользователя; нижняя граница нужна только для значения из окружения.
 */
export function pruneDir(dir, { capMb, keepRatio = 0.85 } = {}) {
  const explicit = Number(capMb)
  const mb = Number.isFinite(explicit) && explicit > 0 ? explicit : capMbFromEnv()
  return evictLru(dir, mb * 1024 * 1024, { keepRatio })
}

/**
 * Файл кэша годен, только если он непустой.
 *
 * Раньше в hub-server.mjs проверка была fs.existsSync, и пустой файл её
 * проходил. Скачивание обрывалось на 503/ECONNRESET, оставался .m4a нулевого
 * размера, и хаб отдавал его как готовый трек. Браузер не декодирует 0 байт,
 * срабатывает onError — и вместо песни играет 30-секундное превью, причём
 * навсегда: пустой файл никто не удалял, и он блокировал перекачку.
 * Замер 2026-12-06: 8 таких файлов из 244 в кэше.
 *
 * Порог 32 КБ заведомо ниже настоящего трека (40 с при 129 kbps ≈ 645 КБ),
 * но достаточен, чтобы отличить обрывок от файла.
 */
export const MIN_CACHE_BYTES = 32 * 1024

/**
 * Имя файла кэша для YouTube-трека. Качество входит в имя.
 *
 * Без качества «Эконом» и «Высокое» (тумблер в интерфейсе) делили один файл:
 * послушал в экономе — и высокое до вытеснения кэша отдавало 128 kbps, хотя
 * человек только что переключил тумблер. Обратное тоже верно.
 *
 * Имя «высокого» оставлено прежним намеренно: все существующие файлы кэша
 * скачаны в нём, и смена имени обнулила бы кэш у всех.
 */
import { createHash } from 'node:crypto'

export function ytCacheKey(artist, title, quality) {
  const full = Buffer.from((String(artist || '') + '|' + String(title || '')).toLowerCase()).toString('base64url')
  const base = full.length <= 60 ? full : 'long_' + createHash('sha256').update(full).digest('hex').slice(0, 48)
  return quality === 'eco' ? base + '.eco' : base
}

export function cacheFileOk(file, minBytes = MIN_CACHE_BYTES) {
  try {
    const st = fs.statSync(file)
    return st.isFile() && st.size >= minBytes
  } catch {
    return false
  }
}

/**
 * Пустой или недописанный файл убираем: иначе он блокирует перекачку.
 * Паспорт (.json) удаляем вместе с ним — он описывает файл, которого больше нет.
 *
 * ВАЖНО: не вызывать, пока идёт скачивание в тот же путь. Прогрессивная отдача
 * и yt-dlp пишут прямо в <key>.m4a, поэтому на первых килобайтах живой файл
 * тоже меньше порога. Проверку «качается ли уже» делает вызывающий код.
 */
export function dropBadCacheFile(file, minBytes = MIN_CACHE_BYTES) {
  if (!fs.existsSync(file)) return false
  if (cacheFileOk(file, minBytes)) return false
  try {
    fs.rmSync(file, { force: true })
    fs.rmSync(file + '.json', { force: true })
    return true
  } catch {
    return false
  }
}

/**
 * Потолок для ОДНОГО каталога, когда потолок общий на два (yt и sc).
 *
 * audioCacheStats заявляет общий потолок, но вытеснение шло по каталогам:
 * каждый резался до полного потолка, и вдвоём они занимали два потолка —
 * 3 ГБ вместо заявленных 3. Теперь второй каталог вычитается.
 *
 * floorBytes — нижняя граница. Без неё второй каталог, занявший почти всё,
 * оставил бы первому пару мегабайт: кэш на 30 МБ бесполезен, трек весит ~3 МБ.
 */
export function sharedCapBytes(capBytes, otherBytes, floorBytes = 64 * 1024 * 1024) {
  const cap = Number(capBytes)
  if (!Number.isFinite(cap) || cap <= 0) return 0
  const other = Number.isFinite(Number(otherBytes)) && Number(otherBytes) > 0 ? Number(otherBytes) : 0
  const floor = Number.isFinite(Number(floorBytes)) && Number(floorBytes) > 0 ? Number(floorBytes) : 0
  return Math.max(floor, cap - other)
}
