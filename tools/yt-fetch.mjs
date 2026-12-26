// Параллельная докачка одного файла по HTTP Range.
//
// Зачем. Замер 2026-12-05: googlevideo отдаёт один коннект на ~2.4 МБ/с, а четыре
// параллельных Range — на 5.2 МБ/с. Раньше весь трек тянул yt-dlp одним потоком,
// и на холодном треке это была заметная часть из ~6 секунд ожидания.
//
// Потоков восемь. Замер прошлого чата (трек 4.3 МБ): 1 поток 3.47 МБ/с,
// 4 — 6.40, 8 — 7.73, 16 — 8.43, то есть потолок на IP около 8 МБ/с.
// Замер 2026-12-06 на этой сети: 1 — 2.22, 4 — 3.20, 8 — 3.38, 16 — 3.29
// (канал был ~3 МБ/с, и разница между 4 и 8 утонула в шуме). Восемь
// оставлены: на быстрой сети это +20%, а троттлинг начинается выше.
//
// Модуль намеренно ничего не знает про YouTube: ему дают прямой URL и путь.
// Так его можно покрыть тестом на локальном сервере, без сети.

import http from 'node:http'
import https from 'node:https'
import fs from 'node:fs'

// Googlevideo привязывает ссылку к заголовкам клиента, которому её выдали:
// подмена User-Agent на свой короткий давала 403 сразу после успешного извлечения.
// Берём заголовки из http_headers клиента (или вызывающего кода), свой не навязываем.
export function cleanStreamHeaders(extra) {
  const out = {}
  for (const [k, v] of Object.entries(extra || {})) {
    const key = String(k).toLowerCase()
    if (v == null || v === '' || ['host', 'connection', 'content-length', 'cookie', 'keep-alive'].includes(key)) continue
    out[k] = String(v)
  }
  return out
}

// keepAlive: false — чтобы повтор после «медленной ноды» шёл на новом сокете.
// С Node 19 глобальные агенты держат соединение живым, и retry попадал бы
// в тот же самый сокет (то есть в ту же ноду).
const httpAgent = new http.Agent({ keepAlive: false })
const httpsAgent = new https.Agent({ keepAlive: false })

// Порог «плохая нода». Замер 2026-12-06: googlevideo иногда отдаёт 94 КБ/с
// вместо 6 МБ/с или молчит 10–30 с. Это конкретная нода, а не лимит канала.
// Ориентир — yt-dlp --throttled-rate: за первые 2 с должно прийти не меньше
// 500 КБ, иначе соединение рвём и просим заново.
export const SLOW_WINDOW_MS = 2000
export const SLOW_MIN_BYTES = 500 * 1024
// Нода, которая приняла соединение и молчит. Раньше это стоило полного
// req.setTimeout (30 с) — в логе хаба такие треки занимали 12 и 29 с.
// Прогрессивная отдача хаба ждёт заголовки 3 с; здесь 5 с с запасом.
export const HEADER_TIMEOUT_MS = 5000

/** Нода медленная или молчит. Вызывающий может переподключиться. */
export class SlowNodeError extends Error {
  constructor(msg, code = 'ESLOWNODE') {
    super(msg)
    this.name = 'SlowNodeError'
    this.code = code
  }
}

/** 'bytes 0-1023/4096' -> { start: 0, end: 1023, total: 4096 } */
export function parseContentRange(value) {
  const m = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(String(value || '').trim())
  if (!m) return null
  return { start: Number(m[1]), end: Number(m[2]), total: m[3] === '*' ? 0 : Number(m[3]) }
}

function openStream(url, headers, timeout, { redirects = 0, headerMs = 0, track = null } = {}) {
  return new Promise((resolve, reject) => {
    const lib = /^https:/i.test(url) ? https : http
    let headerTimer = null
    const req = lib.get(url, {
      headers: cleanStreamHeaders(headers),
      agent: /^https:/i.test(url) ? httpsAgent : httpAgent,
    }, (res) => {
      if (headerTimer) clearTimeout(headerTimer)
      const code = res.statusCode || 0
      if (code >= 300 && code < 400 && res.headers.location && redirects < 3) {
        res.resume()
        const next = new URL(res.headers.location, url).toString()
        return resolve(openStream(next, headers, timeout, { redirects: redirects + 1, headerMs, track }))
      }
      resolve({ res, code, req })
    })
    if (track) track(req)
    if (headerMs > 0) {
      // Заголовки не пришли за срок — нода мертва, ждать 30 с незачем.
      headerTimer = setTimeout(() => {
        req.destroy(new SlowNodeError('нода не ответила за ' + headerMs + ' мс', 'ENOHEADERS'))
      }, headerMs)
      headerTimer.unref?.()
    }
    req.setTimeout(timeout, () => req.destroy(new Error('таймаут соединения')))
    req.on('error', (e) => {
      if (headerTimer) clearTimeout(headerTimer)
      reject(e)
    })
  })
}

