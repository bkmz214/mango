import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { Writable } from 'node:stream'
import { createLimiter } from './yt-limiter.mjs'
import { CLIENT_GONE, waitForDelivery } from './delivery-wait.mjs'
import * as resolve from './yt-resolve.mjs'
import { AsyncLocalStorage } from 'node:async_hooks'
import * as query from './yt-query.mjs'

const file = new URL('./hub-server.mjs', import.meta.url)
const src = fs.readFileSync(file, 'utf8')
const section = (a, b) => src.slice(src.indexOf(a), src.indexOf(b, src.indexOf(a)))
const pick = section('function ytmCandidates(', 'function ytWatch(')
const warm = section('function followWarm(', '  return job') + '  return job\n}'
const route = section('  const foreground = req.method', '  const ytBusy =') + section('  if (ytBusy || !cacheFileOk(file))', '\n  return sendPublishedAudio(')
const rows = [
  {id:'original', title:'Song', channel:'Artist - Topic', duration:182},
  {id:'wrong', title:'Song', channel:'Someone - Topic', duration:182},
  {id:'short', title:'Song', channel:'Artist - Topic', duration:115},
  {id:'another', title:'Artist - Song (Official Audio)', duration:182},
]
function context(parallel = 1, source = 'hybrid') {
  return vm.createContext({ ...resolve, ...query, fs, setTimeout, clearTimeout, process:{env:{YT_AUDIO_BUDGET:'350'}},
    waitForDelivery, CLIENT_GONE,
    YT_SEARCH_SOURCE:source, YT_PRIO_WARM:2, YT_PRIO_PLAY:0, ytLimiter:createLimiter({parallel}),
    releaseRefs:new Map(), scReleaseKey:(a,b,q)=>[a,b,q].join('|'), itunesSearch:async()=>[], deezerSearch:async()=>[],
    playback: new AsyncLocalStorage(), deliveryEvent(){}, MISS_TTL:1800000,
    extractor:()=>({extract:async()=>({ok:true,candidates:rows})}), ytmState:{downUntil:0},
    resolveCache:{}, deadVideos:new Set(), ytSearchSrc:new Map(), rememberResolve(){},
    ytDownloading:new Map(), ytWarming:new Map(), warmLimit:2, cacheFileOk:()=>false,
    artist:'Artist', title:'Song', file, quality:'high', ytBusy:false,
    unplayableWave:{ remove(){}, add(){} },
    req:{method:'GET', headers:{range:'bytes=0-4095'}}, url:new URL('http://localhost/yt-audio?prepare=1'),
    json:(res,code)=>{res.code=code},
  })
}

test('queued playback preserves the requesting trace, not the previous slot', async () => {
  const ctx = context()
  const read = () => ctx.playback.getStore()
  const run = id => ctx.playback.run(id, () => ctx.ytLimiter.run(read))
  assert.deepEqual(await Promise.all([run('one'),run('two')]), ['one','two'])
})

test('выбор ролика: длительность релиза отсекает одноимённую чужую запись (m.o.v.e — Days)', async () => {
  const ctx = context(1, 'video')
  Object.assign(ctx, {
    artist: 'm.o.v.e', title: 'Days(オリジナル)',
    itunesSearch: async () => [{ id: 'itunes:893959855', artist: 'm.o.v.e', title: 'Days(オリジナル)', duration: 309.947 }],
    extractor: () => ({ extract: async () => ({ ok: true, candidates: [
      { id: 'wrong279', title: 'DAYS', channel: 'm.o.v.e - Topic', duration: 279 },
      { id: 'right311', title: '[HD] m.o.v.e./Days', channel: 'Initial D Media', duration: 311 },
    ] }) }),
  })
  const hit = await vm.runInContext(`${pick}\nytPick(artist,title)`, ctx)
  assert.equal(hit.id, 'right311')
})

