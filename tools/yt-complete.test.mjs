import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'
import { createServer, get } from 'node:http'
import { runInNewContext } from 'node:vm'
import { Readable } from 'node:stream'
import { unavailableTracks } from './yt-query.mjs'

const source = readFileSync(new URL('./hub-server.mjs', import.meta.url), 'utf8')

test('запасной файл доступен cross-origin при обычном и диапазонном запросе', async () => {
  const from = source.indexOf('function streamFile(res, req, file)')
  const end = source.indexOf("\nif (url.pathname === '/sc-audio')", from)
  const streamFile = runInNewContext(`(${source.slice(from, end).trim()})`, {
    fs: { statSync, createReadStream: (_file, { start, end }) => Readable.from([Buffer.alloc(end - start + 1)]) },
  })
  const server = createServer((req, res) => streamFile(res, req, new URL(import.meta.url)))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    for (const [range, status] of [['', 200], ['bytes=0-15', 206], ['bytes=999999999-', 416]]) {
      const headers = { Origin: 'http://127.0.0.1:12345', ...(range ? { Range: range } : {}) }
      const response = await fetch(`http://127.0.0.1:${server.address().port}/sc`, { headers })
      await response.arrayBuffer()
      assert.equal(response.status, status)
      assert.equal(response.headers.get('access-control-allow-origin'), '*', `HTTP ${status}`)
    }
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
})