function interrupted(err) {
  return ['ECONNRESET', 'ETIMEDOUT', 'ERR_STREAM_PREMATURE_CLOSE'].includes(err.code)
}

/** Размер файла по Range 0-0. 0, если сервер не умеет Range. */
export async function probeSize(url, { timeout = 15000, headerMs = 0, failFast = false, headers = null } = {}) {
  try {
    const { res, code } = await openStream(url, cleanStreamHeaders({ ...headers, Range: 'bytes=0-0' }), timeout, { headerMs })
    res.resume()
    if (failFast && (code === 403 || code === 410)) throw new SlowNodeError('ссылка не принята: HTTP ' + code, 'EBADLINK')
    if (failFast && code >= 500) throw new SlowNodeError('HTTP ' + code)
    if (code !== 206) return 0
    const r = parseContentRange(res.headers['content-range'])
    return r && r.total > 0 ? r.total : 0
  } catch (err) {
    // Молчание при проверке размера — не ответ 200 без поддержки Range.
    // Hub может сразу запросить новую ссылку вместо повторного ожидания.
    if (err instanceof SlowNodeError && failFast && err.code !== 'ENOHEADERS') throw err
    if (failFast && (err.code === 'ENOHEADERS' || interrupted(err))) throw new SlowNodeError(err.message)
    return 0
  }
}

// Срок старта общий на пробу и скачивание. Не передавать отрицательный остаток в setTimeout:
// Node превращает его в таймаут 1 мс (TimeoutNegativeWarning в hub-app.log) и сжигает попытку.
const expiredQueueError = () => Object.assign(new Error('Истёк срок запуска'), { code: 'YT_QUEUE_EXPIRED' })

async function writeRange(url, fh, start, end, timeout, onChunk, o = {}) {
  const { headerMs = 0, track = null, headers = null } = o
  const { res, code } = await openStream(url, cleanStreamHeaders({ ...headers, Range: `bytes=${start}-${end}` }), timeout, { headerMs, track })
  if (code !== 206 && code !== 200) {
    res.resume()
    // 403/410 — ссылка протухла или её выдал не тот клиент. Повтор по ТОЙ ЖЕ
    // ссылке получит тот же отказ, поэтому код уходит наружу: хаб переизвлечёт
    // ссылку (~1.5 с) вместо медленного yt-dlp (~5-10 с). Замер 2026-12-11:
    // два трека из четырёх падали на 403 сразу после извлечения.
    if (code === 403 || code === 410) throw new SlowNodeError('ссылка не принята: HTTP ' + code, 'EBADLINK')
    if (code >= 500) throw new SlowNodeError('HTTP ' + code)
    throw new Error('HTTP ' + code)
  }
  if (code === 206 || end !== '') {
    const range = parseContentRange(res.headers['content-range'])
    const length = Number(res.headers['content-length'])
    if (code !== 206 || range?.start !== start || !Number.isSafeInteger(range.total) ||
        range.end < start || range.end >= range.total || (end !== '' && range.end > end) ||
        (o.size && range.total !== o.size) || (Number.isFinite(length) && length !== range.end - start + 1)) {
      res.destroy()
      throw new Error('CDN вернул неверный диапазон')
    }
    o.size = range.total
    end = range.end
  }
  let pos = start
  let bytes = 0
  for await (const buf of res) {
    if (end !== '' && pos + buf.length > end + 1) throw new Error('данные за границей Range')
    const { bytesWritten } = await fh.write(buf, 0, buf.length, pos)
    if (bytesWritten !== buf.length) throw new Error('неполная запись Range')
    pos += buf.length
    bytes += buf.length
    if (onChunk) onChunk(buf.length, pos)
  }
  return bytes
}

// Один повтор без прогресса, второй — только если пришли новые данные.
// Все части остаются на одном URL и с одним полным размером.
async function fillRange(url, fh, start, end, timeout, onChunk, opts, stopped) {
  let next = start
  for (let attempt = 0; ; attempt++) {
    const stoppedErr = stopped?.()
    if (stoppedErr) throw stoppedErr
    const before = next
    try {
      await writeRange(url, fh, next, end, timeout, (bytes, pos) => {
        next = pos
        onChunk(bytes, pos)
      }, opts)
    } catch (err) {
      if (stopped() || !interrupted(err) || !opts.size || attempt >= 2 ||
          (attempt && next === before) || next > (end === '' ? opts.size - 1 : end)) throw err
    }
    if (!opts.size) return
    if (end === '') end = opts.size - 1
    if (next === end + 1) return
    if (attempt >= 2 || (attempt && next === before)) throw new SlowNodeError('неполный диапазон CDN')
  }
}

