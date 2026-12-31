// Прогрессивная отдача трека: играем, пока качаем.
//
// Замер 2026-12-05: у аудиоформата YouTube moov atom стоит в начале файла
// (ftyp на байте 4, moov на 28), то есть файл фрагментированный и пригоден для
// проигрывания с первого мегабайта. Раньше /yt-audio ждал полной закачки
// (~1 с на 3 МБ плюс рукопожатия) и только потом отдавал файл. Теперь байты
// уходят в ответ сразу, как приходят с CDN, и одновременно ложатся на диск —
// к моменту, когда трек доиграет, в кэше уже лежит целый файл.
//
// Модуль ничего не знает про YouTube: ему дают прямой URL и путь.

import http from 'node:http'
import https from 'node:https'
import fs from 'node:fs'
import { cleanStreamHeaders } from './yt-fetch.mjs'

function open(url, headers, timeout, headerTimeout = 0, redirects = 0, signal) {
  return new Promise((resolve, reject) => {
    const lib = /^https:/i.test(url) ? https : http
    let settled = false
    // Отдельный срок на ЗАГОЛОВКИ, а не только на сокет. Замер 2026-12-06:
    // googlevideo на прогретой ссылке однажды держал ответ 9.9 с, и всё это
    // время человек слушал тишину — req.setTimeout не сработал, сокет был жив.
    // Дешевле бросить и переизвлечь ссылку (~1.3 с), чем ждать десять.
    const timer = headerTimeout > 0
      ? setTimeout(() => {
          if (settled) return
          settled = true
          const err = new Error('CDN не ответил за ' + headerTimeout + ' мс')
          err.code = 'ESLOWNODE'
          try { req.destroy(err) } catch { /* уже закрыт */ }
          reject(err)
        }, headerTimeout)
      : null
    const req = lib.get(url, { signal, headers: cleanStreamHeaders(headers) }, (res) => {
      settled = true
      if (timer) clearTimeout(timer)
      // Редирект. googlevideo иногда отвечает 302 на другую ноду — замер
      // 2026-12-12: без этой ветки весь прогрессивный путь падал с «CDN
      // ответил 302», и трек уезжал в медленный yt-dlp (13 с вместо 3).
      // yt-fetch.mjs это умел с самого начала, а здесь ветки не было.
      const code = res.statusCode || 0
      if (code >= 300 && code < 400 && res.headers.location && redirects < 3) {
        res.resume()
        const next = new URL(res.headers.location, url).toString()
        return resolve(open(next, headers, timeout, headerTimeout, redirects + 1, signal))
      }
      resolve({ req, res })
    })
    req.setTimeout(timeout, () => req.destroy(Object.assign(new Error('таймаут соединения'), { code: 'ESLOWNODE' })))
    req.on('error', (e) => {
      settled = true
      if (timer) clearTimeout(timer)
      reject(e)
    })
  })
}

/**
 * Отдать res содержимое url, одновременно складывая его в file.
 *
 * Возвращает { bytes, total, complete }. Если клиент отключился, загрузка
 * продолжается — файл всё равно нужен для кэша и для повторного клика.
 */
// Googlevideo отвечает 403 на открытый Range «bytes=N-» у части клиентов.
// Просим ограниченные чанки по 8 МиБ (octo: полная скорость держится до ~10 МиБ):
// медианный трек 3–5 МБ скачивается одним запросом вместо двух-трёх, а обрыв
// узла на большом файле перезапрашивает не больше 8 МиБ. Откат — env.
const CHUNK_BYTES = Number(process.env.YT_STREAM_CHUNK_BYTES || 8 * 1024 * 1024)