test('manual retry ignores a cached miss, automatic recovery does not', async () => {
  const ctx = context()
  ctx.resolveCache['artist|song'] = {miss:true,at:Date.now()}
  const run = vm.runInContext(`${pick}\n() => ytPick(artist,title)`,ctx)
  await assert.rejects(run(), /ни один кандидат/)
  assert.equal((await ctx.playback.run({retry:true},run)).id,'original')
})

test('CLI fallback requests UTF-8 stdout even on Windows with a legacy code page', async () => {
  const ctx = context(1, 'video')
  ctx.extractor = () => ({extract: async () => ({ok:false,error:'offline'})})
  ctx.pyBin = () => 'python'
  ctx.sslCertFile = 'test'
  ctx.__resolveFlush = true
  let encoding
  ctx.execFile = (_, args, options, done) => {
    encoding = options.env.PYTHONIOENCODING
    done(null, '')
  }
  await assert.rejects(vm.runInContext(`${pick}\nytPick('T-Fest','Одно я знал / Выдох')`, ctx))
  assert.equal(encoding, 'utf-8')
})

for (const reason of ['empty','rejected','unavailable']) test(`resolve miss: ${reason}`, async () => {
  const ctx = context(1,'video')
  ctx.__resolveFlush = true
  ctx.extractor = () => ({extract: async () => reason === 'unavailable' ? {ok:false,error:'offline'} : {ok:true,candidates:reason === 'empty' ? [] : [rows[1]]}})
  ctx.searchCliVariants = async () => null
  await assert.rejects(vm.runInContext(`${pick}\nytPick(artist,title)`,ctx))
  assert.equal(ctx.resolveCache['artist|song']?.reason,reason === 'unavailable' ? undefined : reason)
})

test('hybrid: one extractor slot serves consecutive pairs of cold prepare requests', async () => {
  const ctx = context()
  // В начале оба слота заняты ещё не завершившимся автопрогревом.
  for (const key of ['a','b']) {
    ctx.ytWarming.set(key, new Promise(resolve=>setTimeout(()=>{
      ctx.ytWarming.delete(key)
      resolve()
    },900)))
  }
  const request = vm.runInContext(`${pick}\n${warm}\nasync function ytDownload(artist,title,file,q,prio,sink,state) {
    const hit = await ytPick(artist,title,prio)
    if (hit.id !== 'original') throw Error('wrong video')
    state.attempt = {file, size:fs.statSync(file).size, end:4096}
    await new Promise(r=>setTimeout(r,100))
  }\n(async (key,res)=>{${route}\n})`,ctx)
  async function prepare(key) {
    const chunks = []
    const res = new Writable({write(chunk,_,done){ chunks.push(chunk); done() }})
    res.writeHead = code => Object.assign(res,{code,headersSent:true})
    await request(key,res)
    return [res.code,Buffer.concat(chunks).length]
  }
  const hold = setTimeout(()=>{},3000)
  try {
    const results = []
    for (let i=0;i<6;i+=2) results.push(...await Promise.all([prepare(i),prepare(i+1)]))
    console.log('prepare [status,bytes]',results)
    assert.deepEqual(results,Array(6).fill([206,4096]))
    assert.equal(ctx.ytWarming.size,0)
  } finally {clearTimeout(hold)}
})
test('Play повышает приоритет уже ожидающего трека без повторного запуска, probe его не повышает', async () => {
  const ctx = context()
  const gate = Promise.withResolvers()
  const calls = []
  const warmLane = ctx.ytWarmLimiter = createLimiter({parallel:1})
  ctx.ytPlayLimiter = createLimiter({parallel:1})
  const blocker = warmLane.run(() => gate.promise)
  const limiter = section('const ytLimiter = {', '\n}') + '\n}'
  const run = vm.runInContext(`${limiter}\n${warm}\nfunction ytDownload(a,b,c,d,prio) {
    return ytLimiter.run(() => record(), prio)
  }
  (get) => {
    const job = warmFile('key',artist,title,file,quality)
    return [job, pendingYtFile('key',get), job.warm.priority]
  }`, Object.assign(ctx, {record: () => calls.push('selected')}))
  try {
    const [job, probe, before] = run(false)
    assert.equal(before,ctx.YT_PRIO_WARM)
    assert.equal(job,probe)
    assert.equal(warmLane.stats.queued,1)
    const [same, play, after] = run(true)
    assert.equal(same,job)
    assert.equal(play,job)
    assert.equal(after,ctx.YT_PRIO_PLAY)
    assert.equal(warmLane.stats.queued,0)
    await play
    assert.deepEqual(calls,['selected'])
  } finally { gate.resolve(); await blocker }
})

