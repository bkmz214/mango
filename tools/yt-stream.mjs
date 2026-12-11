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

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'

function open(url, headers, timeout, headerTimeout = 0, redirects = 0) {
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
          try { req.destroy(err) } catch { /* уже закрыт */ }
          reject(err)
        }, headerTimeout)
      : null
    const req = lib.get(url, { headers: { 'User-Agent': UA, ...headers } }, (res) => {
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
        return resolve(open(next, headers, timeout, headerTimeout, redirects + 1))
      }
      resolve({ req, res })
    })
    req.setTimeout(timeout, () => req.destroy(new Error('таймаут соединения')))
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
export async function streamToResponse(url, file, res, { timeout = 30000, headerTimeout = 3000, onFirstByte } = {}) {
  const { req, res: up } = await open(url, { Range: 'bytes=0-' }, timeout, headerTimeout)
  const code = up.statusCode || 0
  if (code !== 200 && code !== 206) {
    up.resume()
    req.destroy()
    throw new Error('CDN ответил ' + code)
  }
  const cr = /^bytes\s+(\d+)-(\d+)\/(\d+)$/i.exec(String(up.headers['content-range'] || ''))
  const total = cr ? Number(cr[3]) : Number(up.headers['content-length'] || 0)
  if (!total) {
    up.resume()
    req.destroy()
    throw new Error('CDN не отдал размер')
  }

  // Заголовки уходят сразу: браузер начнёт читать, как только придут первые байты.
  res.writeHead(206, {
    'Content-Type': 'audio/mp4',
    'Accept-Ranges': 'bytes',
    'Content-Range': `bytes 0-${total - 1}/${total}`,
    'Content-Length': String(total),
    'Cache-Control': 'no-store',
  })
  // Клиент получает управление (и начинает играть) с этого момента, а не с
  // первого чанка: без заголовков <audio> даже не начнёт запрос. Поэтому
  // задержка до заголовков CDN — главная часть «тишины перед первым звуком».
  if (onFirstByte) { try { onFirstByte() } catch { /* диагностика не критична */ } }

  const fh = await fs.promises.open(file, 'w')
  let pos = 0
  let clientGone = false
  res.on('close', () => { clientGone = true })

  try {
    for await (const chunk of up) {
      await fh.write(chunk, 0, chunk.length, pos)
      pos += chunk.length
      if (!clientGone && !res.writableEnded) {
        // При переполнении буфера ждём слива: иначе память улетает на медленном клиенте.
        if (!res.write(chunk)) {
          await new Promise((resolve) => {
            res.once('drain', resolve)
            res.once('close', resolve)
          })
        }
      }
    }
    if (!clientGone && !res.writableEnded) res.end()
    return { bytes: pos, total, complete: pos >= total }
  } finally {
    await fh.close()
    try { req.destroy() } catch { /* уже закрыт */ }
  }
}
