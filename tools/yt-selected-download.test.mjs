import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { checkDownloaded } from './import-gate.mjs'

// Только оркестрация скачивания: без запуска Hub, yt-dlp, FFmpeg и записи в библиотеку.
const source = readFileSync(new URL('./hub.mjs', import.meta.url), 'utf8')
const fn = source.match(/^async function downloadTrackInner\([^]*?^}/m)[0]
const meta = { id:'yt:Ab12_Cd-345', title:'Hardtekk (Slowed)', artist:'Band', duration:182, cover:'cover.jpg' }
function harness({ duration = 182, fail = false } = {}) {
  const calls = { downloads:[], searches:0, tags:[], covers:[] }
  const download = vm.runInNewContext(`(${fn})`, {
    path, Buffer, process, STAGING:'stage', LIBRARY:'library', FF:'ffmpeg', FFMPEG_DIR:'bin', JS_RUNTIME:[], YT_ATTEMPTS:1,
    fs:{ mkdirSync(){}, existsSync:()=>true, rmSync(){}, copyFileSync(){} },
    cleanArtist:x=>x, artistParts:x=>[x], safe:x=>x.slice(0,100), badStamp:()=>1,
    pickVideo:async()=>{ calls.searches++; return {id:'OtherVideo1'} },
    runWithProgress:async args=>{ calls.downloads.push(args); if (fail) throw Error('offline') },
    run:async(_,args)=>calls.tags.push(args), fetchCover:async cover=>cover,
    embedCover:async(_,cover)=>calls.covers.push(cover),
    publishTagged:async(tagged, final, cover, embed)=>{ if (cover) await embed(tagged, cover) },
    cfg:()=>({}), readYmToken:()=>'', verifyBySound:async()=>({verdict:'unchecked'}),
    checkDownloaded, probeDuration:async()=>duration,
  })
  return {calls,download}
}
test('выбранный ID приоритетнее отсутствующей или чужой ссылки, теги и обложка сохраняются',async()=>{
  for (const url of ['', 'https://www.youtube.com/watch?v=OtherVideo1']) {
    const {calls,download}=harness()
    await download({...meta,url})
    assert.equal(calls.searches,0)
    assert.ok(calls.downloads[0].includes('https://www.youtube.com/watch?v=Ab12_Cd-345'))
    assert.ok(calls.tags[0].includes('title=Hardtekk (Slowed)'))
    assert.ok(calls.tags[0].includes('artist=Band'))
    assert.deepEqual(calls.covers,['cover.jpg'])
  }
})
test('разные ID с одинаковыми тегами не перезаписывают файл даже на Windows',async()=>{
  const {download}=harness()
  const a=await download(meta), b=await download({...meta,id:'yt:ab12_Cd-345'})
  assert.notEqual(a.toLowerCase(),b.toLowerCase())
})
test('битый ID, отказ загрузки или чужая длительность — ошибка без подбора замены',async()=>{
  for (const opts of [{id:'yt:bad'}, {fail:true}, {duration:115}]) {
    const {calls,download}=harness(opts)
    await assert.rejects(download({...meta,id:opts.id || meta.id}), opts.id ? /YouTube/ : opts.fail ? /offline/ : /115/)
    assert.equal(calls.searches,0)
    assert.equal(calls.tags.length,0)
    assert.equal(calls.downloads.length,opts.id ? 0 : 1)
  }
})
test('у обычного каталожного трека без YouTube ID сохраняется подбор',async()=>{
  const {calls,download}=harness()
  await download({...meta,id:'dz:123'})
  assert.equal(calls.searches,1)
  assert.ok(calls.downloads[0].includes('https://www.youtube.com/watch?v=OtherVideo1'))
})
