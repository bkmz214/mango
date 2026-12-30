import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, get } from 'node:http'
import { Readable } from 'node:stream'
import { runInNewContext } from 'node:vm'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'

const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(fn, label, ms = 8000) {
  const deadline = Date.now() + ms
  do { const value = await fn(); if (value) return value; await delay(50) } while (Date.now() < deadline)
  throw new Error(`Timed out: ${label}`)
}

function wav(hz, rate = 8000) {
  const samples = rate * 12
  const b = Buffer.alloc(44 + samples * 2)
  b.write('RIFF'); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28)
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34)
  b.write('data', 36); b.writeUInt32LE(samples * 2, 40)
  for (let i = 0; i < samples; i++) b.writeInt16LE(Math.round(2000 * Math.sin(2 * Math.PI * hz * i / rate)), 44 + i * 2)
  return b
}

const browser = process.env.MANGO_TEST_BROWSER
const manualFallback = process.env.MANGO_TEST_MANUAL_FALLBACK === '1'
const localFirst = manualFallback && process.env.MANGO_TEST_LOCAL_FIRST === '1'
const resumeMiss = manualFallback && process.env.MANGO_TEST_RESUME_SAME === 'miss'
const resumeReset = manualFallback && process.env.MANGO_TEST_RESUME_SAME === 'reset'
const resumeSame = manualFallback && (resumeMiss || resumeReset || process.env.MANGO_TEST_RESUME_SAME === '1')
const realReserve = process.env.MANGO_TEST_REAL_RESERVE
if (realReserve && !/^http:\/\/127\.0\.0\.1:\d+$/.test(realReserve)) throw Error('Expected isolated local Hub')
const webview = process.env.MANGO_TEST_WEBVIEW

