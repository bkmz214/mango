import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { PassThrough } from 'node:stream'
import { once } from 'node:events'
import { parallelFetch } from './yt-fetch.mjs'
import { streamToResponse } from './yt-stream.mjs'
import { WarmBackoff } from './yt-warm-backoff.mjs'

const HUB_SRC = fs.readFileSync(new URL('./hub-server.mjs', import.meta.url), 'utf8')

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-cdn-'))
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* уже удалено */ } })
  return dir
}

async function serve(t, body, extraHandler) {
  const seen = []
  let active = 0
  let maxActive = 0
  const server = http.createServer((req, res) => {
    active++
    maxActive = Math.max(maxActive, active)
    res.on('finish', () => { active-- })
    res.on('close', () => { if (!res.writableEnded) active-- })
    const m = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range || '')
    seen.push({ range: req.headers.range || '', ua: req.headers['user-agent'] || '' })
    if (!m) return res.writeHead(200, { 'Content-Length': body.length }).end(body)
    const lo = Number(m[1])
    const hi = Math.min(Number(m[2]), body.length - 1)
    const part = body.subarray(lo, hi + 1)
    const send = () => {
      if (res.destroyed) return
      res.writeHead(206, { 'Content-Range': `bytes ${lo}-${hi}/${body.length}`, 'Content-Length': part.length })
      res.end(part)
    }
    if (extraHandler) extraHandler(req, res, send, lo)
    else send()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.close(); server.closeAllConnections() })
  return { url: `http://127.0.0.1:${server.address().port}/a`, seen, get maxActive() { return maxActive } }
}

test('parallelFetch: передаёт User-Agent клиента во все запросы и стартует адаптивно (не больше 4 потоков)', async (t) => {
  const body = Buffer.alloc(6 * 1024 * 1024, 42)
  for (let i = 0; i < body.length; i += 4096) body.writeUInt32LE(i & 0xffff, i)
  const s = await serve(t, body, (req, res, send) => setTimeout(send, 25))
  const file = path.join(tmpDir(t), 'track.m4a')
  const r = await parallelFetch(s.url, file, { headers: { 'User-Agent': 'VisionOS-Client/1.0', 'Accept': '*/*' }, retries: 0 })
  assert.equal(r.bytes, body.length)
  assert.ok(r.parallel <= 4, 'потоков не больше 4: ' + r.parallel)
  assert.ok(s.maxActive >= 2 && s.maxActive <= 4, 'одновременно от 2 до 4 запросов, получили ' + s.maxActive)
  assert.ok(s.seen.length >= 3, 'была проба и несколько Range')
  for (const x of s.seen) {
    assert.equal(x.ua, 'VisionOS-Client/1.0', 'UA клиента, а не дефолтный Windows UA')
    assert.match(x.range, /^bytes=\d+-\d+$/)
  }
  assert.ok(fs.readFileSync(file).equals(body))
})

test('streamToResponse: ограниченные чанки на файле >8 МБ и UA клиента из http_headers', async (t) => {
  const size = 9 * 1024 * 1024 + 123
  const body = Buffer.alloc(size)
  for (let i = 0; i < size; i += 997) body[i] = i % 251
  const s = await serve(t, body)
  const file = path.join(tmpDir(t), 'big.m4a')
  const sink = new PassThrough()
  const chunks = []
  sink.on('data', (c) => chunks.push(c))
  sink.writeHead = () => {}
  const r = await streamToResponse(s.url, file, sink, { headers: { 'User-Agent': 'VisionOS-Client/1.0' } })
  assert.equal(r.complete, true)
  assert.ok(s.seen.length >= 5, 'минимум 5 чанков по 2 МБ, получили ' + s.seen.length)
  for (const x of s.seen) {
    assert.equal(x.ua, 'VisionOS-Client/1.0')
    const m = /^bytes=(\d+)-(\d+)$/.exec(x.range)
    assert.ok(m, 'нет открытого Range bytes=N-: ' + x.range)
    assert.ok(Number(m[2]) - Number(m[1]) + 1 <= 2 * 1024 * 1024)
  }
  assert.ok(Buffer.concat(chunks).equals(body), 'отданные плееру байты совпадают')
  assert.ok(fs.readFileSync(file).equals(body), 'файл в кэше совпадает')
})