/**
 * Одна попытка скачивания: открывает файл заново, поэтому после обрыва
 * «медленной ноды» файл не остаётся с дырами.
 */
async function downloadOnce(url, out, { parallel, adaptive = false, timeout, size, tick, headerMs, stallMs, minBytes, onPrefix, deadline, started, headers, maxParallel = 4 }) {
  // Если срок уже вышел до открытия потоков, не трогаем файл и не ставим таймер на 1 мс.
  if (Number.isFinite(deadline) && deadline - Date.now() <= 0 && !started?.()) throw expiredQueueError()
  const fh = await fs.promises.open(out, 'w')
  const t0 = Date.now()
  const seen = new Set()
  const track = (req) => seen.add(req)
  let total = 0
  let slow = null
  let watchdog = null
  const startupRemain = Number.isFinite(deadline) ? Math.max(1, deadline - Date.now()) : null
  const startup = startupRemain !== null && setTimeout(() => {
    if (slow || started?.()) return
    slow = expiredQueueError()
    for (const req of seen) req.destroy(slow)
  }, startupRemain)
  const count = (n) => {
    total += n
    tick(n)
  }
  // Сторож на весь файл, а не на каждый кусок: кусок в 8 потоков — это ~540 КБ,
  // и порог «500 КБ за 2 с» на кусок срабатывал бы на честных 3 МБ/с.
  // Мелкий файл целиком меньше порога — судить о скорости по нему нельзя.
  if (stallMs > 0 && minBytes > 0 && !(size > 0 && size < minBytes)) {
    watchdog = setInterval(() => {
      if (slow) return
      const ms = Date.now() - t0
      if (ms < stallMs || total >= minBytes) return
      slow = new SlowNodeError('медленная нода: ' + Math.round(total / 1024) + ' КБ за ' + ms + ' мс')
      for (const r of seen) {
        try { r.destroy(slow) } catch { /* уже закрыт */ }
      }
    }, 200)
    watchdog.unref?.()
  }
  try {
    if (!size) {
      try { await fillRange(url, fh, 0, '', timeout, count, { headerMs, track, headers }, () => slow) }
      catch (err) { throw slow || err }
      return { got: total, parallel: 1, slow: null }
    }
    // Мелкий файл дробить невыгодно: накладные расходы больше выигрыша.
    const n = Math.max(1, Math.min(adaptive ? maxParallel : parallel, Math.floor(size / (512 * 1024)) || 1))
    const part = Math.ceil(size / n)
    const parts = []
    // Хвост может записаться первым. Публикуем только непрерывный префикс.
    const ends = new Map()
    let prefix = 0
    for (let i = 0; i < n; i++) {
      const lo = i * part
      const hi = Math.min(lo + part - 1, size - 1)
      if (lo > hi) break
      const piece = { lo, hi }
      const progress = (bytes, pos) => {
        count(bytes)
        if (!onPrefix) return
        ends.set(lo, pos)
        if (lo > prefix || pos <= prefix) return
        prefix = pos
        while (ends.has(prefix)) prefix = ends.get(prefix)
        onPrefix(prefix, size)
      }
      piece.progress = progress
      parts.push(piece)
    }
    // Адаптивный старт: открываем два потока и раскрываем до maxParallel только
    // после первого успешно скачанного куска. На медленном канале восьми потоков
    // не создаём — они делят ту же полосу и чаще ловят обрыв.
    let nextPart = 0
    let grown = false
    const runErrors = []
    if (!adaptive || parts.length <= 2) {
      // allSettled, а не all: обрыв сторожа валит все потоки сразу, и Promise.all
      // оставил бы необработанные rejection'ы от остальных.
      const jobs = parts.map(piece => fillRange(url, fh, piece.lo, piece.hi, timeout, piece.progress, { headerMs, track, size, headers }, () => slow))
      const settled = await Promise.allSettled(jobs)
      if (slow) throw slow
      const bad = settled.find((s) => s.status === 'rejected')
      if (bad) throw bad.reason
      const got = total
      if (got !== size) throw new Error(`скачано ${got} из ${size} байт`)
      return { got, parallel: n, slow: null }
    }
    // Адаптивный старт (когда вызывающий не задал parallel явно): два потока,
    // расширение до maxParallel после первого успешно скачанного куска.
    const jobs = []
    const worker = async () => {
      while (nextPart < parts.length && !slow) {
        const piece = parts[nextPart++]
        try {
          await fillRange(url, fh, piece.lo, piece.hi, timeout, piece.progress, { headerMs, track, size, headers }, () => slow)
        } catch (err) { runErrors.push(err); return }
        if (!grown) {
          grown = true
          for (let k = Math.min(2, parts.length); k < parts.length; k++) jobs.push(worker())
        }
      }
    }
    const initial = []
    for (let i = 0; i < Math.min(2, parts.length); i++) { const p = worker(); initial.push(p); jobs.push(p) }
    await Promise.all(initial)
    await Promise.allSettled(jobs)
    if (slow) throw slow
    if (runErrors.length) throw runErrors[0]
    const got = total
    // Куски не должны перекрываться: сумма длин равна размеру файла.
    if (got !== size) throw new Error(`скачано ${got} из ${size} байт`)
    return { got, parallel: n, slow: null }
  } finally {
    if (startup) clearTimeout(startup)
    if (watchdog) clearInterval(watchdog)
    await fh.close()
  }
}

