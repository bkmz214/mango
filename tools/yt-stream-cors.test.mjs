import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { streamToResponse } from './yt-stream.mjs'

test('прогрессивный ответ доступен плееру с другого порта до завершения загрузки', async t => {
  const dir = await mkdtemp(join(import.meta.dirname, 'stream-test-'))
  const file = join(dir, 'track.m4a')
  t.after(() => rm(dir, { recursive: true, force: true }))
  async function listen(handler) {
    const server = http.createServer(handler)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => { server.close(); server.closeAllConnections() })
    const port = server.address().port
    assert.notEqual(port, 4540)
    return `http://127.0.0.1:${port}`
  }
  let upstream, download
  const source = await listen((req, res) => {
    upstream = res
    res.writeHead(206, { 'Content-Range': 'bytes 0-7/8', 'Content-Length': 8 })
    res.write('abcd')
  })
  const hub = await listen((req, res) => {
    download = streamToResponse(source, file, res)
    download.catch(() => res.destroy())
  })
  let response
  try {
    response = await fetch(hub, { headers: { Origin: source, Range: 'bytes=0-' }, signal: AbortSignal.timeout(3000) })
  } finally { upstream?.end('efgh') }
  assert.equal(await response.text(), 'abcdefgh')
  assert.equal((await download).complete, true)
  assert.equal(await readFile(file, 'utf8'), 'abcdefgh')
  assert.equal(response.status, 206)
  assert.equal(response.headers.get('content-range'), 'bytes 0-7/8')
  assert.equal(response.headers.get('access-control-allow-origin'), '*')
})

for (const reset of [false, true]) test(`докачивается только хвост: ${reset ? 'разрыв соединения' : 'короткий ответ'}`, async t => {
  const dir = await mkdtemp(join(import.meta.dirname, 'stream-test-'))
  const file = join(dir, 'track.m4a')
  t.after(() => rm(dir, {recursive:true,force:true}))
  const ranges = []
  const source = http.createServer((req,res)=>{
    ranges.push(req.headers.range)
    const start = ranges.length === 1 ? 0 : 4
    if (reset && !start) {
      res.writeHead(206, {'Content-Range':'bytes 0-7/8', 'Content-Length':8})
      res.write('abcd')
      setTimeout(() => res.destroy(), 40)
      return
    }
    res.writeHead(206, {'Content-Range':`bytes ${start}-${start+3}/8`, 'Content-Length':4})
    res.end(start ? 'efgh':'abcd')
  })
  source.listen(0,'127.0.0.1')
  await once(source,'listening')
  t.after(()=>source.close())
  const sink = new (await import('node:stream')).PassThrough()
  sink.writeHead=()=>{}
  const got=await streamToResponse(`http://127.0.0.1:${source.address().port}/`,file,sink)
  assert.equal(got.complete,true)
  assert.ok(ranges.every(r => /^bytes=\d+-\d+$/.test(r)), 'Range всегда ограниченный: ' + JSON.stringify(ranges))
  assert.deepEqual(ranges,['bytes=0-2097151','bytes=4-7'])
  assert.equal(await readFile(file,'utf8'),'abcdefgh')
  const { buffer } = await import('node:stream/consumers')
  assert.deepEqual(await buffer(sink), Buffer.from('abcdefgh'))
})

for (const [status, code] of [[403,'EBADLINK'],[410,'EBADLINK'],[503,'ESLOWNODE'],[206,'ERANGE'],[200,'ERANGE']]) {
  test(`поток: отказ или неверное продолжение ${status} не оставляет обрывок`, async t => {
    const dir = await mkdtemp(join(import.meta.dirname, 'stream-test-'))
    const file = join(dir, 'track.m4a')
    t.after(() => rm(dir, {recursive:true, force:true}))
    const source = http.createServer((req,res) => {
      if (status >= 400) return res.writeHead(status).end()
      if (req.headers.range.startsWith('bytes=0-')) {
        res.writeHead(206, {'Content-Range':'bytes 0-3/8','Content-Length':4})
        return res.end('abcd')
      }
      res.writeHead(status, {'Content-Range':'bytes 0-3/8','Content-Length':4}).end('abcd')
    })
    source.listen(0,'127.0.0.1')
    await once(source,'listening')
    t.after(() => source.close())
    const sink = new (await import('node:stream')).PassThrough()
    sink.writeHead = () => {}
    await assert.rejects(streamToResponse(`http://127.0.0.1:${source.address().port}/`,file,sink), {code})
    await assert.rejects(readFile(file), {code:'ENOENT'})
    assert.ok(sink.readableLength <= 4)
  })
}