test('Play после истечения прогрева: один повтор того же ID для двух слушателей', async () => {
  const ctx = context(), calls = []
  const id = 'yhLEPbWvOJE'
  ctx.url = new URL('http://localhost/yt-audio?ytId=' + id)
  ctx.process.env.YT_PROGRESSIVE = '0'
  const gate = Promise.withResolvers()
  const pending = Object.assign(gate.promise, { warm: {promote() {}} })
  ctx.ytWarming.set(id, pending)
  ctx.ytDownload = async (...args) => { calls.push([args[4], args[7]]); return ctx.file }
  const play = vm.runInContext(`${warm}\n(async (key,res)=>{${route}\nreturn 'ready'})`, ctx)
  const listeners = [play(id, {}), play(id, {})]
  ctx.ytWarming.delete(id)
  gate.reject(Object.assign(Error('timeout'), { code: 'YT_QUEUE_EXPIRED' }))
  assert.deepEqual(await Promise.all(listeners), ['ready', 'ready'])
  assert.deepEqual(calls, [[ctx.YT_PRIO_PLAY, id]])
})

for (const source of ['video','hybrid','cli']) test(`${source}: reject unrelated fallback video`,async()=>{
  const hit = source === 'cli' ? await query.searchCliVariants('Artist','Song',async()=>rows)
    : await vm.runInContext(`${pick}\nytPick(artist,title)`,context(2,source))
  assert.equal(hit.id,'original')
  assert.deepEqual([...hit.alt],['another'])
})

test('temporary transport errors do not blacklist the video for the entire session',async()=>{
  const ctx = context()
  const tryIds = vm.runInContext(section('const YT_TRY_MAX =', 'async function withFallback(')+'\ntryIds',ctx)
  for (const code of ['ECONNRESET','ETIMEDOUT','NOT_MUSIC']) {
    await assert.rejects(tryIds([code],(_,done)=>done(Object.assign(Error(code),{code}))))
  }
  assert.deepEqual([...ctx.deadVideos],['NOT_MUSIC'])
})

test('cached best survives, unverified legacy alternatives do not',()=>{
  const load = vm.runInNewContext(`(${resolve.loadResolveCache})`,{
    fs:{readFileSync:()=>JSON.stringify({song:{id:'original',alt:['wrong'],v:resolve.RESOLVE_VERSION,at:Date.now()}})},
    TTL_MS:60000, RESOLVE_VERSION:resolve.RESOLVE_VERSION,
  })
  const hit = load('fixture').song
  assert.equal(hit.id,'original')
  assert.equal(hit.alt?.length || 0,0)
})

for (const cached of [false, true]) test(`catalog: reject unrelated In The City before download (cached=${cached})`, async () => {
  const ctx = context()
  const title = 'In The City'
  const artist = 'Basstripper'
  const wrong = { id: 'RLoWokMw4rM', title, channel: 'Costa', duration: 345 }
  const correct = { id: 'pu-I1qlsiXg', title: 'Basstripper - In The City', channel: 'Basstripper', duration: 157 }
  if (cached) ctx.resolveCache['basstripper|in the city'] = { id: wrong.id, title, dur: 345, v: 7, at: Date.now() }
  ctx.extractor = () => ({ extract: async ({ mode }) => ({ ok: true, candidates: mode === 'ytm' ? [
    wrong, { id: '6Ou9CsNR6JA', title, channel: 'WATT$', duration: 141 },
    { id: 'FPgj-amKRGw', title: 'Greedy', channel: artist, duration: 275 },
  ] : [correct] }) })
  const hit = await vm.runInContext(`${pick}\nytPick`, ctx)(artist, title)
  assert.equal(hit.id, correct.id)
  assert.deepEqual([...hit.alt], [])
})