export async function streamToResponse(url, file, res, { timeout = 30000, headerTimeout = 2000, headers = null, onFirstByte, webmSize, signal, refresh, claim } = {}) {
  async function part(start, expected) {
    const hi = expected ? Math.min(expected - 1, start + CHUNK_BYTES - 1) : start + CHUNK_BYTES - 1
    const { req, res: up } = await open(url, { ...cleanStreamHeaders(headers), Range: `bytes=${start}-${hi}` }, timeout, headerTimeout, 0, signal)
    const status = up.statusCode
    if (status !== 200 && status !== 206) {
      req.destroy()
      const code = [403, 410].includes(status) ? 'EBADLINK' : status >= 500 ? 'ESLOWNODE' : 'EHTTP'
      throw Object.assign(new Error('CDN ответил ' + status), { code, httpStatus: status })
    }
    const range = /^bytes (\d+)-(\d+)\/(\d+)$/i.exec(up.headers['content-range'] || '')
    const length = Number(up.headers['content-length'])
    const total = range ? Number(range[3]) : length
    const end = range ? Number(range[2]) + 1 : total
    if (!Number.isSafeInteger(total) || total <= start || end <= start || end > total ||
        (status === 206 ? !range || Number(range[1]) !== start : start !== 0 || !!range) ||
        (expected && total !== expected) || (Number.isFinite(length) && length !== end - start)) {
      req.destroy()
      throw Object.assign(new Error('Неверный диапазон CDN'), { code: 'ERANGE' })
    }
    return { req, up, total, end }
  }
  async function checkedPart(start, size) {
    try { return await part(start, size) } catch (err) {
      if (err.code !== 'EBADLINK' || !refresh || signal?.aborted) throw err
      url = await refresh(start, err)
      refresh = null
      return part(start, size)
    }
  }
  let current = await checkedPart(0, webmSize)
  const { total } = current

  function begin() {
    claim?.()
    res?.writeHead(206, {
      'Access-Control-Allow-Origin': '*',
      'Content-Type': webmSize ? 'audio/webm' : 'audio/mp4',
      'Accept-Ranges': 'bytes',
      'Content-Range': `bytes 0-${total - 1}/${total}`,
      'Content-Length': String(total),
      'Cache-Control': 'no-store',
    })
    try { onFirstByte?.() } catch { /* диагностика */ }
  }
  let firstDataTimer
  let prefix = Buffer.alloc(0)

  const fh = await fs.promises.open(file, 'w')
  let pos = 0
  let clientGone = !res || res.destroyed
  res?.on('close', () => { clientGone = true })

  try {
    if (headerTimeout > 0) {
      firstDataTimer = setTimeout(() => current.up.destroy(Object.assign(
        new Error('CDN не прислал аудио за ' + headerTimeout + ' мс'), { code: 'ESLOWNODE' },
      )), headerTimeout)
    }
    const maxRetries = webmSize ? 2 : 3
    let retries = 0
    while (pos < total) {
      const start = pos
      try {
        for await (let chunk of current.up) {
          if ((webmSize || claim) && !pos) {
            if (prefix.length) chunk = Buffer.concat([prefix, chunk])
            if (chunk.length < (webmSize ? 4 : 8)) { prefix = chunk; continue }
            if (webmSize ? chunk.readUInt32BE() !== 0x1a45dfa3 : chunk.toString('latin1',4,8) !== 'ftyp') {
              throw Object.assign(new Error('Неверный контейнер CDN'), { code: 'ERANGE' })
            }
          }
          if (pos + chunk.length > current.end) throw new Error('CDN превысил диапазон')
          if (!pos) {
            clearTimeout(firstDataTimer)
            begin()
          }
          const { bytesWritten } = await fh.write(chunk, 0, chunk.length, pos)
          if (bytesWritten !== chunk.length) throw new Error('Неполная запись на диск')
          pos += bytesWritten
          if (!clientGone && !res.writableEnded && !res.write(chunk)) {
            await new Promise(resolve => {
              const resume = () => { res.off('drain', resume); res.off('close', resume); resolve() }
              res.once('drain', resume)
              res.once('close', resume)
            })
          }
        }
      } catch (err) {
        if (pos === start || pos >= total || retries >= maxRetries || signal?.aborted) throw err
        retries++
        current.req.destroy()
        current = await checkedPart(pos, total)
        continue
      }
      if (pos >= total) break
      // Штатное закрытие ограниченного чанка (дочитали до current.end) не считаем обрывом.
      if (pos < current.end) {
        if (retries >= maxRetries || signal?.aborted) throw new Error('Неполный поток CDN')
        retries++
      } else retries = 0
      current.req.destroy()
      current = await checkedPart(pos, total)
    }
    if (!clientGone && !res.writableEnded) res.end()
    return { bytes: pos, total, complete: true }
  } finally {
    clearTimeout(firstDataTimer)
    current.req.destroy()
    await fh.close()
    if (pos !== total) await fs.promises.rm(file, { force: true })
  }
}

// Не более одного дополнительного CDN-запроса на весь Hub. Выбор необратим
// с первого проверенного блока, даже если победитель потом оборвётся.
let overlapping = false
export async function raceCold(m4a, webm, preferWebm, delayMs = 1100) {
  const routes = preferWebm ? [webm, m4a] : [m4a, webm]
  const controllers = [new AbortController(), new AbortController()]
  let winner = -1, release, timer, extra = false
  const gate = new Promise(resolve => { release = resolve })
  const run = async i => {
    const controller = controllers[i]
    const timeout = setTimeout(() => controller.abort(), 3200)
    try {
      return await routes[i]({ signal: controller.signal, claim() {
        controller.signal.throwIfAborted()
        winner = i
        clearTimeout(timeout)
        controllers[1-i].abort()
        release(false)
      } })
    } finally {
      clearTimeout(timeout)
      if (!i) release(true)
    }
  }
  timer = setTimeout(() => {
    if (!overlapping && winner < 0) {
      extra = overlapping = true
      release(true)
    }
  }, delayMs)
  try {
    const results = await Promise.allSettled([run(0),gate.then(start => start && winner < 0 ? run(1) : null)])
    const result = results[winner < 0 ? 0 : winner]
    if (result.status === 'rejected') throw result.reason
    return result.value
  } finally {
    clearTimeout(timer)
    if (extra) overlapping = false
  }
}
