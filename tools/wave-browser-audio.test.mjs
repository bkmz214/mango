import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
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

function wav(hz) {
  const rate = 8000, samples = rate * 12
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
const webview = process.env.MANGO_TEST_WEBVIEW

for (const scenario of ['proxy isolation', 'catalog lookup', 'error recovery', 'failed first track', 'silent first source', 'silent first source with ready replacement', 'local rapid next', 'local delayed refill', 'local cover fallback', 'local cold config', 'local retry', 'local MP3']) test(`Mango: ${scenario}`, { skip: scenario === 'proxy isolation' ? !webview : scenario === 'local MP3' ? !webview || !process.env.MANGO_TEST_LOCAL_MP3 : !browser && !webview, timeout: 35000 }, async t => {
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
  const tones = { A: wav(220), B: wav(330), C: wav(440) }
  const mp3 = scenario === 'local MP3'
  if (mp3) tones.A = await readFile(process.env.MANGO_TEST_LOCAL_MP3)
  let requestedB = false, repliedB = false, releaseB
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
    try {
      if (/^\/tone\/[ABC]$/.test(u.pathname)) {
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
    ? spawn(webview, [profile, String(server.address().port)], { stdio: 'ignore' })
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
      if (readyReplacement && u.origin === 'http://127.0.0.1:4540' && u.pathname === '/yt-audio' && u.searchParams.get('title') === 'B' && request.method === 'GET') {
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
      if (u.origin === 'http://127.0.0.1:4540' && (recovered || /^\/tone\/[ABC]$/.test(u.pathname))) {
        const bytes = recovered ? tones.B : (recovery && u.pathname.endsWith('/B')) || (failedStart && u.pathname.endsWith('/A')) ? Buffer.from('invalid WAV') : tones[u.pathname.at(-1)]
        await cdp('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'audio/wav' }, { name: 'Access-Control-Allow-Origin', value: '*' }], body: bytes.toString('base64') })
        return
      }
      let body = { ok: true, results: [] }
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
      if (u.pathname === '/stream-url') {
        const title = u.searchParams.get('title')
        if (readyReplacement && title === 'B') {
          replacementLookup = true
          await delay(2800)
          if (socket.readyState !== WebSocket.OPEN) return
        }
        if (!failedStart && !recovery && title === 'B') { requestedB = true; await blockedB }
        body = { url: `http://127.0.0.1:4540/tone/${title}` }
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
        if (error.message !== 'Invalid InterceptionId.' || socket.readyState === WebSocket.OPEN && !local) interceptionError ??= error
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
    await cdp('Page.navigate', { url: origin })
    await until(() => evaluate('document.readyState === "complete" && document.querySelector("#root")?.childElementCount > 0'), 'app render').catch(async e => { throw new Error(`${e.message}: ${errors.join('; ').slice(0, 500)}`) })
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