test('catalog: only current WebM passport allows a cached range response', () => {
  const ctx=context(), id='fa5IWHDbftI'
  let stamp={id,v:resolve.RESOLVE_VERSION}, range
  Object.assign(ctx,{path:{join:(...args)=>args.join('/')}, cacheFileOk:name=>name.endsWith('.webm'), fs:{
    readFileSync:()=>JSON.stringify(stamp),statSync:()=>({size:65536}),
    createReadStream:(name,options)=>{range=[name,options.start,options.end];return {on(){},pipe(){}}},
  }})
  const [choose,send]=vm.runInContext(['ytCachePath','sendPublishedAudio'].map(name=>src.match(new RegExp('^function '+name+'\\([^]*?^}', 'm'))[0]).join('\n')+'\n;[ytCachePath,sendPublishedAudio]',ctx)
  const cached=()=>choose('cache','track',null,()=>id)
  assert.equal(cached(),'cache/track.webm')
  const res={on(){},writeHead(code,headers){Object.assign(this,{code,headers})}}
  send(ctx.req,res,ctx.url,'track',cached())
  assert.equal(res.code,206)
  assert.equal(res.headers['Content-Type'],'audio/webm')
  assert.equal(res.headers['Content-Range'],'bytes 0-4095/65536')
  assert.deepEqual(range,['cache/track.webm',0,4095])
  for(stamp of [null,{id,v:6},{id:'other',v:resolve.RESOLVE_VERSION}]) assert.equal(cached(),'cache/track.m4a')
})

test('catalog: reconsider previously accepted speed variant and unverified alternatives',async()=>{
  const ctx=context(2)
  ctx.resolveCache['artist|song']={id:'wrong',title:'Song (sped up)',artistCheck:1,alt:['short']}
  const hit=await vm.runInContext(`${pick}\nytPick(artist,title)`,ctx)
  assert.equal(hit.id,'original')
  assert.deepEqual([...hit.alt],['another'])
})

test('catalog: obtain WebM metadata for the resolved music video without an explicit ytId', async () => {
  const ctx = context()
  const id = 'fa5IWHDbftI'
  let requested
  ctx.extractor = () => ({ extract: async options => {
    requested = options.webm
    return {ok:true, id, url:'m4a', categories:['Music'], webm:options.webm ? {id} : undefined}
  } })
  const extract = vm.runInContext(section('class NotMusicError', 'function rememberUrl(')+'\nytExtractUrl',ctx)
  const result = await extract(id,'m4a',0)
  assert.equal(requested,true)
  assert.equal(result.webm.id,id)
})