test('поиск проверенного резерва запускается и для одного исполнителя с известным роликом', () => {
  const start = source.indexOf('    // Начинаем скачивание только при независимом подтверждении точного релиза.')
  const end = source.indexOf('      let publish', start)
  const condition = source.slice(start, end).trim().replace(/\{$/, 'return true')
  const starts = (query = '', ytId = null, cached = false) => runInNewContext(`(() => { ${condition}; return false })()`, {
    url: new URL(`http://localhost/?${query}`), ytId, fs: { existsSync: () => cached }, file: 'yt',
    artist: 'Solo', title: 'Track', resolveCache: { 'solo|track': { id: 'known' } },
  })
  assert.equal(starts(), true)
  assert.equal(starts('prepare=complete'), false)
  assert.equal(starts('prepare=availability'), false)
  assert.equal(starts('', 'explicit'), false)
  assert.equal(starts('', null, true), false)
})

test('проверенный резерв после возрастного отказа не ждёт прогрев YouTube', () => {
  const start = source.indexOf('    const readySc = ')
  const end = source.indexOf('    const preparedSc = readySc()', start)
  const now = Date.now()
  const pick = (hit, { ytId = null, youtube = false, cached = true, busy = true } = {}) => runInNewContext(`${source.slice(start, end)}\nreadySc()`, {
    ytId, key: 'yt', scKey: 'sc', file: 'youtube.m4a', fs: { existsSync: () => youtube },
    ytWarming: new Set(busy ? ['yt'] : []), ytDownloading: new Set(),
    scPickCache: new Map([['sc', { published: true, at: now, url: 'fixture', ...hit }]]),
    scCacheFile: () => 'reserve.m4a', scDownloading: new Set(), cacheFileOk: () => cached,
  })
  const checked = { verified: true, ageRejected: true }
  assert.equal(pick(checked), 'reserve.m4a')
  assert.equal(pick({ verified: true }), null)
  assert.equal(pick({ ageRejected: true }), null)
  assert.equal(pick(checked, { ytId: 'explicit' }), null)
  assert.equal(pick(checked, { youtube: true }), null)
  assert.equal(pick(checked, { cached: false }), null)
  assert.equal(pick({ ...checked, at: now - 7 * 3600000 }), null)
})

test('обрыв до заголовков открывает только проверенный готовый резерв', async () => {
  const from = source.indexOf('    const readySc = ')
  const to = source.indexOf('    const preparedSc = readySc()', from)
  const marker = '          // До заголовков: битый файл убираем и идём обычным путём.'
  const begin = source.indexOf(marker)
  const end = source.indexOf('\n        }', begin)
  const run = ({ verified = true, ytId = null, code = 'ECONNRESET', cached = true, req = {}, res = {}, streamFile = (_res, _req, file) => file } = {}) => runInNewContext(`(() => { ${source.slice(from, to)} ${source.slice(begin, end)} })()`, {
    ytId, key: 'yt', scKey: 'sc', file: 'primary', fs: { existsSync: () => false, rmSync() {} },
    ytWarming: new Set(['yt']), ytDownloading: new Set(), scDownloading: new Set(),
    scPickCache: new Map([['sc', { verified, published: true, at: Date.now(), url: 'fixture' }]]),
    scCacheFile: () => 'fixture.wav', cacheFileOk: () => cached, fresh: false, console: { log() {} },
    e: { code }, res, req, url: new URL('http://localhost/'), streamFile,
  })
  assert.equal(run(), 'fixture.wav')
  for (const input of [{ verified: false }, { ytId: 'explicit' }, { code: 'ETIMEDOUT' }, { cached: false }]) assert.equal(run(input), undefined)
  const streamStart = source.indexOf('function streamFile(res, req, file)')
  const streamEnd = source.indexOf("\nif (url.pathname === '/sc-audio')", streamStart)
  const data = Buffer.from('synthetic local data')
  const streamFile = runInNewContext(`(${source.slice(streamStart, streamEnd).trim()})`, {
    fs: { statSync: () => ({ size: data.length }), createReadStream: (_file, { start, end }) => Readable.from([data.subarray(start, end + 1)]) },
  })
  let upstreamRequests = 0
  const upstream = createServer(req => { upstreamRequests++; req.socket.destroy() })
  const client = createServer((req, res) => {
    get(`http://127.0.0.1:${upstream.address().port}`, () => res.writeHead(502).end())
      .on('error', ({ code }) => {
        run({ code, req, res, streamFile })
        if (!res.headersSent) res.writeHead(502).end()
      })
  })
  await Promise.all([upstream, client].map(server => new Promise(resolve => server.listen(0, '127.0.0.1', resolve))))
  try {
    const response = await fetch(`http://127.0.0.1:${client.address().port}`, { headers: { Range: 'bytes=0-8' } })
    assert.equal(response.status, 206)
    assert.equal(await response.text(), 'synthetic')
    assert.equal(upstreamRequests, 1)
  } finally {
    await Promise.all([upstream, client].map(server => new Promise(resolve => server.close(resolve))))
  }
})

const start = source.indexOf("if (url.searchParams.get('prepare') === 'complete')")
let depth = 0
let end = start
for (; end < source.length; end++) {
  if (source[end] === '{') depth++
  else if (source[end] === '}' && --depth === 0) { end++; break }
}
const handler = `
  const validTrace = () => false
  const pendingYtFile = key => ytWarming.get(key) || ytDownloading.get(key)
  const warmFile = () => null
  ${source.slice(start, end)}
`

test('NESS: таймаут резерва не закрывает повтор, два завершённых промаха дают 424', () => {
  const from = source.indexOf('if (!scUrl) {', source.indexOf("deliveryEvent('soundcloud')"))
  const branch = source.slice(from, source.indexOf('\n        }', from) + 10)
  const unavailableAudio = unavailableTracks()
  const scKey = 'SHIZODANCE, DXNOHU|NESS'
  const bans = []
  const result = scUrl => runInNewContext(`(() => { ${branch} })()`, {
    unavailableAudio, scKey, scUrl, e: new Error('miss'), NO_MATCH: 'miss', YT_SEARCH_SOURCE: 'video',
    artist: 'artist', title: 'title',
    isDefinitiveMiss: err => err?.message === 'miss', unplayableWave: { add: (...args) => bans.push(args) },
  })
  assert.equal(result(null).status, 503)
  assert.equal(unavailableAudio.has(scKey), false)
  assert.equal(bans.length, 0, 'резерв не ответил — это не повод банить трек надолго')
  assert.equal(result('').status, 424)
  assert.equal(unavailableAudio.has(scKey), true)
  assert.equal(bans.length, 1, 'подтверждённое «нет в обоих источниках» банится надолго')
  assert.equal(bans[0][0], 'artist')
  assert.equal(bans[0][1], 'title')
  assert.equal(bans[0][2].dead, true)
})

test('возрастной отказ без совпадения в резерве сохраняет причину', () => {
  const from = source.indexOf('if (!scUrl) {', source.indexOf("deliveryEvent('soundcloud')"))
  const branch = source.slice(from, source.indexOf('\n        }', from) + 10)
  const result = runInNewContext(`(() => { ${branch} })()`, {
    scUrl: '', scKey: 'artist|title', unavailableAudio: unavailableTracks(),
    e: Object.assign(new Error('age restricted'), { unavailableReason: 'age' }),
    NO_MATCH: 'miss', YT_SEARCH_SOURCE: 'video',
    isDefinitiveMiss: () => true, unplayableWave: { add() {} },
  })
  assert.equal(result.status, 403)
  assert.match(result.error, /подтверждение возраста/i)
})

test('промах, появившийся в процессе ожидания, возвращает 424 вместо 404', async () => {
  let status, missing = false
  const warming = new Map()
  const ctx = {url:new URL('http://localhost/yt-audio?prepare=complete'), artist:'Band', title:'Song',
    key:'track', file:'track.m4a', audioDir:'', ytId:null, ytWarming:warming, ytDownloading:new Map(), resolveCache:{},
    ytCachePath:()=> 'track.m4a', cacheFileOk:()=>false, readySc:()=>null, scKey:'track', unavailableAudio:{has:()=>missing},
    setTimeout,clearTimeout,res:{writeHead(code){status=code},end(){}}}
  const writing = Promise.resolve().then(()=>warming.clear())
  writing.delivery = writing.then(()=>new Promise(resolve=>setTimeout(()=>{missing=true;resolve()},10)))
  warming.set('track',writing)
  await runInNewContext(`(async () => { ${handler} })()`,ctx)
  assert.equal(status,424)
})

test('готовность не подтверждает файл с другим ID или старой версией', async () => {
  let status, stamp
  const ctx = {url:new URL('http://localhost/yt-audio?prepare=complete'), artist:'Adele', title:'Hello',
    key:'track', file:'track.m4a', audioDir:'', ytId:null, ytWarming:new Map(), ytDownloading:new Map(), RESOLVE_VERSION:7,
    ytCachePath:()=> 'track.m4a', cacheFileOk:()=>true, resolveCache:{'adele|hello':{id:'correct'}},
    fs:{readFileSync:()=>JSON.stringify(stamp)}, res:{writeHead(code){status=code},end(){}}}
  const check = runInNewContext(`(async () => { ${handler} })`, ctx)
  for (const [id,v,expected] of [['wrong',7,404],['correct',6,404],['correct',7,204]]) {
    stamp={id,v}; await check(); assert.equal(status,expected)
  }
})

test('после отказа первого ролика кэш указывает на опубликованный запасной', async () => {
  const primary = {id:'first', title:'Hello', duration:295, alt:['second'], alternatives:[{id:'second', title:'Hello (Audio)', duration:296}]}
  const resolveCache = {'adele|hello':{...primary}}
  const code = source.slice(source.indexOf('const YT_TRY_MAX ='), source.indexOf('\n}', source.indexOf('async function withFallback(')) + 2)
  const run = runInNewContext(`${code}\nwithFallback`, {
    process:{env:{}}, ytPick:async()=>primary, resolveCache, deadVideos:new Set(),
    rememberResolve:(artist,title,hit)=>{resolveCache['adele|hello'] = hit},
  })
  const result = await run('Adele','Hello',(id,done)=>id==='first' ? done(Error('403')) : done(null,'file'), 0, null, true)
  assert.equal(result,'file')
  assert.equal(resolveCache['adele|hello'].id,'second')
  assert.equal(resolveCache['adele|hello'].duration,296)
})

for (const lane of ['ytWarming', 'ytDownloading']) {
  test(`${lane}: ожидание записи не означает промах кэша`, async () => {
    let status, published = false
    const ctx = {
      url: new URL('http://localhost/yt-audio?prepare=complete'),
      key: 'track', file: 'file', audioDir: '', ytId: 'test', ytWarming: new Map(), ytDownloading: new Map(),
      ytCachePath: () => 'file', cacheFileOk: () => published,
      res: { writeHead(code) { status = code }, end() {} },
      setTimeout(fn, ms) { assert.equal(ms, 14000); queueMicrotask(fn) }, clearTimeout() {},
    }
    const check = runInNewContext(`(async () => { ${handler} })`, ctx)
    ctx[lane].set(ctx.key, new Promise(() => {}))
    await check()
    assert.equal(status, 202)
    ctx[lane].clear()
    published = true
    await check()
    assert.equal(status, 204)
    published = false
    await check()
    assert.equal(status, 404)
  })
}