for (const mode of ['resume','twice','limit','bad-header','wrong-size','expired']) test('WebM: '+mode, async t => {
  const dir = await mkdtemp(join(import.meta.dirname, 'stream-test-'))
  const file = join(dir,'track.tmp')
  t.after(() => rm(dir,{recursive:true,force:true}))
  const ranges = []
  const data = Buffer.alloc(65536, 7)
  if (mode !== 'bad-header') data.writeUInt32BE(0x1a45dfa3)
  const source = http.createServer((req,res) => {
    ranges.push(req.headers.range)
    const start = Number(req.headers.range.slice(6).split('-')[0])
    if (start && mode === 'expired') return res.writeHead(403).end()
    res.writeHead(206, {'Content-Range':`bytes ${start}-65535/65536`, 'Content-Length':65536-start})
    if (start && mode !== 'limit' && (mode !== 'twice' || start === 63000)) return res.end(data.subarray(start))
    res.write(data.subarray(start,start ? start+1000 : 62000))
    setTimeout(() => res.destroy(),40)
  })
  source.listen(0,'127.0.0.1'); await once(source,'listening')
  t.after(() => source.close())
  const sink = new (await import('node:stream')).PassThrough()
  const chunks = []; let type
  sink.on('data',chunk => chunks.push(chunk))
  sink.writeHead = (_, h) => { type = h['Content-Type'] }
  const job = streamToResponse(`http://127.0.0.1:${source.address().port}/`,file,sink,{webmSize:mode==='wrong-size'?65537:65536})
  if (mode==='limit') {
    await assert.rejects(job)
    assert.deepEqual(ranges,['bytes=0-65535','bytes=62000-65535','bytes=63000-65535'])
    await assert.rejects(readFile(file),{code:'ENOENT'})
  } else if (mode==='resume' || mode==='twice') {
    await job
    assert.deepEqual(ranges,mode==='twice' ? ['bytes=0-65535','bytes=62000-65535','bytes=63000-65535'] : ['bytes=0-65535','bytes=62000-65535'])
    assert.equal(type,'audio/webm')
    assert.deepEqual(Buffer.concat(chunks),data)
    assert.deepEqual(await readFile(file),data)
  } else {
    await assert.rejects(job,{code:mode==='expired'?'EBADLINK':'ERANGE'})
    if (mode!=='expired') assert.equal(type,undefined)
    await assert.rejects(readFile(file),{code:'ENOENT'})
  }
})

test('WebM: 403 до первого байта обновляет ссылку один раз', async t => {
  const dir=await mkdtemp(join(import.meta.dirname,'stream-test-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const visits=[]
  const source=http.createServer((req,res)=>{
    visits.push(req.url)
    if(req.url==='/old') return res.writeHead(403).end()
    res.end(Buffer.from('1a45dfa300','hex'))
  })
  source.listen(0,'127.0.0.1');await once(source,'listening');t.after(()=>source.close())
  const base=`http://127.0.0.1:${source.address().port}`
  const r=await streamToResponse(base+'/old',join(dir,'file'),null,{webmSize:5,refresh:async()=>base+'/new'})
  assert.equal(r.bytes,5)
  assert.deepEqual(visits,['/old','/new'])
})

for (const status of [403,410,502,504]) test('CDN: сохранить HTTP '+status+' для диагностики',async t=>{
  const source=http.createServer((req,res)=>res.writeHead(status).end())
  source.listen(0,'127.0.0.1');await once(source,'listening');t.after(()=>source.close())
  const url=`http://127.0.0.1:${source.address().port}/audio`
  await assert.rejects(streamToResponse(url,'unused',null,{refresh:async(_,err)=>{throw err}}),{httpStatus:status})
})