const nativeResize = Boolean(webview && process.env.MANGO_TEST_NATIVE_VISUAL === 'resize')
for (const scenario of (process.env.MANGO_TEST_FIRST_WAVE === '1' ? ['first wave identity'] : realReserve ? ['catalog lookup'] : ['offline layout', 'proxy isolation', 'theme visuals', 'like queue', 'catalog lookup', 'error recovery', 'failed first track', 'silent first source', 'silent first source with ready replacement', 'local rapid next', 'local delayed refill', 'local cover fallback', 'local cold config', 'local retry', 'local MP3'])) test(`Mango: ${scenario}`, { skip: scenario === 'proxy isolation' ? !webview : scenario === 'local MP3' ? !webview || !process.env.MANGO_TEST_LOCAL_MP3 : !browser && !webview, timeout: 35000 }, async t => {
  const firstWave = scenario === 'first wave identity'
  const refineOwn = firstWave && process.env.MANGO_TEST_REFINE_OWN === '1'
  const allUnavailable = firstWave && process.env.MANGO_TEST_UNAVAILABLE === '1'
  const catalogPreparing = firstWave && process.env.MANGO_TEST_CATALOG_PREPARING === '1'
  const readyFirst = firstWave && process.env.MANGO_TEST_READY_FIRST === '1'
  const cancelFirst = readyFirst && process.env.MANGO_TEST_CANCEL_FIRST === '1'
  let preparationRequests = 0
  const firstLookups = []
  const firstRefills = []
  const fallbackAudio = []
  let firstRequestId
  const likeQueue = scenario === 'like queue'
  let seedRequests = 0
  const refill = scenario === 'local delayed refill'
  const local = scenario.startsWith('local ')
  const covers = scenario === 'local cover fallback'
  const cold = scenario === 'local cold config'
  let earlyStream = false
  const retry = scenario === 'local retry'
  let retryPhase = 0
  let stalledRetry = false
  let failedTrack
  const coverTrack = 'A'.repeat(22)
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg=='
  let delayedLocalTrack
  const recovery = scenario === 'error recovery'
  const silent = scenario.startsWith('silent first source')
  const readyReplacement = scenario.endsWith('ready replacement')
  let replacementProbed = false
  let replacementLookup = false
  const failedStart = silent || scenario === 'failed first track'
  const controlDist = readyReplacement && process.env.MANGO_TEST_CATALOG_CONTROL_DIST
  const fixtureDist = controlDist || process.env.MANGO_TEST_DIST
  const dist = fixtureDist ? pathToFileURL(resolve(fixtureDist) + '/') : new URL('../web/dist/', import.meta.url)
  const profile = await mkdtemp(join(webview ? resolve(import.meta.dirname, '../build') : tmpdir(), 'mango-audio-test-'))
  const tones = { A: wav(220), B: wav(330, resumeReset ? 48000 : 8000), C: wav(440), D: wav(550) }
  const mp3 = scenario === 'local MP3'
  if (mp3) tones.A = await readFile(process.env.MANGO_TEST_LOCAL_MP3)
  let requestedB = false, repliedB = false, releaseB
  const readyImmediately = manualFallback && process.env.MANGO_TEST_READY_RESERVE === '1'
  let mediaRequests = 0
  const resumeRequests = []
  let primarySocket, primaryDropped = false
  const localReset = manualFallback && process.env.MANGO_TEST_LOCAL_RESET === '1'
  let upstreamRequests = 0
  let serveReset
  if (localReset) {
    const hub = await readFile(new URL('./hub-server.mjs', import.meta.url), 'utf8')
    const picker = hub.slice(hub.indexOf('    const readySc = '), hub.indexOf('    const preparedSc = readySc()'))
    const start = hub.indexOf('function streamFile(res, req, file)')
    const send = hub.slice(start, hub.indexOf("\nif (url.pathname === '/sc-audio')", start))
    const recoveryStart = hub.indexOf('          // До заголовков: битый файл убираем')
    const recover = hub.slice(recoveryStart, hub.indexOf('\n        }', recoveryStart))
    serveReset = runInNewContext(`(req, res, e) => { ${picker} ${send} ${recover} }`, {
      fs: { existsSync: () => false, rmSync() {}, statSync: () => ({ size: tones.B.length }),
        createReadStream: (_, { start, end }) => Readable.from([tones.B.subarray(start, end + 1)]) },
      file: 'primary', fresh: false, console: { log() {} }, ytId: null, key: 'yt', scKey: 'sc',
      url: new URL('http://localhost/'), ytWarming: new Set(['yt']), ytDownloading: new Set(), scDownloading: new Set(),
      scPickCache: new Map([['sc', { url: 'fixture', at: Date.now(), verified: true, published: true }]]),
      scCacheFile: () => 'fixture', cacheFileOk: () => true,
    })
  }
  if (readyImmediately) repliedB = true
  const blockedB = new Promise(resolve => { releaseB = resolve })
  let proxyProbeBlocked = false, proxyProbeReached = false
  const server = createServer(async (req, res) => {
    if (!req.url.startsWith('/')) {
      if (req.url === `http://localhost:${server.address().port}/__proxy_probe`) proxyProbeBlocked = true
      res.writeHead(403).end(); return
    }
    if (req.url === '/__proxy_probe') { proxyProbeReached = true; res.writeHead(204).end(); return }
    if (req.url === '/__blank') { res.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html>'); return }
    const u = new URL(req.url, 'http://localhost')
    if (resumeReset && u.pathname === '/__partial-wav') {
      if (primaryDropped) { req.socket.destroy(); return }
      primarySocket = req.socket
      const data = tones.B
      const ranged = req.headers.range === 'bytes=0-'
      res.writeHead(ranged ? 206 : 200, { 'Content-Type': 'audio/wav', 'Content-Length': data.length,
        'Accept-Ranges': 'bytes', ...(ranged ? { 'Content-Range': `bytes 0-${data.length - 1}/${data.length}` } : {}),
        'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' })
      res.write(data.subarray(0, data.length - 96000))
      return
    }
    if (localReset && u.pathname === '/__reset') { upstreamRequests++; req.socket.destroy(); return }
    if (localReset && u.pathname === '/__reserve') {
      if (repliedB && !readyImmediately) { res.writeHead(200, { 'Content-Type': 'audio/wav', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' }).end(tones.B); return }
      await new Promise(resolve => {
        get(`http://127.0.0.1:${server.address().port}/__reset`, response => { response.resume(); resolve() })
          .on('error', error => { if (readyImmediately) serveReset(req, res, error); resolve() })
      })
      if (!res.headersSent) res.writeHead(502, { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' }).end()
      return
    }
    try {
      if (/^\/tone\/[ABCD]$/.test(u.pathname)) {
        const data = tones[u.pathname.at(-1)]
        res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': data.length }); res.end(data); return
      }
      const file = u.pathname === '/' ? 'index.html' : u.pathname.slice(1)
      if (!/^(index\.html|assets\/[\w.-]+)$/.test(file)) { res.writeHead(404).end(); return }
      const content = await readFile(new URL(file, dist))
      res.writeHead(200, { 'Content-Type': file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html' }).end(content)
    } catch { res.writeHead(404).end() }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${server.address().port}`
  const proc = webview
    ? spawn(webview, [profile, String(server.address().port), ...(scenario === 'theme visuals' && nativeResize ? ['--native-resize'] : scenario === 'theme visuals' && process.env.MANGO_TEST_NATIVE_VISUAL === '1' ? ['--visible-transparent'] : [])], { stdio: 'ignore' })
    : spawn(browser, ['--headless', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--disable-background-networking', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' })
  let socket
  try {
    const port = await until(async () => {
      for (const dir of webview ? [join(profile, 'EBWebView'), profile] : [profile]) {
        const text = await readFile(join(dir, 'DevToolsActivePort'), 'utf8').catch(() => '')
        if (text) return text.split('\n')[0].trim()
      }
    }, 'browser debugging port')
    const page = await until(async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(target => target.type === 'page' && target.url === 'about:blank'), 'isolated blank tab')
    socket = new WebSocket(page.webSocketDebuggerUrl)
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })
    const errors = []
    const pending = new Map()
    let id = 0
    const cdp = (method, params = {}) => new Promise((resolve, reject) => {
      pending.set(++id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params }))
    })
    let interceptionError
    const handleMessage = async ({ data }) => {
      const m = JSON.parse(data)
      if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text)
      if (m.id) {
        const callback = pending.get(m.id); pending.delete(m.id)
        if (m.error) callback?.reject(new Error(m.error.message)); else callback?.resolve(m.result)
      }
      if (m.method !== 'Fetch.requestPaused') return
      const { requestId, request } = m.params
      const u = new URL(request.url)
      if (firstWave && u.pathname === '/onboarding/choice' && request.postData) {
        try { firstRequestId = JSON.parse(request.postData).requestId } catch { /* ignore */ }
      }
      if (scenario === 'offline layout' && (u.hostname !== '127.0.0.1' || ['/wave','/mix','/stream-url','/yt-url','/yt-audio'].includes(u.pathname))) errors.push(`Unexpected offline request: ${u.origin}${u.pathname}`)
      // Leave only A's playback requests pending until the browser closes the test tab.
      if (silent && request.method !== 'OPTIONS' && u.origin === 'http://127.0.0.1:4540' &&
          ['/stream-url', '/yt-audio', '/yt-url'].includes(u.pathname) && u.searchParams.get('title') === 'A' && !u.searchParams.has('prepare')) return
      if (u.origin === origin) { await cdp('Fetch.continueRequest', { requestId }); return }
      if (covers && u.origin === 'http://127.0.0.1:4533' && u.pathname === '/rest/getCoverArt') {
        const found = u.searchParams.get('id') === `mf-${coverTrack}`
        await cdp('Fetch.fulfillRequest', { requestId, responseCode: found ? 200 : 404, responseHeaders: [{ name: 'Content-Type', value: 'image/png' }, { name: 'Access-Control-Allow-Origin', value: '*' }], body: found ? png : '' })
        return
      }
      if (local && u.origin === 'http://127.0.0.1:4533' && u.pathname.startsWith('/rest/stream') && tones[u.searchParams.get('id')]) {
        const track = u.searchParams.get('id')
        if (retry && retryPhase === 1) { stalledRetry = true; return }
        if (retry && retryPhase === 0) {
          failedTrack ??= track
          await cdp('Fetch.fulfillRequest', { requestId, responseCode: 503, responseHeaders: [{ name: 'Access-Control-Allow-Origin', value: '*' }, { name: 'Cache-Control', value: 'no-store' }] })
          return
        }
        if (cold && u.searchParams.get('u') !== 'fixture') {
          earlyStream = true
          await cdp('Fetch.fulfillRequest', { requestId, responseCode: 401, responseHeaders: [{ name: 'Access-Control-Allow-Origin', value: '*' }] })
          return
        }
        if (delayedLocalTrack === '*') delayedLocalTrack = track
        if (track === delayedLocalTrack) { requestedB = true; await blockedB; if (socket.readyState !== WebSocket.OPEN) return }
        try {
          const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.Range || request.headers.range || '')
          const total = tones[track].length
          const start = range ? Number(range[1]) : 0
          const end = range?.[2] ? Math.min(Number(range[2]), total - 1) : total - 1
          const bytes = tones[track].subarray(start, end + 1)
          const headers = { 'Content-Type': mp3 && track === 'A' ? 'audio/mpeg' : 'audio/wav', 'Access-Control-Allow-Origin': '*', 'Content-Length': String(bytes.length), 'Accept-Ranges': 'bytes' }
          if (range) headers['Content-Range'] = `bytes ${start}-${end}/${total}`
          await cdp('Fetch.fulfillRequest', { requestId, responseCode: range ? 206 : 200,
            responseHeaders: Object.entries(headers).map(([name, value]) => ({ name, value })), body: bytes.toString('base64') })
        } catch (error) { if (track !== delayedLocalTrack) throw error }
        if (track === delayedLocalTrack) repliedB = true
        return
      }
      if ((readyReplacement || readyFirst) && u.origin === 'http://127.0.0.1:4540' && u.pathname === '/yt-audio' && u.searchParams.get('title') === 'B' && request.method === 'GET') {
        const prefix = u.searchParams.get('prepare') === '1'
        {
          const range = prefix ? null : /^bytes=(\d+)-(\d*)$/.exec(request.headers.Range || request.headers.range || '')
          const start = range ? Number(range[1]) : 0
          const end = prefix ? 4095 : range?.[2] ? Math.min(Number(range[2]), tones.B.length - 1) : tones.B.length - 1
          const data = tones.B.subarray(start, end + 1)
          const headers = { 'Content-Type': 'audio/wav', 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Content-Range, X-Mango-Complete', 'X-Mango-Complete': '1', 'Accept-Ranges': 'bytes', 'Content-Length': String(data.length) }
          if (prefix || range) headers['Content-Range'] = `bytes ${start}-${end}/${tones.B.length}`
          await cdp('Fetch.fulfillRequest', { requestId, responseCode: prefix || range ? 206 : 200,
            responseHeaders: Object.entries(headers).map(([name, value]) => ({ name, value })), body: data.toString('base64') })
          if (!prefix) replacementProbed = true
          return
        }
      }
      const recovered = u.pathname === '/audio' && u.searchParams.get('u') === 'http://fixture.invalid/recovered-B'
      if (u.origin === 'http://127.0.0.1:4540' && (recovered || /^\/tone\/[ABCD]$/.test(u.pathname))) {
        const bytes = recovered ? tones.B : (recovery && u.pathname.endsWith('/B')) || (failedStart && u.pathname.endsWith('/A')) ? Buffer.from('invalid WAV') : tones[u.pathname.at(-1)]
        await cdp('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'audio/wav' }, { name: 'Access-Control-Allow-Origin', value: '*' }], body: bytes.toString('base64') })
        return
      }
      const lateSame = process.env.MANGO_TEST_LATE_SAME === '1' && manualFallback
      if (manualFallback && u.pathname === '/yt-audio' && u.searchParams.get('title') === 'Selected') {
        const phase = u.searchParams.get('prepare')
        if (resumeSame) resumeRequests.push(u.search)
        if (!phase) mediaRequests++
        if (resumeReset && !phase && !u.searchParams.has('localOnly')) {
          await cdp('Fetch.continueRequest', { requestId, url: `${origin}/__partial-wav` })
          return
        }
        if (lateSame && mediaRequests === 1 && !phase) return
        if (realReserve && (!phase || phase === 'local')) {
          await cdp('Fetch.continueRequest', { requestId, url: realReserve + u.pathname + u.search })
          return
        }
        if (localReset && !phase) {
          await cdp('Fetch.continueRequest', { requestId, url: `${origin}/__reserve?request=${mediaRequests}` })
          return
        }
        if (phase === 'complete') requestedB = true
        if (resumeSame && repliedB && !phase) {
          const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.Range || request.headers.range || '')
          const start = range ? Number(range[1]) : 0
          const end = range?.[2] ? Math.min(Number(range[2]), tones.B.length - 1) : tones.B.length - 1
          const data = tones.B.subarray(start, end + 1)
          const headers = { 'Content-Type': 'audio/wav', 'Access-Control-Allow-Origin': '*', 'Accept-Ranges': 'bytes', 'Content-Length': String(data.length) }
          if (range) headers['Content-Range'] = `bytes ${start}-${end}/${tones.B.length}`
          await cdp('Fetch.fulfillRequest', { requestId, responseCode: range ? 206 : 200,
            responseHeaders: Object.entries(headers).map(([name, value]) => ({ name, value })), body: data.toString('base64') })
          return
        }
        const bytes = repliedB && !phase ? tones.B : Buffer.alloc(0)
        const status = phase === 'local' ? (localFirst || resumeSame && !resumeMiss || lateSame && repliedB ? 204 : 404) : phase === 'availability' ? 204 : phase === 'complete' ? (repliedB ? 204 : 202) : repliedB ? 200 : 502
        await cdp('Fetch.fulfillRequest', { requestId, responseCode: status, responseHeaders: [{ name: 'Access-Control-Allow-Origin', value: '*' }, { name: 'Content-Type', value: 'audio/wav' }], body: bytes.toString('base64') })
        return
      }
      let body = { ok: true, results: [] }
      if (firstWave && u.pathname === '/onboarding/status') body = { done: refineOwn }
      if (firstWave && u.pathname === '/onboarding/clusters') body = { clusters: [{ id: 1, name: 'Fixture Genre', label: 'Fixture Genre', count: 24 }] }
      if (firstWave && u.pathname === '/onboarding/progress') body = { running: false, saved: true, requestId: firstRequestId }
      if (firstWave && request.method === 'GET' && ['/yt-audio', '/yt-url', '/yt-warm'].includes(u.pathname) && !u.searchParams.has('exactRecording')) fallbackAudio.push(u.pathname)
      if (manualFallback && u.pathname === '/history') body.results = [{ artist: 'Fixture', title: 'Selected', ...(localFirst ? { source: 'catalog' } : {}), duration: 12, preview: 'https://fixture.invalid/preview.wav' }]
      if (cold && u.pathname === '/config' && request.method === 'GET') {
        await blockedB
        if (socket.readyState !== WebSocket.OPEN) return
        body = { navidrome: { user: 'fixture' } }
      }
      if (refill && u.pathname === '/wave' && u.searchParams.has('exclude') && request.method !== 'OPTIONS') {
        requestedB = true
        await blockedB
        if (socket.readyState !== WebSocket.OPEN) return
        body.results = [{ id: 'B', songId: 'B', source: 'local', artist: 'Fixture', title: 'Refill WAV', duration: 12 }]
      }
      if (firstWave && u.pathname === '/wave' && u.searchParams.has('exclude') && request.method === 'GET') {
        firstRefills.push(u.searchParams.get('onboarding'))
        body.results = [{ id: 'cat:4', source: 'catalog', artist: 'Fixture', title: 'D', duration: 12 }]
      }
      if (u.pathname === '/wave' && !u.searchParams.has('exclude')) {
        if (covers) body.results = [
          { songId: coverTrack, cover: 'al-fixture', artist: 'Fixture', title: 'With art' },
          { songId: 'B'.repeat(22), cover: 'al-missing', artist: 'Fixture', title: 'Without art' },
        ]
        else if (refill) body.results = [{ id: 'A', songId: 'A', source: 'local', artist: 'Fixture', title: 'First WAV', duration: 12 }]
        else body.results = ['A', 'B', 'C'].map((name, i) => local
           ? { songId: name, source: 'local', artist: 'Fixture', title: `Local ${name}`, duration: 12 }
          : { id: `cat:${i + 1}`, source: 'catalog', artist: 'Fixture', title: name, duration: 12 })
      }
      if (catalogPreparing && u.pathname === '/wave' && u.searchParams.get('onboarding') === '1' && !u.searchParams.has('exclude') && request.method === 'GET' && ++preparationRequests === 1) {
        body = { results: [], catalogPreparing: true, catalogReadyTracks: 10, catalogMinTracks: 100 }
      }
      if (likeQueue && u.pathname === '/wave' && u.searchParams.get('seedTitle') === 'A' && request.method === 'GET') {
        seedRequests++
        body.results = [{ id: 'cat:duplicate', source: 'catalog', artist: 'Fixture', title: 'B' }, { id: 'cat:4', source: 'catalog', artist: 'Fixture', title: 'D', duration: 12 }]
      }
      if (u.pathname === '/stream-url') {
        const title = u.searchParams.get('title')
        if (localFirst && (title === 'Selected' || u.searchParams.get('id') === 'cat:lookup')) upstreamRequests++
        if (readyReplacement && title === 'B') {
          replacementLookup = true
          await delay(2800)
          if (socket.readyState !== WebSocket.OPEN) return
        }
        if (!firstWave && !failedStart && !recovery && title === 'B') { requestedB = true; await blockedB }
        body = firstWave && (allUnavailable || title === 'A') ? { code: 'CAT_NO_SOURCE', unavailable: true } : { url: `http://127.0.0.1:4540/tone/${title}` }
        if (firstWave && request.method === 'GET') firstLookups.push([title, u.searchParams.get('exactRecording')])
        if (firstWave && title === 'B') await delay(400)
      }
      if (recovery && u.pathname === '/yt-url' && u.searchParams.get('title') === 'B') {
        requestedB = true
        await blockedB
        body = { url: 'http://fixture.invalid/recovered-B' }
      }
      await cdp('Fetch.fulfillRequest', { requestId, responseCode: request.method === 'OPTIONS' ? 204 : failedStart && u.pathname === '/yt-audio' ? 404 : 200,
        responseHeaders: [{ name: 'Content-Type', value: 'application/json' }, { name: 'Access-Control-Allow-Origin', value: '*' }, { name: 'Access-Control-Allow-Headers', value: '*' }, { name: 'Access-Control-Allow-Methods', value: 'GET, POST, OPTIONS' }],
        body: request.method === 'OPTIONS' ? '' : Buffer.from(JSON.stringify(body)).toString('base64') })
      if (u.searchParams.get('title') === 'B' && u.pathname === (recovery ? '/yt-url' : '/stream-url') && request.method !== 'OPTIONS') repliedB = true
    }
    socket.onmessage = event => {
      handleMessage(event).catch(error => {
        // Switching sections can cancel in-flight artwork or data requests before CDP fulfills them.
        if (error.message !== 'Invalid InterceptionId.' || socket.readyState === WebSocket.OPEN && !resumeSame && !localFirst && !local && !likeQueue && scenario !== 'theme visuals') interceptionError ??= error
      })
    }
    const evaluate = async expression => {
      if (interceptionError) throw interceptionError
      const r = await cdp('Runtime.evaluate', { expression, returnByValue: true })
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
      return r.result.value
    }
    const click = selector => evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)})?.click() ?? document.querySelector(${JSON.stringify(selector)}))`)
    const state = () => evaluate(`(() => { const a = document.querySelector('audio'); return a && { src: a.currentSrc, time: a.currentTime, paused: a.paused, error: a.error?.code } })()`)
    await cdp('Runtime.enable')
    if (scenario === 'proxy isolation') {
      // With interception still off, only the fixture origin may bypass the proxy.
      await cdp('Page.navigate', { url: `${origin}/__blank` })
      await until(() => evaluate('location.pathname === "/__blank" && document.readyState === "complete"'), 'proxy probe page')
      await evaluate(`void fetch('http://localhost:${server.address().port}/__proxy_probe', { mode: 'no-cors' }).catch(() => {})`)
      await until(() => proxyProbeBlocked || proxyProbeReached, 'fixture proxy rejects a different loopback origin')
      assert.equal(proxyProbeReached, false, 'WebView must not bypass the proxy for another loopback origin')
      return
    }
    await cdp('Fetch.enable', { patterns: [{ urlPattern: 'http*' }] })
    if (refineOwn) {
      await cdp('Page.enable')
      await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('mango.waveScope', 'own')` })
    }
    if (scenario === 'offline layout') {
      await cdp('Page.enable')
      await cdp('Emulation.setFocusEmulationEnabled',{enabled:true})
      await cdp('Page.addScriptToEvaluateOnNewDocument', {source: `Object.defineProperty(navigator,'onLine',{get:()=>false})`})
    }
    await cdp('Page.navigate', { url: origin })
    await until(() => evaluate('document.readyState === "complete" && document.querySelector("#root")?.childElementCount > 0'), 'app render').catch(async e => { throw new Error(`${e.message}: ${errors.join('; ').slice(0, 500)}`) })
    if (scenario === 'offline layout') {
      await until(() => evaluate(`!!document.querySelector('.offline-status')`), 'offline status')
      await click('[aria-label="Моя волна"]')
      await until(() => evaluate(`!!document.querySelector('.offline-wave')`), 'offline wave')
      for (const [width,height] of [[1280,800],[390,844]]) {
        await cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false})
        await until(() => evaluate(`innerWidth === ${width}`),'resize')
        for (const label of ['Популярное','Импорт']) {
          await evaluate(`document.querySelector('.nav [aria-label="${label}"]').focus()`)
          await until(() => evaluate(`getComputedStyle(document.querySelector('.network-hint')).display !== 'none'`),'network hint')
          const result = await evaluate(`(()=>{const b=document.querySelector('.nav [aria-label="${label}"]');b.click();return [b.getAttribute('aria-disabled'),document.activeElement===b,!!document.querySelector('.offline-wave'),getComputedStyle(document.querySelector('.network-hint')).display]})()`)
          assert.deepEqual(result,['true',true,true,'block'],`${width} ${label}`)
        }
        const boxes = await evaluate(`['.offline-status','.offline-wave .btn','.nav'].map(s=>{const el=document.querySelector(s),r=el.getBoundingClientRect();return [r.x,r.y,r.right,r.bottom,el.scrollWidth-el.clientWidth]})`)
        t.diagnostic(`${width}: ${JSON.stringify(boxes)}`)
        for (const [x,y,right,bottom] of boxes) assert.ok(x>=0 && y>=0 && right<=width && bottom<=height && right>x && bottom>y)
        assert.ok(boxes[0][3] < boxes[1][1])
        assert.ok(boxes[0][4] <= 1)
        const point = await evaluate(`(()=>{document.activeElement.blur();const r=document.querySelector('.nav [aria-label="Популярное"]').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`)
        await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',...point})
        await until(() => evaluate(`getComputedStyle(document.querySelector('.network-hint')).display !== 'none'`),'hover hint')
        await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:1,y:1})
        await until(() => evaluate(`getComputedStyle(document.querySelector('.network-hint')).display === 'none'`),'default offline message')
      }
      assert.deepEqual(errors,[])
      return
    }
    if (scenario === 'theme visuals') {
      const select = name => evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(node => node.textContent.trim() === ${JSON.stringify(name)}); if (!b) return false; b.click(); return true })()`)
      const openVisibleSettings = () => evaluate(`(() => { const b = [...document.querySelectorAll('button.settings-btn')].find(node => node.getClientRects().length && getComputedStyle(node).visibility === 'visible'); if (!b) return false; b.click(); return true })()`)
      const settings = 'button.settings-btn[data-fixture-settings]'
      assert.equal(await evaluate(`(() => { const button = [...document.querySelectorAll('button.settings-btn')].find(node => node.getClientRects().length && getComputedStyle(node).visibility === 'visible'); if (!button) return false; button.setAttribute('data-fixture-settings', ''); return true })()`), true, 'visible settings trigger exists')
      assert.equal(await evaluate(`(() => { const button = document.querySelector(${JSON.stringify(settings)}); button.focus(); return document.activeElement === button })()`), true, 'settings trigger receives focus before opening')
      assert.equal(await click(settings), true)
      await until(() => evaluate(`document.activeElement?.matches('.settings-panel')`), 'settings receives focus')
      const key = async (key, code, windowsVirtualKeyCode, modifiers = 0) => {
        for (const type of ['rawKeyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode, modifiers })
      }
      const focusInside = () => evaluate(`Boolean(document.activeElement?.closest('.settings-panel'))`)
      await key('Tab', 'Tab', 9, 8)
      assert.equal(await focusInside(), true, 'Shift+Tab must not leave modal settings')
      await key('Tab', 'Tab', 9)
      assert.equal(await focusInside(), true, 'Tab must wrap inside modal settings')
      assert.equal(await select('Стеклянная'), true)
      await until(() => evaluate(`document.documentElement.dataset.theme === 'glass'`), 'glass selected')
      const glassBackground = /^rgba\([^)]*,\s*0\.\d*[1-9]\d*\)$/
      const rootBackground = () => evaluate('getComputedStyle(document.documentElement).backgroundColor')
      assert.match(await rootBackground(), glassBackground, 'glass root must be translucent')
      assert.match(await evaluate(`getComputedStyle(document.querySelector('.shell .side')).backdropFilter`), /blur\(/, 'in-app glass is retained')
      // Conservative bound: assume the search field receives pure white even after backdrop filtering.
      const glassSearch = await evaluate(`(() => {
        const rgba = color => color.match(/[\\d.]+/g).map(Number);
        const luma = rgb => rgb.slice(0, 3).map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
        const box = document.querySelector('.searchbox'), input = box.querySelector('input');
        const [r, g, b, alpha = 1] = rgba(getComputedStyle(box).backgroundColor);
        const placeholder = getComputedStyle(input, '::placeholder');
        const text = rgba(placeholder.color);
        const surface = [r, g, b].map(v => v * alpha + 255 * (1 - alpha));
        const ink = text.slice(0, 3).map((v, i) => { const a = (text[3] ?? 1) * Number(placeholder.opacity); return v * a + surface[i] * (1 - a) });
        return { contrast: (luma(ink) + .05) / (luma(surface) + .05), alpha };
      })()`)
      assert.ok(glassSearch.contrast >= 4.5 && glassSearch.alpha < 1, `glass search on bright backdrop: ${JSON.stringify(glassSearch)}`)
      t.diagnostic(`Glass search placeholder over pure white: ≥${glassSearch.contrast.toFixed(2)}:1`)
      assert.equal(await select('Белая'), true)
      await until(() => evaluate(`document.documentElement.dataset.theme === 'white'`), 'white selected')
      const contrast = await evaluate(`(() => {
        const luminance = color => color.match(/\\d+/g).slice(0, 3).map(n => n / 255).map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4).reduce((sum, n, i) => sum + n * [.2126, .7152, .0722][i], 0);
        const box = document.querySelector('.searchbox');
        const placeholder = getComputedStyle(box.querySelector('input'), '::placeholder');
        if (Number(placeholder.opacity) !== 1) return 0;
        const a = luminance(placeholder.color), b = luminance(getComputedStyle(box).backgroundColor);
        return { ratio: (Math.max(a, b) + .05) / (Math.min(a, b) + .05), text: placeholder.color, background: getComputedStyle(box).backgroundColor };
      })()`)
      assert.ok(contrast.ratio >= 4.5, `white search placeholder contrast: ${JSON.stringify(contrast)}`)
      t.diagnostic(`White search placeholder: ${contrast.ratio.toFixed(2)}:1`)
      await key('Escape', 'Escape', 27)
      await until(() => evaluate(`document.activeElement?.matches(${JSON.stringify(settings)}) && !document.querySelector('.settings-panel')`), 'Escape restores settings trigger focus')
      if (!nativeResize) {
      const sections = await evaluate(`[...document.querySelectorAll('.nav .nav-btn:not(:disabled)')].map(node => node.getAttribute('aria-label'))`)
      assert.equal(sections.length, 6, `expected all primary sections, got ${sections.join(', ')}`)
      for (const [theme, name] of [['glass', 'Стеклянная'], ['white', 'Белая'], ['graphite', 'Графит'], ['black', 'Чёрная']]) {
        await cdp('Emulation.clearDeviceMetricsOverride')
        await until(openVisibleSettings, `${name}: visible settings trigger`)
        await until(() => evaluate(`Boolean(document.querySelector('.settings-panel'))`), `${name}: settings opened`)
        assert.equal(await select(name), true)
        await until(() => evaluate(`document.documentElement.dataset.theme === '${theme}'`), `${name} selected`)
        await key('Escape', 'Escape', 27)
        await until(() => evaluate(`!document.querySelector('.settings-panel')`), 'settings closed')
        for (const [label, selector] of [['Эквалайзер', '.eq-panel'], ['Загрузки', '.dl-panel']]) {
          assert.equal(await click(`button[aria-label="${label}"]`), true)
          const panel = JSON.stringify(selector)
          await until(() => evaluate(`Boolean(document.querySelector(${panel})?.getClientRects().length)`), `${label} opened`)
          assert.equal(await evaluate(`(() => { const r = document.querySelector(${panel}).getBoundingClientRect(); return r.top >= 0 && r.left >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 })()`), true, `${name}: ${label} fits viewport`)
          await key('Escape', 'Escape', 27)
          await until(() => evaluate(`!document.querySelector(${panel})`), `${label} dismissed`)
        }
        for (const [width, height] of [[980, 640], [1320, 860], [1920, 1080]]) {
          await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
          await until(() => evaluate(`innerWidth === ${width} && innerHeight === ${height}`), 'viewport resized')
          for (const section of sections) {
            await evaluate(`[...document.querySelectorAll('.nav .nav-btn')].find(node => node.getAttribute('aria-label') === ${JSON.stringify(section)}).click()`)
            await until(() => evaluate(`document.querySelector('.nav [aria-current="page"]')?.getAttribute('aria-label') === ${JSON.stringify(section)}`), `${section} selected`)
            const cell = `${name} / ${section} at ${width}×${height}`
            assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true, `${cell}: horizontal viewport overflow`)
            assert.match(await rootBackground(), theme === 'glass' ? glassBackground : /^rgb\(/, `${cell}: expected root transparency`)
          }
        }
      }
      t.diagnostic(`${sections.length} sections × 4 themes × 3 CSS viewport sizes`)
      t.diagnostic('Equalizer and downloads opened, fit, and dismissed in all four themes')
      }
      if (nativeResize) {
        await until(openVisibleSettings, 'visible settings trigger for native resize')
        await until(() => evaluate(`Boolean(document.querySelector('.settings-panel'))`), 'settings opens for native resize')
        assert.equal(await select('Стеклянная'), true)
        await until(() => evaluate(`document.documentElement.dataset.theme === 'glass'`), 'glass selected for native resize')
        await key('Escape', 'Escape', 27)
        await click('.nav .nav-btn:first-child')
        const captureGlass = async suffix => {
          const { data } = await cdp('Page.captureScreenshot', { format: 'png', fromSurface: true })
          await writeFile(resolve(import.meta.dirname, `../build/mango-glass-webview${suffix}.png`), Buffer.from(data, 'base64'))
        }
        const preview = process.env.MANGO_TEST_GLASS_PREVIEW === '1'
        if (preview) {
          await until(() => evaluate(`!document.querySelector('.settings-panel')`), 'settings closed before glass preview')
          await cdp('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } })
          await captureGlass('')
        }
        const viewport = () => evaluate('({ width: innerWidth, height: innerHeight, background: getComputedStyle(document.documentElement).backgroundColor })')
        const initial = await until(async () => { const v = await viewport(); return Math.abs(v.width - 1320) <= 1 && Math.abs(v.height - 860) <= 1 && v }, 'native size after disabling CSS emulation')
        assert.match(initial.background, glassBackground)
        await writeFile(join(profile, 'native-resize.ready'), '')
        const bigger = await until(async () => { const v = await viewport(); return v.width > initial.width && v.height >= initial.height && v }, 'actual window grows')
        assert.match(bigger.background, glassBackground)
        if (preview) await captureGlass('-maximized')
        const restored = await until(async () => { const v = await viewport(); return Math.abs(v.width - initial.width) <= 1 && Math.abs(v.height - initial.height) <= 1 && v }, 'actual window restored', process.env.MANGO_TEST_INSPECT_NATIVE ? 22000 : undefined).catch(async e => { throw new Error(`${e.message}; initial ${JSON.stringify(initial)}; current ${JSON.stringify(await viewport())}`) })
        assert.match(restored.background, glassBackground)
        if (preview) await captureGlass('-restored')
        t.diagnostic(`Native content bounds: ${initial.width}×${initial.height} → ${bigger.width}×${bigger.height} → ${restored.width}×${restored.height}`)
      }
      return
    }
    if (readyReplacement) await evaluate(`(() => {
      window.fixtureProbeEvents = [];
      const create = document.createElement.bind(document);
      document.createElement = function (name, ...args) {
        const el = create(name, ...args);
        if (name === 'audio') for (const type of ['loadedmetadata', 'loadeddata', 'canplay', 'error', 'abort', 'stalled', 'suspend']) el.addEventListener(type, () => {
          const url = new URL(el.currentSrc || el.src || location.href);
          if (url.searchParams.has('probe') && url.searchParams.get('title') === 'B') window.fixtureProbeEvents.push({ type, at: Date.now(), error: el.error?.message });
        });
        return el;
      };
    })()`)
    if (manualFallback) {
      const selected = '[aria-label="Selected — Fixture"]'
      await until(() => evaluate(`!!document.querySelector(${JSON.stringify(selected)})`), 'manual history entry')
      const clickedAt = performance.now()
      assert.equal(await click(selected), true)
      let readyAt = clickedAt
      if (!readyImmediately) {
        if (process.env.MANGO_TEST_LATE_SAME === '1') await until(() => mediaRequests === 1, 'first request hangs')
        else await until(() => requestedB, 'full audio readiness probe after failed request')
        await delay(800)
        assert.equal((await state()).time, 0)
        repliedB = true
        readyAt = performance.now()
      }
      await until(async () => { const s = await state(); return s?.src.includes('title=Selected') && s.time > 0.15 && !s.paused }, 'same full track advances after late fallback')
      const progressedAt = performance.now()
      t.diagnostic(`Selection → currentTime > 0.15: ${Math.round(progressedAt - clickedAt)} ms; reserve ready → progress: ${Math.round(progressedAt - readyAt)} ms; media requests: ${mediaRequests}`)
      assert.equal(await evaluate(`document.querySelector('audio').duration`), 12)
      if (localFirst) {
        assert.equal(upstreamRequests, 0)
        assert.equal(mediaRequests, 1)
      }
      if (resumeSame) {
        const probesBeforeError = resumeRequests.filter(query => query.includes('prepare=local')).length
        if (!resumeReset) await evaluate(`document.querySelector('audio').currentTime = 3`)
        await until(async () => (await state()).time >= 3, 'original playback reaches resume position')
        if (resumeReset) {
          assert.ok(primarySocket && !primarySocket.destroyed, 'primary stream is still open while playing')
          primaryDropped = true
          primarySocket.destroy()
        } else await evaluate(`document.querySelector('audio').dispatchEvent(new Event('error'))`)
        if (resumeMiss) {
          await until(() => resumeRequests.filter(query => query.includes('prepare=local')).length > probesBeforeError, 'local miss was checked')
          await delay(500)
          assert.equal(resumeRequests.filter(query => query.includes('prepare=local')).length - probesBeforeError, 1)
          assert.ok(!resumeRequests.some(query => query.includes('localOnly=1')))
          return
        }
        await until(async () => { const s = await state(); return s.src.includes('localOnly=1') && s.time > (resumeReset ? 10.9 : 3.2) && !s.paused }, 'same track resumes from saved position', resumeReset ? 26000 : 3000)
          .catch(async error => { throw new Error(`${error.message}: ${JSON.stringify(await state())}; requests=${JSON.stringify(resumeRequests)}`) })
        assert.equal(resumeRequests.filter(query => query.includes('prepare=local')).length - probesBeforeError, 1)
        assert.ok(resumeRequests.some(query => query.includes('localOnly=1')))
      }
      if (process.env.MANGO_TEST_LATE_SAME === '1') assert.equal(mediaRequests, 2)
      if (localReset) {
        assert.equal(upstreamRequests, 1)
        assert.equal(mediaRequests, readyImmediately ? 1 : 2)
      }
      return
    }
    if (firstWave) {
      const press = label => until(() => evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === ${JSON.stringify(label)} && !x.disabled); if (!b) return false; b.click(); return true })()`), label)
      if (refineOwn) {
        await until(() => click('button.settings-btn'), 'open settings')
        await press('Уточнить музыкальный вкус')
      }
      await press('Настроить самостоятельно')
      await press('Далее')
      assert.equal(await evaluate(`(() => { const el = document.querySelector('.onb-add input'); if (!el) return false; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, 'Fixture'); el.dispatchEvent(new Event('input', { bubbles: true })); return true })()`), true)
      await press('Далее')
      await press('Собрать волну')
      await until(() => evaluate('!document.querySelector(".onb-title")'), 'wizard closed').catch(async error => {
        const text = await evaluate('document.body.innerText.slice(0, 600)').catch(() => '')
        throw new Error(`${error.message}: text=${JSON.stringify(text)} errors=${JSON.stringify(errors).slice(0, 600)} firstLookups=${JSON.stringify(firstLookups)} fallback=${JSON.stringify(fallbackAudio)}`)
      })
      if (refineOwn) {
        assert.equal(await evaluate(`localStorage.getItem('mango.waveScope')`), 'own')
        return
      }
      if (readyFirst) {
        await until(() => replacementProbed, 'second recommendation is probed before Play')
        await delay(250) // Let Chromium deliver canplay after the intercepted probe response.
        assert.equal((await state())?.time ?? 0, 0, 'preparation must not start playback')
        await press('Включить')
        if (cancelFirst) {
          await until(() => firstLookups.length > 0, 'confirmed recording lookup starts')
          assert.deepEqual(firstLookups[0], ['B', '1'])
          assert.equal(await evaluate(`document.querySelector('.landscape-play')?.getAttribute('aria-busy')`), 'true')
          await press('Выключить')
          await delay(700) // Past the fixture's delayed response to the first lookup.
          const audio = await state()
          assert.equal(audio.time, 0, 'a late response must not start audio after cancellation')
          assert.equal(audio.paused, true)
          assert.equal(await evaluate(`document.querySelector('.landscape-play')?.getAttribute('aria-busy')`), 'false')
          assert.deepEqual(firstLookups, [['B', '1']], 'cancellation must not switch recordings')
          return
        }
        await until(async () => (await state())?.time > 0, 'prepared second recording plays')
        assert.deepEqual(firstLookups[0], ['B', '1'], 'Play must not wait for the unprepared first recommendation')
        return
      }
      assert.deepEqual(firstLookups, [], 'no playback before the user starts the wave')
      await press('Включить')
      if (allUnavailable) {
        await until(() => evaluate(`document.body.innerText.includes('Три записи подряд не запустились')`), 'player stops after three unavailable recordings')
        assert.deepEqual(firstLookups, [['A', '1'], ['B', '1'], ['C', '1']], 'one Play stops after three failed recordings')
        return
      }
      await until(() => evaluate(`document.querySelector('.landscape-play')?.getAttribute('aria-busy') === 'true'`), 'play button shows loading')
      await until(async () => { const a = await state(); return a?.src.endsWith('/tone/B') && a.time > 0 }, 'confirmed next track plays')
      assert.deepEqual(firstLookups.slice(0, 2), [['A', '1'], ['B', '1']])
      await until(() => evaluate(`document.querySelector('.landscape-play')?.getAttribute('aria-busy') === 'false'`), 'play button leaves loading after playback starts')
      assert.equal(await click('[aria-label="Следующий трек"]'), true)
      await until(async () => { const a = await state(); return a?.src.endsWith('/tone/C') && a.time > 0 }, 'last initial track plays')
      assert.equal(await click('[aria-label="Следующий трек"]'), true)
      await until(async () => { const a = await state(); return a?.src.endsWith('/tone/D') && a.time > 0 }, 'refilled track plays')
      assert.ok(firstRefills.length > 0)
      assert.ok(firstRefills.every(flag => flag === '1'), JSON.stringify(firstRefills))
      assert.ok(firstLookups.some(([title, strict]) => title === 'D' && strict === '1'))
      assert.ok(firstLookups.every(([, strict]) => strict === '1'), 'Yandex lookup must stay exact while confirming identity')
      assert.ok(fallbackAudio.length > 0 && fallbackAudio.every(path => path === '/yt-audio'),
        'unconfirmed onboarding recordings fall back only to the normal file pipeline')
      return
    }
    const label = failedStart ? 'Только новое' : recovery || local ? 'Только моё' : 'Включить'
    const started = await until(() => evaluate(`(() => {const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === ${JSON.stringify(label)} && !x.disabled); if (!b) return false; b.click(); return Date.now()})()`), 'wave button').catch(async e => { throw new Error(`${e.message}: ${await evaluate('document.body.innerText.slice(0, 450)')}`) })
    if (covers) {
      const visibleArt = selector => evaluate(`(() => { const img = document.querySelector(${JSON.stringify(selector)}); return !!(img?.complete && img.naturalWidth && img.getClientRects().length) })()`)
      await until(async () => await visibleArt('.landscape-art img') && await visibleArt('.now-cover img'), 'decoded fallback artwork in hero and mini-player')
      assert.equal(await click('[aria-label="Следующий трек"]'), true)
      await until(() => evaluate(`document.body.innerText.includes('Without art') && !document.querySelector('.landscape-art img, .now-cover img')`), 'placeholder after switching to a track without artwork')
      return
    }
    if (cold) {
      await until(() => evaluate(`document.body.innerText.includes('Local A')`), 'local wave selection before config')
      await delay(250)
      assert.equal(earlyStream, false, 'no stream request before configuration is ready')
      releaseB()
      await until(async () => (await state())?.time > 0.15, 'local audio progress after config')
      return
    }
    const hasTrack = (src, name) => local ? new URL(src || origin).searchParams.get('id') === name : src?.endsWith(`/tone/${name}`) || (readyReplacement && new URL(src || origin).searchParams.get('title') === name)
    const playing = async name => { const s = await state(); return hasTrack(s?.src, name) && s.time > 0.15 && !s.paused }
    if (likeQueue) {
      releaseB()
      await until(() => playing('A'), 'first track playing before like')
      assert.equal(await click('.player button[aria-label="Нравится"]:not([disabled])'), true)
      await until(() => seedRequests === 1, 'one seed request after like')
      await until(() => evaluate(`Array.from(document.querySelectorAll('[aria-label^="Очередь: 1 из "]')).some(x => Number(x.getAttribute('aria-label').split(' ').at(-1)) >= 4)`), 'suggestion queued').catch(async error => { throw new Error(error.message + ': ' + await evaluate(`Array.from(document.querySelectorAll('[aria-label^="Очередь"]')).map(x => x.getAttribute('aria-label')).join(', ')`)) })
      assert.equal(await playing('A'), true, 'like does not interrupt playback')
      for (const name of ['B', 'C', 'D']) {
        assert.equal(await click('[aria-label="Следующий трек"]'), true)
        await until(() => playing(name), `queue advances to ${name}`)
      }
      return
    }
    if (mp3) {
      await until(() => playing('A'), 'locally provided MP3 decoded and playing')
      t.diagnostic(`Local MP3 reached 0.15 s in ${Date.now() - started} ms from click`)
      return
    }
    if (retry) {
      await until(() => evaluate(`document.body.innerText.includes('Не удалось открыть скачанный файл')`), 'local file error after 503')
      assert.ok(failedTrack && hasTrack((await state()).src, failedTrack), 'failure must retain the exact file')
      const play = '.play-btn[aria-label="Играть"]'
      retryPhase = 1
      assert.equal(await click(play), true)
      await until(() => stalledRetry, 'second request to local stream')
      await until(() => evaluate(`!!document.querySelector(${JSON.stringify(play)}) && document.body.innerText.includes('Не удалось открыть скачанный файл')`), 'manual retry stops on timeout', 8000)
      assert.ok(hasTrack((await state()).src, failedTrack), 'timeout must retain the exact file')
      retryPhase = 2
      assert.equal(await click(play), true)
      await until(() => playing(failedTrack), 'same local file playing after retry')
      return
    }
    if (failedStart) {
      await until(async () => await playing('B') || await playing('C'), 'next track after failed first source', 25000)
        .catch(async e => { throw new Error(`${e.message}: ${JSON.stringify(await state())}`) })
      if (readyReplacement) {
        assert.equal(replacementProbed, true, 'Mango must probe the prepared replacement WAV')
        assert.equal(new URL((await state()).src).pathname, controlDist ? '/tone/B' : '/yt-audio')
        assert.equal(replacementLookup, Boolean(controlDist), 'only the control should request a catalog source')
        const events = await evaluate('window.fixtureProbeEvents')
        const readyAt = events.find(event => event.type === 'canplay')?.at
        assert.ok(readyAt >= started, `the replacement probe must emit canplay: ${JSON.stringify(events)}`)
        t.diagnostic(`Replacement canplay after ${readyAt - started} ms; progress ${Date.now() - readyAt} ms later`)
        if (controlDist) assert.ok(Date.now() - readyAt >= 2800, 'control must wait for the delayed catalog response')
        else assert.ok(Date.now() - started < 3500, 'a confirmed replacement must start before the catalog lookup timeout')
      }
      t.diagnostic(`Progress after ${Date.now() - started} ms`)
      return
    }
    const firstTrack = local ? await until(async () => {
      for (const name of ['A', 'B', 'C']) if (await playing(name)) return name
      return false
    }, 'first local audio progress').catch(async e => { throw new Error(`${e.message}: ${JSON.stringify(await state())}`) }) : 'A'
    if (!local) await until(() => playing('A'), 'first track actual audio progress').catch(async e => { throw new Error(`${e.message}: ${JSON.stringify(await state())}`) })
    const next = '[aria-label="Следующий трек"]'
    if (refill) {
      assert.equal(firstTrack, 'A')
      assert.equal(await click(next), true)
      await until(() => requestedB, 'delayed wave refill')
      const stopped = await state()
      assert.equal(stopped.paused, true, 'A must pause before refill is released')
      await delay(350)
      const waiting = await state()
      assert.ok(hasTrack(waiting.src, 'A'))
      assert.equal(waiting.time, stopped.time, 'A must not advance while waiting for refill')
      releaseB()
      await until(() => playing('B'), 'refilled track actual audio progress')
      t.diagnostic(`A paused at ${stopped.time.toFixed(2)} s; B advanced after refill`)
      return
    }
    if (local) delayedLocalTrack = '*'
    assert.equal(await click(next), true)
    await until(() => requestedB, 'delayed B request')
    if (local) {
      const pending = await state()
      assert.ok(hasTrack(pending.src, delayedLocalTrack), 'pending local request must own the audio element')
      assert.equal(pending.time, 0, 'pending local track must not inherit previous playback position')
    }
    if (!recovery && !local) assert.equal((await state()).paused, true, 'A must pause while B is unresolved')
    const thirdTrack = local ? ['A', 'B', 'C'].find(name => name !== firstTrack && name !== delayedLocalTrack) : 'C'
    assert.equal(await click(next), true)
    await until(() => playing(thirdTrack), 'third track actual audio progress')
    await evaluate(`(() => { const audio = document.querySelector('audio'); window.fixtureSourceChanges = []; new MutationObserver(records => { for (const record of records) window.fixtureSourceChanges.push(record.oldValue, audio.getAttribute('src')) }).observe(audio, { attributes: true, attributeFilter: ['src'], attributeOldValue: true }); return true })()`)
    releaseB()
    await until(() => repliedB, 'late B reply')
    const before = await state()
    await until(async () => { const s = await state(); assert.ok(hasTrack(s.src, thirdTrack), `unexpected source: ${s.src}`); return s.time > before.time + 0.2 }, 'third track still progresses after late reply')
    assert.deepEqual(await evaluate('window.fixtureSourceChanges'), [], 'late reply must not assign any new source, even transiently')
    if (local) t.diagnostic(`WAV IDs: ${firstTrack} → ${delayedLocalTrack} (delayed) → ${thirdTrack}`)
  } finally {
    releaseB()
    socket?.close()
    proc.kill()
    await new Promise(resolve => {
      server.close(resolve)
      server.closeAllConnections()
    })
    await rm(profile, { force: true, recursive: true, maxRetries: 8, retryDelay: 150 }).catch(() => {})
  }
})
