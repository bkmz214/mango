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

for (const started of [false, true]) test(`зависший Range: срок запуска не рвёт начатое воспроизведение (${started})`, async t => {
  const s = await serve(BODY, { hang: true })
  t.after(() => s.close())
  const file = out('warm-' + started)
  s.on('request', (req, res) => {
    const probe = req.headers.range === 'bytes=0-0'
    res.writeHead(206, { 'Content-Range': `bytes 0-${probe ? 0 : 65535}/65536` })
    if (probe) return res.end(BODY.subarray(0, 1))
    res.write(BODY.subarray(0, 128))
    setTimeout(() => res.end(BODY.subarray(128, 65536)), 350)
  })
  const result = parallelFetch(`http://127.0.0.1:${s.address().port}/a`, file, {
    deadline: Date.now() + 150, started: () => started, retries: 0, stallMs: 0,
  })
  if (started) assert.equal((await result).bytes, 65536)
  else {
    await assert.rejects(result, { code: 'YT_QUEUE_EXPIRED' })
    assert.equal(fs.existsSync(file), false)
  }
})

for (const status of [403, 503]) test(`HTTP ${status} на пробе: не повторять заведомо отвергнутую ссылку`, async t => {
  const s = await serve(BODY, { hang: true })
  t.after(() => s.close())
  let count = 0
  s.on('request', (_, res) => { count++; res.writeHead(status); res.end() })
  await assert.rejects(parallelFetch(`http://127.0.0.1:${s.address().port}/a`,out('denied'+status),{
    failFastProbe:true, retries:0,
  }), { code:status === 403 ? 'EBADLINK' : 'ESLOWNODE' })
  assert.equal(count,1)
})

test('сброс при проверке размера требует новой ссылки, а не перехода на поток', async t => {
  const s = await serve(BODY, { hang: true })
  t.after(() => s.close())
  s.on('request', req => req.socket.destroy())
  await assert.rejects(probeSize(`http://127.0.0.1:${s.address().port}/a`, { failFast: true }), { code: 'ESLOWNODE' })
})

test('два сброса диапазона: Hub получает сигнал обновить ссылку, обрывка нет', async t => {
  const s = await serve(BODY, { hang: true })
  t.after(() => s.close())
  let attempts = 0
  s.on('request', (req, res) => {
    if (req.headers.range === 'bytes=0-0') {
      res.writeHead(206, { 'Content-Range': `bytes 0-0/${BODY.length}` })
      return res.end(BODY.subarray(0, 1))
    }
    attempts++
    req.socket.destroy()
  })
  const file = out('reset-twice')
  await assert.rejects(parallelFetch(`http://127.0.0.1:${s.address().port}/a`, file, {
    parallel: 1, retries: 0, failFastProbe: true,
  }), { code: 'ESLOWNODE' })
  assert.equal(attempts, 2)
  assert.equal(fs.existsSync(file), false)
})

