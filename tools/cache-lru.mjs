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

/** Потолок по умолчанию. Ниже 250 МБ не опускаем: иначе кэш бесполезен. */
export const DEFAULT_CAP_MB = 3000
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
