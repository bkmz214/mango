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

test('после тестов временная папка убирается', () => {
  fs.rmSync(tmp, { recursive: true, force: true })
  assert.equal(fs.existsSync(tmp), false)
})
