import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'

test('a verified completed reserve survives reopening its index', async () => {
  const { localReserve } = await import('./local-reserve.mjs')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mango-reserve-'))
  try {
    const file = path.join(dir, 'a'.repeat(32) + '.m4a')
    fs.writeFileSync(file, Buffer.alloc(131072))
    const key = '["artist","song","high"]'
    assert.equal(localReserve(dir).find(key), null)
    localReserve(dir).publish(key, file)
    assert.equal(localReserve(dir).find(key), file)
    assert.equal(localReserve(dir).find('["artist","song (remix)","high"]'), null)
    fs.truncateSync(file, 65536)
    assert.equal(localReserve(dir).find(key), null)
    fs.unlinkSync(file)
    assert.equal(localReserve(dir).find(key), null)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('fresh Hub serves the verified reserve through the real HTTP route', { timeout: 45000 }, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mango-reserve-http-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const dir = path.join(root, 'audio', 'sc')
  const file = path.join(dir, 'b'.repeat(32) + '.m4a')
  const rate = process.env.MANGO_TEST_RESUME_SAME === 'reset' ? 48000 : 8000
  const bytes = Buffer.alloc(44 + rate * 12 * 2)
  bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(rate, 24); bytes.writeUInt32LE(rate * 2, 28)
  bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36); bytes.writeUInt32LE(bytes.length - 44, 40)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(file, bytes)
  const { localReserve } = await import('./local-reserve.mjs')
  localReserve(dir).publish('["fixture & guest","song","high"]', file)
  const soloKey = '["fixture","selected","high"]'
  // Exercise the production selection and publication blocks without contacting providers.
  const source = fs.readFileSync(new URL('./hub-server.mjs', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  const release = source.match(/^function releaseRef\([^]*?^}/m)[0]
  const find = source.match(/^async function scFindTrack\([^]*?^}/m)[0]
  const publish = source.match(/        const selected = scPickCache\.get\(scKey\)\n        if \(selected\?\.url === scUrl[^]*?\n        }/)[0]
  const { verifiedReserve } = await import('./yt-query.mjs')
  const { scMatchTrack } = await import('./sc-direct.mjs')
  const { cacheFileOk } = await import('./cache-lru.mjs')
  const track = { artist: 'Fixture', title: 'Selected', duration: 36, url: 'https://fixture.invalid/solo' }
  const diskReserve = localReserve(dir)
  const verifyAndPublish = runInNewContext(`${release}\n${find}\n(async () => {
    const scUrl = await scFindTrack('Fixture', 'Selected', 'high', false, 7000)
    ${publish}
  })`, {
    releaseRefs: new Map(), scPickCache: new Map(), scKey: soloKey, scFile: file, e: null,
    scReleaseKey: (artist, title, quality) => JSON.stringify([artist.toLowerCase(), title.toLowerCase(), quality]),
    firstArtist: artist => artist, itunesSearch: async () => [],
    deezerSearch: async () => [{ artist: track.artist, title: track.title, duration: track.duration, id: '123' }],
    scSearch: async () => [track], scHealth: { paused: () => false, report() {} },
    verifiedReserve, scMatchTrack, cacheFileOk, diskReserve, console: { log() {} },
  })
  assert.equal(diskReserve.find(soloKey), null)
  await verifyAndPublish()
  assert.equal(diskReserve.find(soloKey), file)
  const setup = `
    import { once } from 'node:events';
    import { join } from 'node:path';
    import net from 'node:net';
    const connect = net.Socket.prototype.connect;
    net.Socket.prototype.connect = function () { throw Error('Outbound socket in offline test'); };
    Object.assign(process.env, { MANGO_DATA_DIR: join(process.cwd(), 'data'),
      MANGO_AUDIO_CACHE: join(process.cwd(), 'audio'), MANGO_LIBRARY: join(process.cwd(), 'library'),
      MANGO_STAGING: join(process.cwd(), 'staging'), HUB_DEBUG: '' });
    globalThis.__mangoTestListen = Object.assign(async server => {
      server.listen(0, '127.0.0.1'); await once(server, 'listening');
      process.stdout.write('OFFLINE-PORT ' + server.address().port + '\\n');
      process.stdin.resume(); await once(process.stdin, 'end');
      server.closeAllConnections(); server.close(); process.exit(0);
    }, { realAudioRoute: true });
  `
  const child = spawn(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(setup),
    fileURLToPath(new URL('./hub-server.mjs', import.meta.url)), '--test-mode'], { cwd: root, windowsHide: true })
  const ended = once(child, 'close')
  let errors = ''
  child.stderr.setEncoding('utf8').on('data', data => { errors += data })
  try {
    const port = await Promise.race([
      (async () => {
        let output = ''
        for await (const data of child.stdout) {
          output += data
          const match = /OFFLINE-PORT (\d+)/.exec(output)
          if (match) return match[1]
        }
        throw Error('Hub did not start: ' + errors)
      })(),
      ended.then(([code]) => { throw Error(`Hub exited ${code}: ${errors}`) }),
    ])
    const base = `http://127.0.0.1:${port}/yt-audio?artist=Fixture%20%26%20Guest&title=Song`
    const solo = await fetch(`http://127.0.0.1:${port}/yt-audio?artist=Fixture&title=Selected`, { signal: AbortSignal.timeout(4000) })
    assert.equal(solo.status, 200)
    assert.deepEqual(Buffer.from(await solo.arrayBuffer()), bytes)
    const get = (suffix, options) => fetch(base + suffix, { signal: AbortSignal.timeout(4000), ...options })
    for (const mode of ['', '&localOnly=1', '&prepare=1', '&prepare=complete', '&retry=1']) {
      assert.equal((await get('&exactRecording=1' + mode)).status, 404, mode || 'play')
    }
    assert.equal((await get('&prepare=complete')).status, 204)
    assert.equal((await get('&prepare=availability')).status, 204)
    const full = await get('')
    assert.equal(full.status, 200)
    assert.deepEqual(Buffer.from(await full.arrayBuffer()), bytes)
    const part = await get('&prepare=1', { headers: { Range: 'bytes=0-1023' } })
    assert.equal(part.status, 206)
    assert.equal(part.headers.get('x-mango-complete'), '1')
    assert.deepEqual(Buffer.from(await part.arrayBuffer()), bytes.subarray(0, 1024))
    if (process.env.MANGO_TEST_BROWSER) {
      const browserTest = spawn(process.execPath, [fileURLToPath(new URL('./wave-browser-audio.test.mjs', import.meta.url))], {
        stdio: 'inherit', windowsHide: true, env: { ...process.env, MANGO_TEST_MANUAL_FALLBACK: '1',
          MANGO_TEST_READY_RESERVE: '1', MANGO_TEST_LOCAL_FIRST: '1', MANGO_TEST_LOCAL_RESET: '0',
          NODE_TEST_CONTEXT: '', MANGO_TEST_REAL_RESERVE: `http://127.0.0.1:${port}` },
      })
      const timeout = setTimeout(() => browserTest.kill(), 38000)
      try { assert.equal((await once(browserTest, 'close'))[0], 0) } finally { clearTimeout(timeout) }
    }
    assert.equal((await get('&prepare=local')).status, 204)
    const localMedia = await get('&localOnly=1')
    assert.equal(localMedia.status, 200)
    assert.deepEqual(Buffer.from(await localMedia.arrayBuffer()), bytes)
    const seek = await get('&localOnly=1', { headers: { Range: 'bytes=48044-49067' } })
    assert.equal(seek.status, 206)
    assert.equal(seek.headers.get('content-range'), `bytes 48044-49067/${bytes.length}`)
    assert.deepEqual(Buffer.from(await seek.arrayBuffer()), bytes.subarray(48044, 49068))
    assert.equal((await get('&prepare=local&q=eco')).status, 404)
    assert.equal((await get('&prepare=local&ytId=abcdefghijk')).status, 404)
    fs.truncateSync(file, 65536)
    assert.equal((await get('&prepare=local')).status, 404)
    fs.unlinkSync(file)
    assert.equal((await get('&prepare=local')).status, 404)
    assert.equal((await get('&localOnly=1')).status, 404)
    assert.equal(errors, '')
  } finally {
    child.stdin.end()
    const timer = setTimeout(() => child.kill(), 1000)
    try { await ended } finally { clearTimeout(timer) }
  }
})
