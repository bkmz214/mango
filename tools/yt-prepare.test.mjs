import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { Writable } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'
import { CLIENT_GONE, waitForDelivery } from './delivery-wait.mjs'

// Изолируем обработчик от сети, профиля и фоновых служб Hub.
const file = new URL('./hub-server.mjs', import.meta.url)
const src = fs.readFileSync(file, 'utf8')
const follow = src.slice(src.indexOf('function followWarm('), src.indexOf('function warmFile('))
const route = src.slice(src.indexOf('  if (ytBusy || !cacheFileOk(file))'), src.indexOf('  return sendPublishedAudio(', src.indexOf('    const stopFollowing =')))
const size = fs.statSync(file).size
test('проба не блокирует смену транспорта, обычный поток блокирует', async () => {
  const followWarm = vm.runInNewContext(`${follow}\nfollowWarm`, { fs, setTimeout, clearTimeout })
  for (const probe of [true, false]) {
    const warm = {attempt: {file, size, end: size}}
    const res = new Writable({write(chunk, _, next) { next() }})
    res.writeHead = () => { res.headersSent = true }
    await new Promise(resolve => {
      res.once('finish', resolve)
      followWarm(warm, res, true, probe)
    })
    assert.equal(!!warm.started, !probe)
  }
})
async function prepare({ busy = 0, cancel = false, range = 'bytes=0-4095', prefix = size - 1 } = {}) {
  const chunks = []
  const res = new Writable({write(chunk, _, next) { chunks.push(chunk); next() }})
  res.writeHead = (code, headers) => Object.assign(res, {code, headers, headersSent:true})
  const warming = new Map()
  if (busy) warming.set('other', sleep(busy).then(() => warming.delete('other')))
  let starts = 0, first, completed = false
  const start = Date.now()
  res.on('finish', () => { if (!completed) first = Date.now()-start })
  if (cancel) setTimeout(() => res.destroy(), 10)
  // В реальном handle этот флаг вычисляется до вырезанного маршрута. Тест
  // передаёт его явно, чтобы изоляция не меняла область видимости обработчика.
  const ctx = {waitForDelivery, CLIENT_GONE, fs, setTimeout, clearTimeout, process:{env:{}}, foreground:false, ytDownloading:new Map(), ytWarming:warming,
    key:'target', artist:'', title:'', file, quality:'high', req:{method:'GET',headers:{range}},res,
    url:new URL('http://localhost/yt-audio?prepare=1'), json:(_,code)=>{res.code=code},
    ytBusy:false, cacheFileOk:()=>false,
    unplayableWave:{ remove(){}, add(){} },
    warmFile(){
      if(warming.size) return null
      starts++
      const job = sleep(450).then(()=>{ completed=true })
      job.warm = {attempt:{file, size, end:prefix}}
      return job
    }}
  await vm.runInNewContext(`${follow}\n(async()=>{${route}\n})()`,ctx)
  return {res, starts, first, bytes:Buffer.concat(chunks)}
}
test('prepare returns exactly the requested bytes before completion', async () => {
  const {res,first,bytes} = await prepare()
  console.log('prefix ms:',first)
  assert.equal(res.code,206)
  assert.equal(res.headers['Content-Range'],`bytes 0-4095/${size}`)
  assert.equal(res.headers['Content-Length'],4096)
  assert.deepEqual(bytes,fs.readFileSync(file).subarray(0,4096))
  assert.notEqual(first,undefined)
})
test('briefly occupied slot needs no client retry',async()=>{
  const {starts,res}=await prepare({busy:60})
  assert.equal(starts,1)
  assert.equal(res.code,206)
})
test('cancelled waiter starts no download',async()=>{
  assert.equal((await prepare({busy:60,cancel:true})).starts,0)
})
test('long contention returns busy',async()=>{
  assert.equal((await prepare({busy:2500})).res.code,503)
})
test('other ranges and incomplete prefixes wait for the completed file',async()=>{
  assert.equal((await prepare({range:'bytes=1-4096'})).bytes.length,0)
  assert.equal((await prepare({prefix:4095})).bytes.length,0)
})