/**
 * Скачать url в файл, разрезав на `parallel` кусков.
 *
 * Возвращает { bytes, parallel, restarts }. Если сервер не отдаёт Range —
 * качает одним потоком (parallel: 1), это не ошибка.
 *
 * Плохая нода: если за `stallMs` пришло меньше `minBytes`, все потоки рвутся
 * и скачивание начинается заново на новом сокете (`retries` раз). Так трек
 * на ноде 94 КБ/с не висит до таймаута, а переезжает за 2 с.
 */
export async function parallelFetch(url, out, {
  parallel,
  maxParallel = parallel,
  headers = null,
  timeout = 30000,
  onProgress = null,
  onPrefix = null,
  stallMs = 2500,
  minBytes = 256 * 1024,
  headerMs = HEADER_TIMEOUT_MS,
  retries = 1,
  failFastProbe = false,
  deadline = Infinity,
  started = null,
} = {}) {
  const adaptive = parallel == null
  const par = parallel || 4
  const hdr = headerMs > 0 ? Math.min(headerMs, timeout) : 0
  const cleanFailed = async () => { try { await fs.promises.rm(out, { force: true }) } catch { /* уже нет */ } }
  const isExpired = () => Number.isFinite(deadline) && Date.now() >= deadline && !started?.()
  if (isExpired()) {
    await cleanFailed()
    throw expiredQueueError()
  }
  // Проба размера тоже ограничена остатком срока: молчащая нода иначе держит клиента 5 с
  // сверх deadline, а затем запускается скачивание с уже просроченным сроком.
  const remainMs = Number.isFinite(deadline) ? Math.max(1, deadline - Date.now()) : null
  const probeTimeout = remainMs === null ? Math.min(timeout, 15000) : Math.max(1, Math.min(timeout, 15000, remainMs))
  const probeHeaderMs = remainMs === null ? hdr : hdr > 0 ? Math.max(1, Math.min(hdr, remainMs)) : Math.max(1, remainMs)
  const size = await probeSize(url, { timeout: probeTimeout, headerMs: probeHeaderMs, failFast: failFastProbe, headers })
  if (isExpired()) {
    await cleanFailed()
    throw expiredQueueError()
  }
  let done = 0
  const tick = (n) => {
    done += n
    if (onProgress) onProgress(done, size)
  }
  let restarts = 0
  for (;;) {
    const last = restarts >= retries
    try {
      const r = await downloadOnce(url, out, {
        parallel: par, adaptive, maxParallel, headers, timeout, size, tick, headerMs: hdr, onPrefix, deadline, started,
        // Сторож только на первой попытке. Повтор идёт без него: если
        // медленный не один хост, а весь канал, второй ноды лучше не будет,
        // и рвать соединение значит не скачать трек вообще — пусть
        // докачивается, срок 14 с у хаба всё равно вернёт 504, а файл доедет.
        stallMs: restarts === 0 ? stallMs : 0, minBytes,
      })
      return { bytes: r.got, parallel: r.parallel, restarts }
    } catch (e) {
      if (failFastProbe && (interrupted(e) || e.code === 'ENOHEADERS')) e = new SlowNodeError(e.message)
      if (e?.code === 'YT_QUEUE_EXPIRED' || isExpired()) {
        await cleanFailed()
        throw expiredQueueError()
      }
      const retryable = Boolean(e && (e.code === 'ESLOWNODE' || e.code === 'ENOHEADERS'))
      if (!retryable || last) {
        // Недокачанный файл НЕЛЬЗЯ оставлять на диске. Проверка годности кэша
        // (cacheFileOk) смотрит только на размер: обрывок в 2 МБ от 4 МБ
        // считается готовым треком и отдаётся обрезанным навсегда, блокируя
        // перекачку. Поэтому неудача убирает за собой.
        try { await fs.promises.rm(out, { force: true }) } catch { /* уже нет */ }
        throw e
      }
      restarts++
      done = 0
      if (onPrefix) onPrefix(0, size)
      if (onProgress) onProgress(0, size)
    }
  }
}
