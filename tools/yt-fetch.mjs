// Параллельная докачка одного файла по HTTP Range.
//
// Зачем. Замер 2026-12-05: googlevideo отдаёт один коннект на ~2.4 МБ/с, а четыре
// параллельных Range — на 5.2 МБ/с. Раньше весь трек тянул yt-dlp одним потоком,
// и на холодном треке это была заметная часть из ~6 секунд ожидания.
//
// Модуль намеренно ничего не знает про YouTube: ему дают прямой URL и путь.
// Так его можно покрыть тестом на локальном сервере, без сети.

import http from 'node:http'
import https from 'node:https'
import fs from 'node:fs'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'

/** 'bytes 0-1023/4096' -> { start: 0, end: 1023, total: 4096 } */
export function parseContentRange(value) {
  const m = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(String(value || '').trim())
  if (!m) return null
  return { start: Number(m[1]), end: Number(m[2]), total: m[3] === '*' ? 0 : Number(m[3]) }
}

function openStream(url, headers, timeout, redirects = 0) {
  return new Promise((resolve, reject) => {
    const lib = /^https:/i.test(url) ? https : http
    const req = lib.get(url, { headers: { 'User-Agent': UA, ...headers } }, (res) => {
      const code = res.statusCode || 0
      if (code >= 300 && code < 400 && res.headers.location && redirects < 3) {
        res.resume()
        const next = new URL(res.headers.location, url).toString()
        return resolve(openStream(next, headers, timeout, redirects + 1))
      }
      resolve({ res, code })
    })
    req.setTimeout(timeout, () => req.destroy(new Error('таймаут соединения')))
    req.on('error', reject)
  })
}

/** Размер файла по Range 0-0. 0, если сервер не умеет Range. */
export async function probeSize(url, { timeout = 15000 } = {}) {
  try {
    const { res, code } = await openStream(url, { Range: 'bytes=0-0' }, timeout)
    res.resume()
    if (code !== 206) return 0
    const r = parseContentRange(res.headers['content-range'])
    return r && r.total > 0 ? r.total : 0
  } catch { return 0 }
}

async function writeRange(url, fh, start, end, timeout, onChunk) {
  const { res, code } = await openStream(url, { Range: `bytes=${start}-${end}` }, timeout)
  if (code !== 206 && code !== 200) {
    res.resume()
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
 * Скачать url в файл, разрезав на `parallel` кусков.
 *
 * Возвращает { bytes, parallel }. Если сервер не отдаёт Range — качает одним
 * потоком (parallel: 1), это не ошибка.
 */
export async function parallelFetch(url, out, { parallel = 4, timeout = 30000, onProgress = null } = {}) {
  const size = await probeSize(url, { timeout: Math.min(timeout, 15000) })
  const fh = await fs.promises.open(out, 'w')
  let done = 0
  const tick = (n) => {
    done += n
    if (onProgress) onProgress(done, size)
  }
  try {
    if (!size) {
      await writeRange(url, fh, 0, '', timeout, tick)
      return { bytes: done, parallel: 1 }
    }
    // Мелкий файл дробить невыгодно: накладные расходы больше выигрыша.
    const n = Math.max(1, Math.min(parallel, Math.floor(size / (512 * 1024)) || 1))
    const part = Math.ceil(size / n)
    const jobs = []
    for (let i = 0; i < n; i++) {
      const lo = i * part
      const hi = Math.min(lo + part - 1, size - 1)
      if (lo > hi) break
      jobs.push(writeRange(url, fh, lo, hi, timeout, tick))
    }
    const written = await Promise.all(jobs)
    const got = written.reduce((a, b) => a + b, 0)
    // Куски не должны перекрываться: сумма длин равна размеру файла.
    if (got !== size) throw new Error(`скачано ${got} из ${size} байт`)
    return { bytes: size, parallel: n }
  } finally {
    await fh.close()
  }
}