test('после обрыва докачивается только остаток диапазона', async t => {
  const s = await serve(BODY, { hang: true })
  t.after(() => s.close())
  const requests = []
  const mid = BODY.length / 2
  s.on('request', (req, res) => {
    const [start, end] = req.headers.range.slice(6).split('-').map(Number)
    requests.push([start, end])
    res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${BODY.length}`, 'Content-Length': end - start + 1 })
    if (start === 0 && end === mid - 1) {
      res.write(BODY.subarray(0, 4096))
      return setTimeout(() => res.destroy(), 40)
    }
    res.end(BODY.subarray(start, end + 1))
  })
  const file = out('resume')
  const prefixes = []
  await parallelFetch(`http://127.0.0.1:${s.address().port}/a`, file, { parallel: 2, retries: 0, onPrefix: n => prefixes.push(n) })
  assert.deepEqual(requests.sort((a, b) => a[0] - b[0]), [[0, 0], [0, mid - 1], [4096, mid - 1], [mid, BODY.length - 1]])
  assert.equal(prefixes.at(-1), BODY.length)
  assert.ok(fs.readFileSync(file).equals(BODY))
})

for (const mode of ['reset', 'short', 'unknown', 'wrong-total']) {
  test(`возобновление без повторной передачи префикса: ${mode}`, async t => {
    const s = await serve(BODY, { hang: true })
    t.after(() => s.close())
    const starts = []
    const body = BODY.subarray(0, 16384)
    s.on('request', (req, res) => {
      const [start, end] = req.headers.range.slice(6).split('-').map(Number)
      if (req.headers.range === 'bytes=0-0') {
        if (mode === 'unknown' || mode === 'wrong-total') return res.writeHead(200).end()
        return res.writeHead(206, {'Content-Range':`bytes 0-0/${body.length}`}).end(body.subarray(0, 1))
      }
      starts.push(start)
      const stop = starts.length <= 2 ? start + 4096 : body.length
      const total = mode === 'wrong-total' && start ? body.length + 1 : body.length
      const last = mode === 'reset' ? end : stop - 1
      res.writeHead(206, {'Content-Range':`bytes ${start}-${last}/${total}`, 'Content-Length':last + 1 - start})
      res.write(body.subarray(start, stop))
      if (mode === 'reset' && stop < total) return setTimeout(() => res.destroy(), 40)
      res.end()
    })
    const file = out('tail-' + mode)
    const run = parallelFetch(`http://127.0.0.1:${s.address().port}/a`, file, { retries: 0 })
    if (mode === 'wrong-total') {
      await assert.rejects(run, /диапазон/)
      assert.equal(fs.existsSync(file), false)
      return
    }
    const result = await run
    assert.equal(result.bytes, body.length)
    assert.deepEqual(starts, [0, 4096, 8192])
    assert.deepEqual(fs.readFileSync(file), body)
  })
}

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

test('ранний поток: хвост не открывает дыру, начало доступно до середины', async () => {
  const part = BODY.length / 3
  const requests = []
  const prefixes = []
  const waiting = new Map()
  let written = 0
  const s = http.createServer((req, res) => {
    const [, lo, hi] = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range).map(Number)
    requests.push(req.headers.range)
    const send = () => {
      res.writeHead(206, { 'Content-Range': `bytes ${lo}-${hi}/${BODY.length}` })
      res.end(BODY.subarray(lo, hi + 1))
    }
    if (hi === 0 || lo === 2 * part || (lo === 0 ? written >= part : written >= 2 * part)) send()
    else waiting.set(lo, send)
  })
  await new Promise(resolve => s.listen(0, '127.0.0.1', resolve))
  const file = out('warm-prefix.bin')
  try {
    await parallelFetch(`http://127.0.0.1:${s.address().port}/a`, file, {
      parallel: 3, retries: 0, timeout: 3000,
      onProgress(n) {
        written = n
        if (n === part) waiting.get(0)?.()
        if (n === 2 * part) waiting.get(part)?.()
      },
      onPrefix(end, size) {
        assert.equal(size, BODY.length)
        if (end > 0) prefixes.push(end)
        if (end === part) assert.deepEqual(fs.readFileSync(file).subarray(0, part), BODY.subarray(0, part))
      },
    })
    assert.equal(requests.length, 4) // probe и три непересекающихся Range
    assert.ok(prefixes.includes(part), 'начало должно открыться до записи середины')
    assert.equal(prefixes.at(-1), BODY.length)
    assert.deepEqual(fs.readFileSync(file), BODY)
  } finally {
    s.close()
    s.closeAllConnections()
  }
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
// Причина: в журнале Hub был TimeoutNegativeWarning (-741 мс) и мгновенные повторы
// после исчерпания бюджета старта: probeSize не смотрел на deadline, а downloadOnce
// передавал отрицательный остаток в setTimeout и запускал ещё одну попытку.
test('срок запуска истёк во время проверки размера: скачивание не стартует, отрицательного таймаута нет', async t => {
  let mainHits = 0
  const warnings = []
  const onWarning = (w) => { if (w.name === 'TimeoutNegativeWarning') warnings.push(w.message) }
  process.on('warning', onWarning)
  t.after(() => process.off('warning', onWarning))
  const s = await new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      if (req.headers.range === 'bytes=0-0') {
        return setTimeout(() => {
          res.writeHead(206, { 'Content-Range': `bytes 0-0/${BODY.length}`, 'Content-Length': 1 })
          res.end(BODY.subarray(0, 1))
        }, 220)
      }
      mainHits++
      res.writeHead(200, { 'Content-Length': BODY.length })
      res.end(BODY)
    })
    server.listen(0, '127.0.0.1', () => resolve(server))
  })
  t.after(() => { s.closeAllConnections?.(); s.close() })
  const file = out('expired-in-probe.bin')
  await assert.rejects(parallelFetch(`http://127.0.0.1:${s.address().port}/a`, file, {
    parallel: 1, retries: 2, stallMs: 0, deadline: Date.now() + 60, started: () => false,
  }), (e) => e.code === 'YT_QUEUE_EXPIRED')
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(mainHits, 0, 'после истечения срока не должно быть запросов на скачивание')
  assert.equal(fs.existsSync(file), false, 'обрывок файла не должен оставаться на диске')
  assert.deepEqual(warnings, [], 'setTimeout не должен получать отрицательный остаток срока')
})

test('молчащая проба не висит дольше остатка срока запуска deadline', async t => {
  const s = await new Promise((resolve) => {
    const server = http.createServer(() => {})
    server.listen(0, '127.0.0.1', () => resolve(server))
  })
  t.after(() => { s.closeAllConnections?.(); s.close() })
  const file = out('silent-probe.bin')
  const t0 = Date.now()
  await assert.rejects(parallelFetch(`http://127.0.0.1:${s.address().port}/a`, file, {
    parallel: 1, retries: 2, stallMs: 0, headerMs: 5000, timeout: 15000,
    deadline: Date.now() + 150, started: () => false,
  }), (e) => e.code === 'YT_QUEUE_EXPIRED')
  const elapsed = Date.now() - t0
  assert.ok(elapsed < 1200, `ожидание должно завершиться по deadline (~150 мс), а не через 5000 мс (факт: ${elapsed} мс)`)
  assert.equal(fs.existsSync(file), false)
})

test('уже стартовавший поток не гасится истёкшим сроком запуска после медленной пробы', async t => {
  const s = await new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      if (req.headers.range === 'bytes=0-0') {
        return setTimeout(() => {
          res.writeHead(206, { 'Content-Range': `bytes 0-0/65536`, 'Content-Length': 1 })
          res.end(BODY.subarray(0, 1))
        }, 120)
      }
      res.writeHead(206, { 'Content-Range': 'bytes 0-65535/65536', 'Content-Length': 65536 })
      res.end(BODY.subarray(0, 65536))
    })
    server.listen(0, '127.0.0.1', () => resolve(server))
  })
  t.after(() => { s.closeAllConnections?.(); s.close() })
  const r = await parallelFetch(`http://127.0.0.1:${s.address().port}/a`, out('already-started.bin'), {
    parallel: 1, retries: 0, stallMs: 0, deadline: Date.now() + 40, started: () => true,
  })
  assert.equal(r.bytes, 65536)
})


test('после тестов временная папка убирается', () => {
  fs.rmSync(tmp, { recursive: true, force: true })
  assert.equal(fs.existsSync(tmp), false)
})
