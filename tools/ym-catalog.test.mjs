import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { mergeYandex, getPlaylist, listPlaylists, summary } from './catalog-playlists.mjs'

test('Yandex: full list beyond 1500, stable order, idempotent updates, independent copy', t => {
  const dir = fs.mkdtempSync(path.resolve('ym-catalog-test-'))
  const file = path.join(dir, 'catalog.json')
  t.after(() => { fs.rmSync(file,{force:true}); fs.rmdirSync(dir) })
  const tracks = Array.from({length:1500}, (_,i) => ({id:String(i+1),title:'Song',artist:'A'+i,album:'LP',duration:182}))
  const input = {id:'main',sourceId:'ym:user:10',name:'Test',tracks}
  assert.equal(mergeYandex(input,file).added,1500)
  assert.equal(getPlaylist('main',file).autoCoverId,'ym:1')
  assert.equal(mergeYandex({...input,tracks:[tracks[0],{...tracks[0],id:'1501',title:'Song (Remix)'}]},file).added,1)
  assert.equal(mergeYandex({...input,tracks:[...tracks,{...tracks[0],id:'1501'}]},file).added,0)
  const longList = [...tracks, {...tracks[0],id:'1501'}]
  assert.equal(mergeYandex({...input,id:'copy',copy:true,tracks:longList},file).added,1501)
  assert.equal(getPlaylist('main',file).autoCoverId,'ym:1501')
  assert.equal(getPlaylist('copy',file).autoCoverId,'ym:1')
  assert.deepEqual(getPlaylist('main',file).tracks.map(x=>x.id),Array.from({length:1501},(_,i)=>`ym:${i+1}`))
  assert.deepEqual(getPlaylist('copy',file).tracks.map(x=>x.id),longList.map(x=>`ym:${x.id}`))
  assert.deepEqual(listPlaylists(file).map(summary).filter(x=>x.ymSource===input.sourceId).map(x=>x.id),['main'])
  assert.throws(()=>mergeYandex({...input,sourceId:'ym:other:10'},file))
  fs.writeFileSync(file,'broken')
  assert.throws(()=>mergeYandex(input,file))
  assert.equal(fs.readFileSync(file,'utf8'),'broken')
})
