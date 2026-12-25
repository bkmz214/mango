import test from 'node:test'
import assert from 'node:assert/strict'
import * as query from './yt-query.mjs'

test('оригинал с дополнительными участниками: только один релиз с тем же основным артистом',()=>{
  const song={id:'ym:123:45',title:'CONGASYATINA',artist:'Astxr, Danielmur, Bumishen',duration:89}
  const slow={...song,title:song.title+' (Slowed)',duration:100}
  assert.equal(query.exactRelease([slow,song],'Astxr',song.title),song)
  assert.equal(query.exactRelease([slow],'Astxr',song.title),undefined)
  assert.equal(query.exactRelease([song],'Danielmur',song.title),undefined)
  assert.equal(query.exactRelease([song,{...song,id:'ym:4:5'}],'Astxr',song.title),undefined)
})

test('история: точная запись дуэта, не одноимённый трек или версия',async()=>{
  const title='портреты x hardstyle'
  const exact={id:'ym:150213487:41563159',artist:'fortexe, gottish',title,duration:144}
  const wrong=[{...exact,artist:'SXLSH, antrosohigh'},{...exact,title:title+' (Slowed)'},{...exact,artist:'fortexe'}]
  assert.equal(query.exactRelease(wrong,'fortexe & gottish',title),undefined)
  assert.equal(query.exactRelease([...wrong,exact],'fortexe & gottish',title),exact)
})

test('портреты x hardstyle: резерв успевает при зависшем каталоге',async()=>{
  const hit={id:'12345678901',title:'портреты x hardstyle',channel:'fortexe, gottish',duration:140}
  const result=await query.catalogOrBackup(new Promise(()=>{}),async()=>hit,10)
  assert.equal(result,hit)
})
test('ранний промах резерва не отменяет каталог',async()=>{
  const hit={id:'12345678901'}
  assert.equal(await query.catalogOrBackup(new Promise(r=>setTimeout(()=>r(hit),30)),async()=>null,5),hit)
})
test('быстрый каталог не запускает вторую загрузку',async()=>{
  let calls=0
  assert.equal(await query.catalogOrBackup(Promise.resolve('catalog'),async()=>{calls++;return null},5),'catalog')
  assert.equal(calls,0)
})
