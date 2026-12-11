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

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'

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
      headers: { 'User-Agent': UA, ...headers },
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

/** Размер файла по Range 0-0. 0, если сервер не умеет Range. */
export async function probeSize(url, { timeout = 15000, headerMs = 0 } = {}) {
  try {
    const { res, code } = await openStream(url, { Range: 'bytes=0-0' }, timeout, { headerMs })
    res.resume()
    if (code !== 206) return 0
    const r = parseContentRange(res.headers['content-range'])
    return r && r.total > 0 ? r.total : 0
  } catch { return 0 }
}

async function writeRange(url, fh, start, end, timeout, onChunk, o = {}) {
  const { headerMs = 0, track = null } = o
  const { res, code } = await openStream(url, { Range: `bytes=${start}-${end}` }, timeout, { headerMs, track })
  if (code !== 206 && code !== 200) {
    res.resume()
    // 403/410 — ссылка протухла или её выдал не тот клиент. Повтор по ТОЙ ЖЕ
    // ссылке получит тот же отказ, поэтому код уходит наружу: хаб переизвлечёт
    // ссылку (~1.5 с) вместо медленного yt-dlp (~5-10 с). Замер 2026-12-11:
    // два трека из четырёх падали на 403 сразу после извлечения.
    if (code === 403 || code === 410) throw new SlowNodeError('ссылка не принята: HTTP ' + code, 'EBADLINK')
    throw new Error('HTTP ' + code)
  }
  let pos = code === 206 ? start : 0
  let bytes = 0
  for await (const buf of res) {
    await fh.write(buf, 0, buf.length, pos)
    pos += buf.length
    bytes += buf.length
    if (onChunk) onChunk(buf.length)
  }
  return bytes
}

/**
 * Одна попытка скачивания: открывает файл заново, поэтому после обрыва
 * «медленной ноды» файл не остаётся с дырами.
 */
async function downloadOnce(url, out, { parallel, timeout, size, tick, headerMs, stallMs, minBytes }) {
  const fh = await fs.promises.open(out, 'w')
  const t0 = Date.now()
  const seen = new Set()
  const track = (req) => seen.add(req)
  let total = 0
  let slow = null
  let watchdog = null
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
      await writeRange(url, fh, 0, '', timeout, count, { headerMs, track })
      return { got: total, parallel: 1, slow: null }
    }
    // Мелкий файл дробить невыгодно: накладные расходы больше выигрыша.
    const n = Math.max(1, Math.min(parallel, Math.floor(size / (512 * 1024)) || 1))
    const part = Math.ceil(size / n)
    const jobs = []
    for (let i = 0; i < n; i++) {
      const lo = i * part
      const hi = Math.min(lo + part - 1, size - 1)
      if (lo > hi) break
      jobs.push(writeRange(url, fh, lo, hi, timeout, count, { headerMs, track }))
    }
    // allSettled, а не all: обрыв сторожа валит все потоки сразу, и Promise.all
    // оставил бы необработанные rejection'ы от остальных.
    const settled = await Promise.allSettled(jobs)
    if (slow) throw slow
    const bad = settled.find((s) => s.status === 'rejected')
    if (bad) throw bad.reason
    const got = settled.reduce((a, s) => a + (s.status === 'fulfilled' ? s.value : 0), 0)
    // Куски не должны перекрываться: сумма длин равна размеру файла.
    if (got !== size) throw new Error(`скачано ${got} из ${size} байт`)
    return { got, parallel: n, slow: null }
  } finally {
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
  parallel = 8,
  timeout = 30000,
  onProgress = null,
  stallMs = SLOW_WINDOW_MS,
  minBytes = SLOW_MIN_BYTES,
  headerMs = HEADER_TIMEOUT_MS,
  retries = 1,
} = {}) {
  const hdr = headerMs > 0 ? Math.min(headerMs, timeout) : 0
  const size = await probeSize(url, { timeout: Math.min(timeout, 15000), headerMs: hdr })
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
        parallel, timeout, size, tick, headerMs: hdr,
        // Сторож только на первой попытке. Повтор идёт без него: если
        // медленный не один хост, а весь канал, второй ноды лучше не будет,
        // и рвать соединение значит не скачать трек вообще — пусть
        // докачивается, срок 14 с у хаба всё равно вернёт 504, а файл доедет.
        stallMs: restarts === 0 ? stallMs : 0, minBytes,
      })
      return { bytes: r.got, parallel: r.parallel, restarts }
    } catch (e) {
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
      if (onProgress) onProgress(0, size)
    }
  }
}
