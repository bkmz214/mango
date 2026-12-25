import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import path from 'node:path'
const src=fs.readFileSync(new URL('./hub-server.mjs',import.meta.url),'utf8')
const id='R708rOwuHSI'
for (const note of ['en-US English original (default)', 'ru Russian (default)', 'en-US English dubbed']) test('WebM: повтор с номером дорожки '+note, async t => {
  const dir=fs.mkdtempSync(path.join(import.meta.dirname,'webm-test-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  let streams=0, calls=0
  const reserve=vm.runInNewContext(src.match(/^async function ytWebmReserve\([^]*?^}/m)[0]+'\nytWebmReserve',{
    fs,Buffer,process,AbortSignal,AbortController,pyBin:()=>'',sslCertFile:'',ytWatch:x=>x,ytLimiter:{run:fn=>fn()},
    setTimeout,clearTimeout,async streamToResponse(){streams++;throw Error('expired')},
    execFile(_,args,options,cb){
      assert.equal(args[args.indexOf('-f')+1],'251-14')
      if(++calls===1)return cb(Error('HTTP Error 503'),'')
      const data=Buffer.alloc(65536);data.writeUInt32BE(0x1a45dfa3)
      fs.writeFileSync(args[args.indexOf('-o')+1],data)
      cb(null,`${id} 251-14 65536 ${note}`)
    },
  })
  const job=reserve(id,path.join(dir,'video.m4a'),0,Date.now()+12000,1,
    {id,format:'251-14',language:'en-US',original:true,size:65536,url:'https://cdn.invalid/a'})
  if(note.includes('original'))assert.equal(await job,path.join(dir,'video.webm'))
  else {await assert.rejects(job,/не оригинал/);assert.deepEqual(fs.readdirSync(dir),[])}
  assert.equal(streams,1);assert.equal(calls,2)
})
for(const mode of ['ok','different','partial','mp4','expired']) test('WebM reserve: '+mode,async t=>{
  const dir=fs.mkdtempSync(path.join(import.meta.dirname,'webm-test-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const file=path.join(dir,'video.m4a')
  let calls=0
  const reserve=vm.runInNewContext(src.match(/^async function ytWebmReserve\([^]*?^}/m)?.[0]+'\nytWebmReserve',{
    fs,Buffer,process,pyBin:()=>'',sslCertFile:'',ytWatch:x=>'watch:'+x,ytLimiter:{run:fn=>fn()},
    execFile(_,args,options,cb){
      calls++
      assert.equal(args.at(-1),'watch:'+id)
      assert.equal(args[args.indexOf('-f')+1],'251')
      const data=Buffer.alloc(65536)
      if(mode!=='mp4')data.writeUInt32BE(0x1a45dfa3)
      fs.writeFileSync(args[args.indexOf('-o')+1],data)
      cb(null,`${mode==='different'?'other':id} 251 ${mode==='partial'?70000:data.length}`)
    },
  })
  const job=reserve(id,file,0,Date.now()+(mode==='expired'?-1:8000))
  if(mode==='ok')assert.equal(await job,path.join(dir,'video.webm'))
  else await assert.rejects(job)
  assert.equal(calls,mode==='expired'?0:1)
  assert.deepEqual(fs.readdirSync(dir),mode==='ok'?['video.webm']:[])
})

for(const started of [false,true]) test(`WebM retry only before playback; started=${started}`,async()=>{
  const denied=Object.assign(Error('denied'),{code:'ESLOWNODE'})
  let webm=0, cli=0
  const fn=src.match(/^function ytDownload\([^]*?^}/m)[0]
  const download=vm.runInNewContext(`(${fn})`,{
    process:{env:{}},console:{log(){}},ytSearchSrc:new Map(),ytUrlCache:new Map(),YT_FETCH_PARALLEL:1,
    withFallback:(_,__,run)=>new Promise((resolve,reject)=>run(id,(e,x)=>e?reject(e):resolve(x))),
    ytDirectKey:()=>id,ytFormat:()=>'',rememberUrl(){},ytExtractUrl:async()=>({url:'url',ext:'m4a'}),
    ytWebmReserve:async()=>{webm++;throw denied},parallelFetch:async()=>{throw denied},
    fs:{rmSync(){}},ytDownloadViaYtdlp:(_,__,___,done)=>{cli++;done(denied)},
  })
  const sink=Object.assign(async()=>{throw denied},{started})
  await assert.rejects(download('a','t','track.m4a','high',0,sink,null,id),{code:'ESLOWNODE'})
  assert.equal(webm,started?0:1)
  assert.equal(cli,started?1:0)
})

for (const [reason, budget, expected] of [
  ['HTTP Error 503', 8000, 2], ['HTTP Error 403', 8000, 2], ['ECONNRESET', 8000, 2],
  ['timed out', 3100, 1], ['HTTP Error 429', 8000, 1], ['Video unavailable', 8000, 1],
  ['HTTP Error 503 twice', 12000, 2], ['queue', 8000, 1],
]) test('WebM: ограничение повтора и безопасный журнал: '+reason, async t => {
  const dir=fs.mkdtempSync(path.join(import.meta.dirname,'webm-test-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  let now=0, calls=0, queued=0
  const events=[]
  const reserve=vm.runInNewContext(src.match(/^async function ytWebmReserve\([^]*?^}/m)[0]+'\nytWebmReserve',{
    fs,Buffer,process,pyBin:()=>'',sslCertFile:'',ytWatch:x=>'watch:'+x,
    Date:{now:()=>now}, setTimeout(fn,ms){now+=ms; fn()},
    console:{log(tag,json){assert.equal(tag,'[yt-reserve]');events.push(JSON.parse(json))}},
    ytLimiter:{run(fn){if(++queued===2 && reason==='queue')now+=6000;return fn()}},
    execFile(_,args,options,cb){
      calls++
      assert.ok(options.timeout<=budget-now)
      assert.equal(args.at(-1),'watch:'+id)
      if(calls===1 || reason.endsWith('twice'))return cb(Error('https://example.invalid/private '+(reason==='queue'?'HTTP Error 503':reason)),'')
      const data=Buffer.alloc(65536);data.writeUInt32BE(0x1a45dfa3)
      fs.writeFileSync(args[args.indexOf('-o')+1],data)
      cb(null,`${id} 251 ${data.length}`)
    },
  })
  const job=reserve(id,path.join(dir,'video.m4a'),0,budget)
  if(expected===2 && !reason.endsWith('twice'))assert.equal(await job,path.join(dir,'video.webm'))
  else await assert.rejects(job)
  assert.equal(calls,expected)
  assert.ok(events.length>=calls)
  assert.doesNotMatch(JSON.stringify(events),/private|https|example|R708rOwuHSI/)
})

for (const mode of ['same','wrong-id','changed']) test('WebM 251 из первого извлечения: '+mode, async t => {
  const dir=fs.mkdtempSync(path.join(import.meta.dirname,'webm-test-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const meta={id,format:'251',size:65536,url:'https://cdn.invalid/a',modified:'1234'}
  let transfers=0, cli=0
  const reserve=vm.runInNewContext('('+src.match(/^async function ytWebmReserve\([^]*?^}/m)[0]+')',{
    AbortController,setTimeout,clearTimeout,
    fs,Buffer,process,AbortSignal,ytLimiter:{run:fn=>fn()},pyBin:()=>'',sslCertFile:'',ytWatch:x=>x,
    execFile(_,args,options,cb){cli++;cb(Error('unavailable'),'')},
    extractor:()=>({extract:async()=>({ok:true,id,webm:{...meta,url:'https://cdn.invalid/b',modified:mode==='changed'?'2345':'1234'}})}),
    async streamToResponse(url,file,res,opts){
      transfers++; assert.equal(url,meta.url);assert.equal(opts.webmSize,65536)
      assert.equal(await opts.refresh(),'https://cdn.invalid/b')
      const buf=Buffer.alloc(65536);buf.writeUInt32BE(0x1a45dfa3);fs.writeFileSync(file,buf)
    },
  })
  const job=reserve(id,path.join(dir,'video.m4a'),0,Date.now()+7000,1,{...meta,id:mode==='wrong-id'?'wrong':id})
  if(mode==='same') assert.equal(await job,path.join(dir,'video.webm'))
  else await assert.rejects(job)
  assert.equal(transfers,mode==='wrong-id'?0:1)
  assert.equal(cli,mode==='same'?0:1)
  assert.deepEqual(fs.readdirSync(dir),mode==='same'?['video.webm']:[])
})

test('WebM: после первого блока стартовый таймаут не обрывает поток', async t => {
  const dir=fs.mkdtempSync(path.join(import.meta.dirname,'webm-test-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const sink={response:{destroy(){}}}
  const reserve=vm.runInNewContext('('+src.match(/^async function ytWebmReserve\([^]*?^}/m)[0]+')',{
    fs,Buffer,process,AbortSignal,AbortController,setTimeout,clearTimeout,ytLimiter:{run:fn=>fn()},
    async streamToResponse(url,file,res,opts){
      assert.equal(opts.headerTimeout,3000)
      assert.equal(opts.timeout,3000)
      const block=Buffer.alloc(32768);block.writeUInt32BE(0x1a45dfa3)
      fs.writeFileSync(file,block);opts.onFirstByte()
      await new Promise(resolve=>setTimeout(resolve,1600))
      opts.signal.throwIfAborted()
      fs.appendFileSync(file,block)
    },
  })
  const meta={id,format:'251',size:65536,url:'https://cdn.invalid/a'}
  const file=await reserve(id,path.join(dir,'track.m4a'),0,Date.now()+1200,1,meta,sink,true)
  assert.equal(sink.started,true)
  assert.equal(fs.statSync(file).size,65536)
})

for(const mode of ['prefer','expire','fallback','started','other','recover-after-403']) test('WebM memory: '+mode,async()=>{
  let now=0, fail=false, started=false
  const calls=[], logs=[]
  const ctx={Date:{now:()=>now},process:{env:{}},console:{log:(...args)=>logs.push(args)},ytSearchSrc:new Map(),ytUrlCache:new Map(),YT_FETCH_PARALLEL:1,
    setTimeout:fn=>fn(),YT_403_PAUSE_MS:1200,parallelFetch:async()=>{throw Object.assign(Error('CDN ответил 403'),{code:'EBADLINK'})},
    fs:{writeFileSync(){}},path,evictYtCache(){},ytDirectKey:(_,__,v)=>v,ytFormat:()=>'',rememberUrl(){},
    withFallback:(_,__,run,p,v)=>new Promise((resolve,reject)=>run(v,(e,x)=>e?reject(e):resolve(x))),
    ytExtractUrl:async v=>({url:'https://private.invalid',ext:'m4a',webm:{id:v,format:'251',size:65536,url:'https://private.invalid'}}),
    ytWebmReserve:async(v,out,p,d,a,m,s,preferred)=>{
      calls.push('251')
      if(mode==='recover-after-403' && preferred) throw Object.assign(Error('CDN ответил 403'),{code:'EBADLINK',httpStatus:403})
      if(fail){s.started=started;throw Object.assign(Error('CDN ответил 504'),{code:'ESLOWNODE'})}
      return 'track.webm'
    },
  }
  const download=vm.runInNewContext(src.match(/^function ytDownload\([^]*?^}/m)[0]+'\nytDownload',ctx)
  const play=v=>download('a','t','track.m4a','high',0,async()=>{
    calls.push('140')
    if(!now)throw Object.assign(Error('CDN ответил 502'),{code:'ESLOWNODE'})
    if(mode==='recover-after-403')throw Object.assign(Error('CDN ответил 403'),{code:'EBADLINK',httpStatus:403})
    return true
  },null,v)
  assert.equal(await play(id),'track.webm');assert.deepEqual(calls,['140','251']);calls.length=0
  now=mode==='expire'?600001:100;fail=['started','fallback'].includes(mode);started=mode==='started'
  if(mode==='recover-after-403'){
    assert.equal(await play(id),'track.webm')
    assert.deepEqual(calls,['251','140','251'])
    return
  }
  if(started)await assert.rejects(play(id));else await play(mode==='other'?id.toLowerCase():id)
  assert.deepEqual(calls,mode==='fallback'?['251','140']:['expire','other'].includes(mode)?['140']:['251'])
  assert.match(JSON.stringify(logs),/http-502/);assert.doesNotMatch(JSON.stringify(logs),/private|R708rOwuHSI/)
})