test('catalog: M4A failure uses known same-video WebM before CLI and publishes its passport', async () => {
  const ctx = context()
  const id = 'fa5IWHDbftI', calls = [], passports = new Map()
  const meta = {id, format:'251', size:65536, url:'https://example.invalid/audio'}
  const error = Object.assign(Error('HTTP 503'),{code:'ESLOWNODE',httpStatus:503})
  Object.assign(ctx,{
    NO_MATCH:'no match',
    process:{env:{}}, YT_FETCH_PARALLEL:2, ytUrlCache:new Map(), path:{dirname:()=>''}, C:{paths:{}},
    fs:{rmSync(){},writeFileSync(file,data){passports.set(file,JSON.parse(data))}},evictYtCache(){},console:{log(){}},
    ytPick:async()=>({id,alt:['other']}), ytExtractUrl:async()=>({url:'m4a',ext:'m4a',webm:meta}),
    parallelFetch:async()=>{calls.push('retry');throw error},
    ytWebmReserve:async (selected,out,prio,deadline,attempt,m)=>{calls.push([selected,m?.id]);return 'track.webm'},
    ytDownloadViaYtdlp:(selected,out,q,done)=>{calls.push('cli');done(error)},
  })
  const funcs=['ytDirectKey','rememberUrl','ytFormat','ytDownload'].map(name=>src.match(new RegExp('^(?:async )?function '+name+'\\([^]*?^}', 'm'))[0]).join('\n')
  const download=vm.runInContext(section('const YT_TRY_MAX =','// Клиент YouTube')+funcs+'\nytDownload',ctx)
  const file=await download('Daft Punk','One More Time','track.m4a','high',0,async()=>{throw error})
  assert.equal(file,'track.webm')
  assert.deepEqual(calls,[[id,id]])
  assert.equal(passports.get(file+'.json')?.id,id)
  assert.equal(passports.get(file+'.json')?.v,resolve.RESOLVE_VERSION)
  assert.equal(ctx.ytUrlCache.size,0)
})

for (const mode of ['both-403','different-id','same-id','started','multi','cli-failed']) test(`catalog transport: ${mode}`,async()=>{
  const ctx=context(), calls=[], id='fa5IWHDbftI'
  const denied=Object.assign(Error('HTTP 403'),{code:'EBADLINK',httpStatus:403})
  const sink=async()=>{calls.push('m4a');throw denied}
  Object.assign(ctx,{
    process:{env:{}},NO_MATCH:'miss',YT_FETCH_PARALLEL:2,YT_403_PAUSE_MS:0,ytUrlCache:new Map(),path:{dirname:()=>''},C:{paths:{}},
    fs:{rmSync(){},writeFileSync(){}},evictYtCache(){},console:{log(){}},
    ytPick:async()=>{calls.push('pick');return {id}},
    ytExtractUrl:async()=>({url:'fresh',ext:'m4a',multi:mode==='multi',webm:{id,format:'251',size:65536,url:'https://example.invalid/audio'}}),
    parallelFetch:async url=>{calls.push(url);return {bytes:65536}},
    ytWebmReserve:async (...args)=>{calls.push(args[7]?'direct':'webm-cli');if(mode==='started')sink.started=true;throw denied},
    ytDownloadViaYtdlp:(selected,out,q,done)=>{calls.push('cli:'+selected);done(mode==='cli-failed'?denied:null)},
  })
  const funcs=['ytDirectKey','rememberUrl','ytFormat','ytDownload'].map(name=>src.match(new RegExp('^(?:async )?function '+name+'\\([^]*?^}', 'm'))[0]).join('\n')
  const download=vm.runInContext(section('const YT_TRY_MAX =','// Клиент YouTube')+funcs+'\nytDownload',ctx)
  if(mode.endsWith('-id')) ctx.rememberUrl('Artist','Song','old',null,mode==='same-id'?id:'other')
  const job=download('Artist','Song','track.m4a','high',0,sink)
  if(mode==='started'||mode==='cli-failed')await assert.rejects(job)
  else await job
  if(mode==='multi')assert.ok(!calls.includes('cli:'+id))
  else if(mode==='started')assert.deepEqual(calls,['pick','m4a','direct'])
  else if(mode==='same-id')assert.deepEqual(calls,['pick','old'])
  else assert.deepEqual(calls,['pick','m4a','direct','cli:'+id])
})

