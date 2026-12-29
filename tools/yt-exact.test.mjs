import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { CLIENT_GONE, waitForDelivery } from './delivery-wait.mjs'
import vm from 'node:vm'
import { EventEmitter } from 'node:events'
import { ytCacheKey } from './cache-lru.mjs'

const src = fs.readFileSync(new URL('./hub-server.mjs', import.meta.url), 'utf8')
const fn = name => src.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))?.[0] || ''
const exact = 'AaBbCcDd_01'
const functions = ['ytFileKey','ytDirectKey','withFallback','ytDirect','rememberUrl'].map(fn).join('\n')
for (const prepare of [false,true]) test(`недоступный ID не заменяется другим источником: prepare=${prepare}`,async()=>{
  const route = src.slice(src.indexOf('  if (ytBusy || !cacheFileOk(file))'), src.indexOf('  return sendPublishedAudio(', src.indexOf('    const stopFollowing =')))
  const url = new URL(`http://localhost/yt-audio?ytId=${exact}${prepare?'&prepare=1':''}`)
  let requested
  const fail = (...args) => { requested=args.at(-1); return Promise.reject(Error('unavailable')) }
  const status=await vm.runInNewContext(`${functions}\n(async()=>{${route}})()`,{
    waitForDelivery, CLIENT_GONE,
    url,req:{method:'GET',headers:{range:prepare?'bytes=0-4095':'bytes=0-'}},res:{},ytBusy:false,foreground:false,cacheFileOk:()=>false,
    pendingYtFile:()=>null,
    setTimeout,clearTimeout,process:{env:{}},ytDownloading:new Map(),ytWarming:new Map(),ytUrlCache:new Map(),
    artist:'Band',title:'Song',file:'unused',key:'test',quality:'high',YT_PRIO_PLAY:1,ytId:exact,
    warmFile:fail,ytDownload:fail,json:(_,code)=>code,scFindTrack(){throw Error('unexpected SoundCloud lookup')}
  })
  assert.equal(status,502)
  assert.equal(requested,exact)
})
test('точная ссылка не использует поиск и не перебирает другие ролики', async () => {
  const ytUrlCache = new Map([['band|song',{url:'wrong'}]])
  const calls = []
  const direct = vm.runInNewContext(functions+'\nytDirect', {YT_PRIO_PLAY:1, ytUrlCache,
    ytExtractUrl:async id => { calls.push(id); if(id !== exact) throw Error('gone'); return {url:'right'} }})
  assert.equal(await direct('Band','Song',1,exact),'right')
  await assert.rejects(direct('Band','Song',1,exact.toLowerCase()),/gone/)
  assert.deepEqual(calls,[exact,exact.toLowerCase()])
  assert.equal(ytUrlCache.get('band|song').url,'wrong')
})
test('кэш роликов различает регистр ID даже в Windows и сохраняет старые ключи',()=>{
  const key = vm.runInNewContext(functions+'\nytFileKey',{Buffer,ytCacheKey})
  assert.equal(key('A','T','high'),ytCacheKey('A','T','high'))
  assert.notEqual(key('A','T','high',exact).toLowerCase(),key('A','T','high',exact.toLowerCase()).toLowerCase())
  assert.notEqual(key('A','T','high',exact),key('A','T','eco',exact))
})
test('история сохраняет разные варианты одного названия и их длительность',()=>{
  const start = src.indexOf("if (url.pathname === '/history' && req.method === 'POST')")
  const route = src.slice(start,src.indexOf('\n}',start)+2)
  let list=[]
  for(const ytId of [exact,exact.toLowerCase(),exact]) {
    const req=Object.assign(new EventEmitter(),{method:'POST'})
    vm.runInNewContext(`(()=>{${route}})()`,{req,res:{},url:{pathname:'/history'},json:(_,status)=>assert.equal(status,200),readHistory:()=>list,writeHistory:l=>{list=l}})
    req.emit('data',JSON.stringify({artist:'A',title:'T',ytId,duration:182})); req.emit('end')
  }
  assert.equal(list.length,2)
  assert.equal(list[0].ytId,exact)
  assert.equal(list[0].duration,182)
})
