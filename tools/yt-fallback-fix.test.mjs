import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const src = fs.readFileSync(new URL('./hub-server.mjs', import.meta.url), 'utf8')

function makeContext(overrides = {}) {
  const calls = []
  const id = 'fa5IWHDbftI'
  const ctx = {
    console: { log() {} },
    process: { env: {} },
    setTimeout, clearTimeout,
    fs: { writeFileSync() {}, rmSync() {} },
    path: { dirname: () => '' },
    evictYtCache() {},
    C: { paths: {} },
    measureLoudness: async () => null,
    RESOLVE_VERSION: 1,
    NO_MATCH: 'miss',
    MISS_TTL: 1800000,
    YT_403_PAUSE_MS: 0,
    ytUrlCache: new Map(),
    ytSearchSrc: new Map(),
    ytDownloading: new Map(),
    ytPick: async () => { calls.push('pick'); return { id } },
    ytExtractUrl: async () => ({ url: 'https://rr5---sn-jvhnu5g-gv8s.googlevideo.com/videoplayback?id=fa5IWHDbftI&sig=abc', ext: 'm4a', headers: { 'User-Agent': 'ua' } }),
    parallelFetch: async (url) => { calls.push('fetch:' + new URL(url).hostname.split('.')[0]); return { bytes: 65536, restarts: 0 } },
    ytWebmReserve: async () => { calls.push('webm'); throw Object.assign(new Error('webm down'), { code: 'EBADLINK' }) },
    ytDownloadViaYtdlp: (vid, out, q, done) => { calls.push('cli:' + vid); done(null) },
    withFallback: async (artist, title, fn) => new Promise((resolve, reject) => {
      Promise.resolve(fn(id, (err, value) => err ? reject(err) : resolve(value), false)).catch(reject)
    }),
    ...overrides,
  }
  const names = ['ytDirectKey', 'rememberUrl', 'ytFormat', 'ytDownload']
  const code = names.map(n => {
    const m = src.match(new RegExp('^(?:async )?function ' + n + '\\([^]*?^}', 'm'))
    assert.ok(m, 'function found: ' + n)
    return m[0]
  }).join('\n')
  const fn = vm.runInNewContext('(() => {\n' + code + '\nreturn ytDownload\n})()', ctx)
  return { ctx, calls, download: fn, id }
}

test('ECONNRESET on primary node switches to sibling rr mirror before CLI or WebM reserve', async () => {
  const { ctx, calls, download } = makeContext()
  ctx.withFallback = async (artist, title, fn) => new Promise((resolve, reject) => {
    Promise.resolve(fn('fa5IWHDbftI', (err, value) => err ? reject(err) : resolve(value), false)).catch(reject)
  })
  // параллельный fetchUrl не должен качать мёртвый узел при транспортной ошибке sink
  ctx.parallelFetch = async (url) => { calls.push('fetch:' + new URL(url).hostname.split('.')[0]); return { bytes: 65536, restarts: 0 } }
  const sinkCalls = []
  const sink = async (url) => {
    const host = new URL(url).hostname
    sinkCalls.push(host)
    if (host.startsWith('rr5')) throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' })
    return true
  }
  const result = await download('Artist', 'Song', 'track.m4a', 'high', 0, sink)
  assert.equal(result, 'track.m4a')
  assert.equal(sinkCalls[0], 'rr5---sn-jvhnu5g-gv8s.googlevideo.com')
  assert.equal(sinkCalls[1], 'rr2---sn-jvhnu5g-gv8s.googlevideo.com')
  assert.ok(!calls.some(c => c.startsWith('cli:')), 'yt-dlp CLI не вызывался: ' + JSON.stringify(calls))
  assert.ok(!calls.includes('webm'), 'WebM резерв не понадобился')
})

test('HTTP 403 EBADLINK on node tries same-video mirrors without extracting again', async () => {
  const { ctx, calls, download } = makeContext()
  let extracts = 0
  ctx.ytExtractUrl = async () => { extracts++; return { url: 'https://rr8---sn-test.googlevideo.com/videoplayback?sig=1', ext: 'm4a' } }
  const hosts = []
  const sink = async (url) => {
    const host = new URL(url).hostname
    hosts.push(host)
    if (host.startsWith('rr8')) throw Object.assign(new Error('CDN ответил 403'), { code: 'EBADLINK', httpStatus: 403 })
    return true
  }
  const result = await download('Artist', 'Song', 'track.m4a', 'high', 0, sink)
  assert.equal(result, 'track.m4a')
  assert.deepEqual(hosts.slice(0, 2), ['rr8---sn-test.googlevideo.com', 'rr2---sn-test.googlevideo.com'])
  assert.equal(extracts, 1, 'переизвлечения ради зеркала не было')
  assert.ok(!calls.some(c => c.startsWith('cli:')), 'CLI не вызывался')
})

test('directTried race failure still rescues via mirror instead of jumping straight to yt-dlp', async () => {
  const { ctx, calls, download } = makeContext()
  const dead = Object.assign(new Error('CDN ответил 403'), { code: 'EBADLINK', httpStatus: 403 })
  const sink = async (url) => {
    if (new URL(url).hostname.startsWith('rr5')) throw dead
    return true
  }
  sink.race = async (m4aFn) => {
    try { await m4aFn({}) } catch (e) { throw Object.assign(e, { directTried: true }) }
    throw dead
  }
  const result = await download('Artist', 'Song', 'track.m4a', 'high', 0, sink)
  assert.equal(result, 'track.m4a')
  assert.ok(!calls.some(c => c.startsWith('cli:')), 'после зеркала CLI не нужен: ' + JSON.stringify(calls))
})