function makeYtDownloadVm({ ytExtractUrl, parallelFetch: pf, ytDownloadViaYtdlp, env = {} }) {
  const fnSrc = HUB_SRC.match(/^function ytDownload\([^]*?^}/m)[0]
  const helpers = ['ytDirectKey', 'rememberUrl', 'ytFormat'].map((name) => HUB_SRC.match(new RegExp('^function ' + name + '\\([^]*?^}', 'm'))[0]).join('\n')
  const ctx = {
    process: { env: { YT_403_PAUSE_MS: '1', ...env } },
    setTimeout, clearTimeout,
    console: { log() {} },
    ytUrlCache: new Map(),
    ytSearchSrc: new Map(),
    YT_FETCH_PARALLEL: 4,
    YT_403_PAUSE_MS: 1,
    withFallback: (artist, title, run) => new Promise((resolve, reject) => run('R708rOwuHSI', (e, x) => e ? reject(e) : resolve(x), false)),
    ytExtractUrl,
    parallelFetch: pf,
    ytWebmReserve: async () => { throw new Error('no webm') },
    ytDownloadViaYtdlp: ytDownloadViaYtdlp || ((_a, _b, _c, done) => done(new Error('ytdlp failed'))),
    fs,
    path,
    evictYtCache() {},
    measureLoudness: async () => null,
    C: { paths: { ffmpeg: '' } },
    RESOLVE_VERSION: 1,
    NO_MATCH: 'no-match',
  }
  return { fn: vm.runInNewContext(helpers + '\n' + fnSrc + '\nytDownload', ctx), ctx }
}

test('ytDownload: при 403 меняет player_client (visionos следующим), короткая пауза и заголовки нового клиента', async () => {
  const clients = []
  const pfUa = []
  let attempts = 0
  const { fn } = makeYtDownloadVm({
    ytExtractUrl: async (id, fmt, prio, videoId, queue, deadline, client) => {
      clients.push(client || 'default')
      return { url: 'https://cdn.example/' + (client || 'default'), ext: 'm4a', headers: { 'User-Agent': 'UA-' + (client || 'default') } }
    },
    parallelFetch: async (url, out, opts) => {
      attempts++
      pfUa.push(opts.headers?.['User-Agent'])
      if (attempts === 1) throw Object.assign(new Error('CDN ответил 403'), { code: 'EBADLINK', httpStatus: 403 })
      fs.writeFileSync(out, 'audio')
      return { bytes: 5, parallel: 1, restarts: 0 }
    },
  })
  const file = path.join(os.tmpdir(), 'yt-rot-' + process.pid + '-' + Date.now() + '.m4a')
  try {
    const got = await fn('Artist', 'Song', file, 'high', 1, null, null, 'R708rOwuHSI')
    assert.equal(got, file)
    assert.deepEqual(clients, ['default', 'visionos'], 'после 403 перешли на visionos')
    assert.deepEqual(pfUa, ['UA-default', 'UA-visionos'])
  } finally {
    try { fs.rmSync(file, { force: true }); fs.rmSync(file + '.json', { force: true }) } catch { /* чистим */ }
  }
})

test('ytDownload: у резерва yt-dlp свой бюджет ≥10 с, даже когда прямой путь исчерпал свой лимит', async () => {
  let ytdlpDeadline = 0
  const before = Date.now()
  const { fn } = makeYtDownloadVm({
    env: { YT_AUDIO_BUDGET: '25000', YT_DIRECT_BUDGET: '40', YT_YTDLP_BUDGET: '12000' },
    ytExtractUrl: async () => ({ url: 'https://cdn.example/a', ext: 'm4a', headers: { 'User-Agent': 'UA1' } }),
    parallelFetch: async () => {
      await new Promise((r) => setTimeout(r, 60))
      throw Object.assign(new Error('CDN timeout'), { code: 'ESLOWNODE' })
    },
    ytDownloadViaYtdlp: (id, out, q, done, prio, trace, alt, deadline) => {
      ytdlpDeadline = deadline
      fs.writeFileSync(out, 'cli')
      done(null)
    },
  })
  const file = path.join(os.tmpdir(), 'yt-res-' + process.pid + '-' + Date.now() + '.m4a')
  try {
    await fn('Artist', 'Song', file, 'high', 1, null, null, 'R708rOwuHSI')
    assert.ok(ytdlpDeadline >= before + 11000, 'резерв получил ≥11 с от своего запуска, а не истёкший expires: ' + (ytdlpDeadline - before))
  } finally {
    try { fs.rmSync(file, { force: true }); fs.rmSync(file + '.json', { force: true }) } catch { /* чистим */ }
  }
})

test('WarmBackoff: 10 с → 20 с → 40 с, потолок 120 с и сброс при успехе', () => {
  let now = 1000
  const b = new WarmBackoff({ baseMs: 10000, maxMs: 120000, now: () => now })
  assert.equal(b.blocked(), false)
  for (const [expected, reason] of [[10000, '403'], [20000, '503'], [40000, 'ESLOWNODE'], [80000, '403'], [120000, '403'], [120000, '403']]) {
    const st = b.recordFailure(new Error('HTTP Error ' + reason))
    assert.equal(st.pauseMs, expected)
    assert.equal(b.blocked(), true)
    assert.equal(b.remaining(), expected)
  }
  now += 120000
  assert.equal(b.blocked(), false)
  assert.equal(b.remaining(), 0)
  assert.equal(b.recordSuccess(), true)
  assert.equal(b.failures, 0)
})
