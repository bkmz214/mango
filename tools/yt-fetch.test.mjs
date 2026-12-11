// Тесты параллельной докачки. Сеть не нужна: поднимаем локальный сервер,
// который умеет (или не умеет) Range — ровно как googlevideo и как CDN без Range.
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseContentRange, probeSize, parallelFetch } from './yt-fetch.mjs'

const BODY = Buffer.alloc(3 * 1024 * 1024)
for (let i = 0; i < BODY.length; i++) BODY[i] = i % 251

function serve(body, { ranges = true, hang = false } = {}) {
  const server = http.createServer((req, res) => {
    if (hang) return
    const range = req.headers.range
    if (ranges && range) {
      const m = /^bytes=(\d+)-(\d*)$/.exec(range)
      const start = Number(m[1])
      const end = m[2] === '' ? body.length - 1 : Math.min(Number(m[2]), body.length - 1)
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${body.length}`,
        'Content-Length': end - start + 1,
      })
      return res.end(body.subarray(start, end + 1))
    }
    res.writeHead(200, { 'Content-Length': body.length })
    res.end(body)
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)))
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-fetch-'))
const out = (name) => path.join(tmp, name)

test('parseContentRange разбирает обычный заголовок', () => {
  assert.deepEqual(parseContentRange('bytes 0-1023/4096'), { start: 0, end: 1023, total: 4096 })
})

test('parseContentRange не падает на мусоре и звёздочке', () => {
  assert.equal(parseContentRange(''), null)
  assert.equal(parseContentRange('items 0-1/2'), null)
  assert.deepEqual(parseContentRange('bytes 0-0/*'), { start: 0, end: 0, total: 0 })
})

test('probeSize берёт размер из Content-Range', async () => {
  const s = await serve(BODY)
  const size = await probeSize(`http://127.0.0.1:${s.address().port}/a`)
  assert.equal(size, BODY.length)
  s.close()
})

test('probeSize возвращает 0, если сервер не умеет Range', async () => {
  const s = await serve(BODY, { ranges: false })
  const size = await probeSize(`http://127.0.0.1:${s.address().port}/a`)
  assert.equal(size, 0)
  s.close()
})

test('параллельная докачка пишет те же байты, что и оригинал', async () => {
  const s = await serve(BODY)
  const file = out('par.bin')
  const r = await parallelFetch(`http://127.0.0.1:${s.address().port}/a`, file, { parallel: 4 })
  assert.equal(r.parallel, 4)
  assert.equal(r.bytes, BODY.length)
  assert.ok(fs.readFileSync(file).equals(BODY), 'содержимое файла не совпало')
  s.close()
})

test('без Range качает одним потоком и не теряет данные', async () => {
  const s = await serve(BODY, { ranges: false })
  const file = out('single.bin')
  const r = await parallelFetch(`http://127.0.0.1:${s.address().port}/a`, file, { parallel: 4 })
  assert.equal(r.parallel, 1)
  assert.equal(r.bytes, BODY.length)
  assert.ok(fs.readFileSync(file).equals(BODY))
  s.close()
})

test('мелкий файл не дробится на куски', async () => {
  const small = Buffer.from('x'.repeat(64 * 1024))
  const s = await serve(small)
  const r = await parallelFetch(`http://127.0.0.1:${s.address().port}/a`, out('small.bin'), { parallel: 4 })
  assert.equal(r.parallel, 1)
  assert.equal(r.bytes, small.length)
  s.close()
})

test('обрыв соединения — ошибка, а не молчаливо короткий файл', async () => {
  const s = await serve(BODY, { hang: true })
  await assert.rejects(parallelFetch(`http://127.0.0.1:${s.address().port}/a`, out('bad.bin'), { parallel: 2, timeout: 300 }))
  s.close()
})

test('после сбоя недокачанный файл убран, а не выдан за готовый', async () => {
  // Обрывок в 2 МБ от 3 МБ проходит проверку размера (порог 32 КБ), поэтому
  // без удаления он считался бы готовым треком и играл бы обрезанным навсегда.
  const s = await serve(BODY, { hang: true })
  const file = out('partial.bin')
  fs.writeFileSync(file, Buffer.alloc(2 * 1024 * 1024)) // как будто уже качали
  await assert.rejects(parallelFetch(`http://127.0.0.1:${s.address().port}/a`, file, { parallel: 2, timeout: 300, retries: 0 }))
  assert.equal(fs.existsSync(file), false, 'обрывок остался на диске — его примут за готовый трек')
  s.close()
})


// --- Плохая нода: детект и переезд (чат №25, шаг 1) ---

// Сервер, у которого первые slowFirst Range-запросов отдают по 1 КБ раз в 100 мс
// (нода ~10 КБ/с), а дальше — на полной скорости. Probe (bytes=0-0) всегда быстрый:
// иначе размер файла не узнать и тест проверит не то.
function serveFlaky(body, { slowFirst = 0, chunk = 1024, every = 100 } = {}) {
  let served = 0
  const server = http.createServer((req, res) => {
    res.on('error', () => {})
    const range = req.headers.range || ''
    const m = /^bytes=(\d+)-(\d*)$/.exec(range)
    const start = m ? Number(m[1]) : 0
    const end = m && m[2] !== '' ? Math.min(Number(m[2]), body.length - 1) : body.length - 1
    const isProbe = range === 'bytes=0-0'
    const slow = !isProbe && served < slowFirst
    if (!isProbe) served++
    res.writeHead(206, {
      'Content-Range': 'bytes ' + start + '-' + end + '/' + body.length,
      'Content-Length': end - start + 1,
    })
    if (!slow) return res.end(body.subarray(start, end + 1))
    let pos = start
    const timer = setInterval(() => {
      if (pos > end) { clearInterval(timer); return res.end() }
      res.write(body.subarray(pos, Math.min(pos + chunk, end + 1)))
      pos += chunk
    }, every)
    res.on('close', () => clearInterval(timer))
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)))
}

test('медленная нода: обрыв и переезд на вторую попытку', async () => {
  const s = await serveFlaky(BODY, { slowFirst: 6 })
  const file = out('slow.bin')
  const r = await parallelFetch(`http://127.0.0.1:${s.address().port}/a`, file, {
    parallel: 8, stallMs: 500, minBytes: 300 * 1024, headerMs: 2000,
  })
  assert.equal(r.restarts, 1, 'переподключения не было')
  assert.equal(r.bytes, BODY.length)
  assert.ok(fs.readFileSync(file).equals(BODY), 'после переезда файл побился')
  s.close()
})

test('медленный весь канал: последняя попытка докачивает без сторожа', async () => {
  // Нода медленная и в первый, и во второй раз. Рвать соединение снова
  // бессмысленно: лучше докачать, чем не сыграть вовсе.
  const body = Buffer.alloc(400 * 1024)
  for (let i = 0; i < body.length; i++) body[i] = i % 251
  const s = await serveFlaky(body, { slowFirst: 99, chunk: 1024, every: 10 })
  const file = out('slow2.bin')
  const r = await parallelFetch(`http://127.0.0.1:${s.address().port}/a`, file, {
    parallel: 8, stallMs: 300, minBytes: 60 * 1024, headerMs: 2000,
  })
  assert.equal(r.restarts, 1)
  assert.equal(r.bytes, body.length)
  assert.ok(fs.readFileSync(file).equals(body), 'медленная докачка побила файл')
  s.close()
})

test('молчащая нода: отказ по сроку заголовков, а не по 30-секундному таймауту', async () => {
  const s = await serve(BODY, { hang: true })
  const t = Date.now()
  await assert.rejects(
    parallelFetch(`http://127.0.0.1:${s.address().port}/a`, out('hang.bin'), {
      parallel: 4, headerMs: 300, retries: 0,
    }),
    (e) => e.code === 'ENOHEADERS',
  )
  const ms = Date.now() - t
  assert.ok(ms < 2000, 'ждали ' + ms + ' мс вместо ~300')
  s.close()
})

test('быстрая нода: сторож не срабатывает, переподключений ноль', async () => {
  const s = await serve(BODY)
  const r = await parallelFetch(`http://127.0.0.1:${s.address().port}/a`, out('fast.bin'), { parallel: 8 })
  assert.equal(r.restarts, 0)
  assert.equal(r.bytes, BODY.length)
  s.close()
})

test('мелкий файл не судится по порогу скорости', async () => {
  const small = Buffer.alloc(100 * 1024)
  const s = await serve(small)
  const r = await parallelFetch(`http://127.0.0.1:${s.address().port}/a`, out('tiny.bin'), { parallel: 8, minBytes: 500 * 1024, stallMs: 1 })
  assert.equal(r.restarts, 0)
  assert.equal(r.bytes, small.length)
  s.close()
})

test('retries: 0 — без переезда, ошибка сразу наружу (контракт хаба)', async () => {
  // Хаб сам переезжает на другую ноду: просит новую ссылку у экстрактора.
  // Повтор по той же ссылке пришёл бы на тот же rr-хост, поэтому модуль
  // в этом режиме обязан упасть сразу и не тратить ещё 2 секунды.
  const s = await serveFlaky(BODY, { slowFirst: 99 })
  const t = Date.now()
  await assert.rejects(
    parallelFetch(`http://127.0.0.1:${s.address().port}/a`, out('noretry.bin'), {
      parallel: 8, stallMs: 400, minBytes: 300 * 1024, headerMs: 2000, retries: 0,
    }),
    (e) => e.code === 'ESLOWNODE',
  )
  const ms = Date.now() - t
  assert.ok(ms < 3000, 'ждали ' + ms + ' мс, а должны были упасть сразу')
  s.close()
})

test('403 от CDN — отдельный код EBADLINK, чтобы хаб переизвлёк ссылку', async () => {
  // Замер 2026-12-11: googlevideo отдаёт 403 на свежеизвлечённую ссылку
  // (протухла или выдана не тем клиентом). Повтор по той же ссылке бесполезен,
  // но и медленный yt-dlp не нужен: хаб умеет попросить новую за ~1.5 с.
  // Для этого отказ должен отличаться от обычной ошибки кодом.
  const s = await new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      res.writeHead(403, { 'Content-Type': 'text/plain' })
      res.end('Forbidden')
    })
    server.listen(0, '127.0.0.1', () => resolve(server))
  })
  await assert.rejects(
    parallelFetch(`http://127.0.0.1:${s.address().port}/a`, out('forbidden.bin'), { parallel: 4, retries: 0 }),
    (e) => e.code === 'EBADLINK',
  )
  s.close()
})

// Чистка — последним тестом: иначе новые тесты пишут в уже удалённую папку.
test('после тестов временная папка убирается', () => {
  fs.rmSync(tmp, { recursive: true, force: true })
  assert.equal(fs.existsSync(tmp), false)
})
