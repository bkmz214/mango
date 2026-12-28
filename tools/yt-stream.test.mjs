// Тесты прогрессивной отдачи: клиент должен получать байты ДО того, как
// загрузка закончится, и файл на диске — совпадать с источником.
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { streamToResponse } from './yt-stream.mjs'

const BODY = Buffer.alloc(2 * 1024 * 1024)
for (let i = 0; i < BODY.length; i++) BODY[i] = (i * 7) % 251

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-stream-'))
const out = (n) => path.join(tmp, n)

test('headers without audio do not commit playback or block fallback until the body timeout', async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Length': 32 })
    res.flushHeaders()
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const response = fakeRes()
  let started = false
  try {
    await assert.rejects(streamToResponse(`http://127.0.0.1:${server.address().port}`, out('no-body'), response, {
      timeout: 500, headerTimeout: 60, onFirstByte: () => { started = true },
    }), { code: 'ESLOWNODE' })
    assert.equal(started, false)
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
})

// Медленный сервер: отдаёт файл кусками по 64 КБ с паузой, чтобы было видно,
// приходят ли данные клиенту раньше окончания загрузки.
function serve({ chunk = 64 * 1024, delay = 15, ranges = true, failStatus = 0 } = {}) {
  const server = http.createServer(async (req, res) => {
    if (failStatus) { res.writeHead(failStatus); return res.end('no') }
    const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '')
    const start = m ? Number(m[1]) : 0
    const end = m && m[2] ? Math.min(Number(m[2]), BODY.length - 1) : BODY.length - 1
    if (ranges) {
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${BODY.length}`,
        'Content-Length': end - start + 1,
      })
    } else {
      res.writeHead(200, { 'Content-Length': BODY.length })
    }
    for (let p = start; p <= end; p += chunk) {
      res.write(BODY.subarray(p, Math.min(p + chunk, end + 1)))
      await new Promise((r) => setTimeout(r, delay))
    }
    res.end()
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)))
}

// Фальшивый ответ клиента: считает байты и запоминает момент первого байта.
function fakeRes() {
  const chunks = []
  const listeners = {}
  return {
    chunks,
    headers: null,
    ended: false,
    writableEnded: false,
    firstAt: 0,
    startedAt: 0,
    writeHead(code, headers) { this.status = code; this.headers = headers },
    write(b) { if (!this.firstAt) this.firstAt = Date.now(); chunks.push(Buffer.from(b)); return true },
    end() { this.ended = true; this.writableEnded = true },
    on(ev, fn) { (listeners[ev] ||= []).push(fn) },
    once(ev, fn) { (listeners[ev] ||= []).push(fn) },
    emit(ev) { for (const fn of listeners[ev] || []) fn() },
  }
}

test('клиент получает первые байты, не дожидаясь конца загрузки', async () => {
  const s = await serve()
  const res = fakeRes()
  res.startedAt = Date.now()
  const p = streamToResponse(`http://127.0.0.1:${s.address().port}/a`, out('progressive.m4a'), res)
  // 300 мс — это меньше половины загрузки (32 куска * 15 мс)
  await new Promise((r) => setTimeout(r, 300))
  assert.ok(res.chunks.length > 0, 'клиент ничего не получил за 300 мс')
  assert.ok(!res.ended, 'загрузка успела закончиться — тест ничего не проверяет')
  const r = await p
  assert.equal(r.complete, true)
  assert.equal(r.bytes, BODY.length)
  assert.equal(res.status, 206)
  assert.equal(res.headers['Content-Length'], String(BODY.length))
  assert.match(res.headers['Content-Range'], /^bytes 0-\d+\/\d+$/)
  s.close()
})

test('файл на диске совпадает с источником', async () => {
  const s = await serve({ delay: 0 })
  const file = out('exact.m4a')
  const res = fakeRes()
  await streamToResponse(`http://127.0.0.1:${s.address().port}/a`, file, res)
  assert.ok(fs.readFileSync(file).equals(BODY))
  s.close()
})

test('если клиент ушёл, загрузка продолжается и файл целый', async () => {
  const s = await serve({ delay: 0 })
  const file = out('abandoned.m4a')
  const res = fakeRes()
  res.on('close', () => {})
  const p = streamToResponse(`http://127.0.0.1:${s.address().port}/a`, file, res)
  await new Promise((r) => setTimeout(r, 20))
  res.emit('close') // клиент отключился
  const r = await p
  assert.equal(r.complete, true)
  assert.ok(fs.readFileSync(file).equals(BODY), 'файл недокачался после ухода клиента')
  s.close()
})

test('ошибка CDN — исключение до отправки заголовков', async () => {
  const s = await serve({ failStatus: 403 })
  const res = fakeRes()
  await assert.rejects(streamToResponse(`http://127.0.0.1:${s.address().port}/a`, out('bad.m4a'), res))
  assert.equal(res.headers, null, 'заголовки успели уйти при ошибке')
  s.close()
})

test('редирект от CDN проходится, а не считается ошибкой', async () => {
  // Замер 2026-12-12: googlevideo иногда отвечает 302 на другую ноду. Без этой
  // ветки весь прогрессивный путь падал с «CDN ответил 302», и трек уезжал в
  // медленный yt-dlp: 13 с вместо 3. В yt-fetch.mjs редирект обрабатывался
  // с самого начала, а здесь ветки не было.
  const target = await serve({ delay: 0 })
  const redirect = http.createServer((req, res) => {
    res.writeHead(302, { Location: 'http://127.0.0.1:' + target.address().port + '/a' })
    res.end()
  })
  await new Promise((r) => redirect.listen(0, '127.0.0.1', r))

  const file = out('redirect.m4a')
  const res = fakeRes()
  const r = await streamToResponse(`http://127.0.0.1:${redirect.address().port}/a`, file, res)
  assert.equal(r.total, BODY.length, 'размер должен прийти с конечного хоста')
  assert.equal(res.status, 206)
  assert.ok(fs.readFileSync(file).equals(BODY), 'после редиректа файл побился')
  redirect.close()
  target.close()
})

test('сервер без Range тоже работает', async () => {
  const s = await serve({ ranges: false, delay: 0 })
  const file = out('norange.m4a')
  const res = fakeRes()
  const r = await streamToResponse(`http://127.0.0.1:${s.address().port}/a`, file, res)
  assert.equal(r.complete, true)
  assert.ok(fs.readFileSync(file).equals(BODY))
  s.close()
  fs.rmSync(tmp, { recursive: true, force: true })
})