test('People & Blogs is rejected for automatic matching, not for explicit YouTube ID',async()=>{
  const ctx = context()
  ctx.extractor = ()=>({extract:async()=>({ok:true,id:'yhLEPbWvOJE',url:'selected',categories:['People & Blogs']})})
  const extract = vm.runInContext(section('class NotMusicError', 'function rememberUrl(')+'\nytExtractUrl',ctx)
  await assert.rejects(extract('yhLEPbWvOJE','m4a',0),{code:'NOT_MUSIC'})
  assert.equal((await extract('yhLEPbWvOJE','m4a',0,'yhLEPbWvOJE')).url,'selected')
  // Последний кандидат без альтернатив: не-музыкальная метка не должна оставлять трек без звука.
  assert.equal((await extract('yhLEPbWvOJE','m4a',0,null,null,Infinity,'',true)).url,'selected')
})

test('NOT_MUSIC: последний кандидат получает разрешение играть не-музыкальную метку',async()=>{
  const ctx = context()
  const tryIds = vm.runInContext(section('const YT_TRY_MAX =', 'async function withFallback(')+'\ntryIds',ctx)
  const seen = []
  const value = await tryIds(['music-candidate','indie-upload'], (id, done, more, allowNonMusic) => {
    seen.push([id, more, allowNonMusic])
    if (id === 'music-candidate') return done(Object.assign(new Error('busy'), { code: 'ESLOWNODE' }))
    done(null, { id, allowNonMusic })
  })
  assert.deepEqual(seen, [['music-candidate', true, false], ['indie-upload', false, true]])
  assert.deepEqual(value, { id: 'indie-upload', allowNonMusic: true })
})

for (const fail of [false,true]) test(`cold stream rejected: refresh same ID and forget failed URL (fail=${fail})`, async()=>{
  const ctx=context()
  const ids=[], requests=[]
  const error=Object.assign(Error('HTTP 503'),{code:'ESLOWNODE'})
  Object.assign(ctx,{
    YT_FETCH_PARALLEL:2, ytUrlCache:new Map(), path:{dirname:()=>''}, C:{paths:{}},
    fs:{rmSync(){},writeFileSync(){}},evictYtCache(){},console:{log(){}},
    ytExtractUrl:async id=>{ids.push(id);return {url:`cdn-${ids.length}`,ext:'m4a'}},
    parallelFetch:async url=>{requests.push(url);if(fail || url==='cdn-1') throw error;return {bytes:4096}},
    ytDownloadViaYtdlp:(id,out,q,done)=>done(error),
  })
  const funcs=['ytDirectKey','withFallback','rememberUrl','ytFormat','ytDownload'].map(name=>src.match(new RegExp('^(?:async )?function '+name+'\\([^]*?^}', 'm'))[0]).join('\n')
  const download=vm.runInContext(funcs+'\nytDownload',ctx)
  const job=download('VATORO','Hardtekk','file','high',0,async url=>{requests.push(url);throw error},null,'R708rOwuHSI')
  if (fail) await assert.rejects(job,{code:'ESLOWNODE'})
  else await job
  assert.deepEqual(ids,['R708rOwuHSI','R708rOwuHSI'])
  assert.deepEqual(requests,['cdn-1','cdn-2'])
  assert.equal(ctx.ytUrlCache.get('video:R708rOwuHSI')?.url,fail?undefined:'cdn-2')
})

for(const [msg,expected] of [['Video unavailable','unavailable'],['not available in your country','region'],['blocked it on copyright grounds','rights'],['HTTP Error 403: Forbidden',null],['Requested format is not available',null]])test('selected extract: '+msg,async()=>{
  const ctx=context(),id='yhLEPbWvOJE'
  Object.assign(ctx,{YT_PLAYER_CLIENT:'',extractor:()=>({extract:async()=>({ok:false,error:'ошибка извлечения YouTube'})}),pyBin:()=>'',ytWatch:()=>'',sslCertFile:'',process:{env:{}},execFile:(_,__,___,cb)=>cb(Error('failed'),'',`ERROR: [youtube] ${id}: ${msg}`)})
  const extract=vm.runInContext(section('class NotMusicError','function rememberUrl(')+'\nytExtractUrl',ctx)
  await assert.rejects(extract(id,'m4a',0,id),e=>(e.unavailableReason??null)===expected)
})
