import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs/promises'
import path from 'node:path'
import * as transport from './yt-stream.mjs'

for (const mode of ['fast','stalled','invalid','both fail','winner breaks','adaptive']) test('cold delivery: '+mode, async t => {
  const dir = await fs.mkdtemp(path.join(import.meta.dirname,'cold-'))
  const calls = [], commits = [], payload = Buffer.alloc(32768)
  const server = http.createServer((req,res) => {
    const web = req.url === '/webm'
    calls.push(req.url)
    if (mode === 'both fail') { res.writeHead(403); return res.end() }
    const data = Buffer.from(payload)
    if (web && mode !== 'invalid') data.writeUInt32BE(0x1a45dfa3)
    if (!web) data.write('ftyp',4)
    res.writeHead(200,{'Content-Length':data.length})
    res.flushHeaders()
    if (!web && mode === 'stalled') return
    if (!web && mode === 'invalid') return setTimeout(()=>res.end(data),150)
    if (!web && mode === 'winner breaks') { res.write(data.subarray(0,64)); return setTimeout(()=>res.destroy(),80) }
    res.end(data)
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(async()=>{ server.closeAllConnections(); server.close(); await fs.rm(dir,{recursive:true,force:true}) })
  const run = kind => ({signal,claim}) => transport.streamToResponse(`http://127.0.0.1:${server.address().port}/${kind}`,path.join(dir,kind),null,{
    timeout:1000,signal,claim,webmSize:kind==='webm'?payload.length:undefined,onFirstByte:()=>commits.push(kind),
  }).then(()=>kind)
  assert.equal(typeof transport.raceCold,'function')
  const result = transport.raceCold(run('m4a'),run('webm'),mode==='adaptive',50)
  if (mode==='both fail'||mode==='winner breaks') await assert.rejects(result)
  else assert.equal(await result,mode==='stalled'||mode==='adaptive'?'webm':'m4a')
  assert.equal(commits.length,mode==='both fail'?0:1)
  if (mode==='winner breaks') assert.deepEqual(calls,['/m4a','/m4a']) // докачка того же контейнера
  else assert.equal(calls.length,['fast','adaptive'].includes(mode)?1:2)
  assert.deepEqual(await fs.readdir(dir),mode==='winner breaks'?[]:commits)
})