test('directTried после 403 на всех зеркалах переизвлекает visionos, а не падает сразу в CLI', async () => {
  const clients = []
  const { ctx, calls, download } = makeContext({
    ytExtractUrl: async (_id, _fmt, _prio, _vid, _q, _exp, client) => {
      clients.push(client || 'default')
      return { url: 'https://cdn.example/' + (client || 'default'), ext: 'm4a', headers: { 'User-Agent': 'UA-' + (client || 'default') } }
    },
    parallelFetch: async (url) => {
      if (url !== 'https://cdn.example/visionos') throw Object.assign(new Error('CDN ответил 403'), { code: 'EBADLINK', httpStatus: 403 })
      return { bytes: 65536, parallel: 1, restarts: 0 }
    },
  })
  ctx.download = undefined
  const fsReal = fs
  ctx.fs = { ...fsReal, renameSync() {}, existsSync: () => true }
  const result = await download('Artist', 'Song', 'track.m4a', 'high', 0, null)
  assert.equal(result, 'track.m4a')
  assert.deepEqual(clients, ['default', 'visionos'])
  assert.ok(!calls.some(c => c.startsWith('cli:')), 'CLI не вызывался: ' + JSON.stringify(calls))
})

test('mirrors are never used after response already started', async () => {
  const { download } = makeContext()
  let mirrorHit = false
  const sink = async (url) => {
    sink.started = true
    sink.response = { headersSent: true }
    if (!new URL(url).hostname.startsWith('rr5')) mirrorHit = true
    throw Object.assign(new Error('CDN ответил 403'), { code: 'EBADLINK', httpStatus: 403 })
  }
  await assert.rejects(download('Artist', 'Song', 'track.m4a', 'high', 0, sink))
  assert.equal(mirrorHit, false)
})

test('non-rr hosts never produce mirror URLs', async () => {
  const { ctx, download } = makeContext()
  ctx.withFallback = async (artist, title, fn) => new Promise((resolve, reject) => {
    fn('fa5IWHDbftI', (err, value) => err ? reject(err) : resolve(value), false).catch(reject)
  })
  ctx.ytExtractUrl = async () => ({ url: 'https://cdn.example.com/audio.m4a', ext: 'm4a' })
  const urls = []
  const sink = async (url) => { urls.push(url); throw Object.assign(new Error('403'), { code: 'EBADLINK' }) }
  await download('Artist', 'Song', 'track.m4a', 'high', 0, sink).catch(() => null)
  assert.ok(urls.every(u => u === 'https://cdn.example.com/audio.m4a'), 'для чужого хоста зеркал нет: ' + JSON.stringify(urls))
})

test('SoundCloud lookup receives budgetMs and defaults to 7s budget constant', async () => {
  const m = src.match(/^async function scFindTrack\([^]*?^}/m)
  assert.ok(m)
  const seen = []
  const ctx = {
    scReleaseKey: (a, b, q) => [a, b, q].join('|'),
    scPickCache: new Map(),
    scHealth: { paused: () => false, report() {} },
    releaseRef: () => null,
    scSearch: async (q, n, timeout) => { seen.push(timeout); return [] },
    SC_FALLBACK_BUDGET_MS: Number(process.env.SC_FALLBACK_BUDGET_MS || 7000),
    console: { log() {} },
  }
  const find = vm.runInNewContext('(' + m[0] + ')', ctx)
  assert.equal(await find('A', 'T', 'high', false, 5500), '')
  assert.equal(await find('A', 'T', 'high', false), '')
  assert.deepEqual(seen, [5500, 7000])
  assert.ok(src.includes("Number(process.env.SC_FALLBACK_BUDGET_MS || 7000)"))
})

test('solo fallback is verified only against matching independent release metadata', async () => {
  const { verifiedReserve } = await import('./yt-query.mjs')
  const { scMatchTrack } = await import('./sc-direct.mjs')
  const release = src.match(/^function releaseRef\([^]*?^}/m)[0]
  const find = src.match(/^async function scFindTrack\([^]*?^}/m)[0]
  const reference = { artist: 'Fixture', title: 'Song', duration: 108, id: 'itunes:1' }
  for (const [duration, rows, want, deezer] of [
    [108, [reference], true],
    [140, [reference], false],
    [108, [], false, []],
    [108, [], true, [reference]],
    [108, [reference, { ...reference, id: 'itunes:2', duration: 140 }], false],
  ]) {
    const track = { artist: 'Fixture', title: 'Song', duration, url: 'https://fixture.invalid/song' }
    const scPickCache = new Map()
    let lookups = 0
    const api = vm.runInNewContext(release + '\n' + find + '\n({ releaseRef, scFindTrack })', {
      releaseRefs: new Map(), scPickCache, scReleaseKey: (a, b, q) => [a, b, q].join('|'),
      firstArtist: a => a, itunesSearch: async () => { lookups++; return rows }, verifiedReserve, scMatchTrack,
      deezerSearch: async () => { assert.ok(deezer); return deezer },
      scHealth: { paused: () => false, report() {} }, scSearch: async () => [track], console: { log() {} },
    })
    assert.equal(await api.releaseRef('Fixture', 'Song'), null)
    assert.equal(lookups, 0)
    await api.scFindTrack('Fixture', 'Song', 'high', false, 7000)
    assert.equal(lookups, 1)
    assert.equal(scPickCache.get('Fixture|Song|high')?.verified ?? false, want)
  }
})
