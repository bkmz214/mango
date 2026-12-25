import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { mergeYandex, getPlaylist, listPlaylists, summary } from './catalog-playlists.mjs'

test('Yandex: 1500 tracks, stable order, idempotent updates, independent copy', t => {
  const dir = fs.mkdtempSync(path.resolve('ym-catalog-test-'))
  const file = path.join(dir, 'catalog.json')
  t.after(() => { fs.rmSync(file,{force:true}); fs.rmdirSync(dir) })
  const tracks = Array.from({length:1500}, (_,i) => ({id:String(i+1),title:'Song',artist:'A'+i,album:'LP',duration:182}))
  const input = {id:'main',sourceId:'ym:user:10',name:'Test',tracks}
  mergeYandex(input,file)
  assert.equal(getPlaylist('main',file).autoCoverId,'ym:1')
  mergeYandex({...input,tracks:[tracks[0],{...tracks[0],id:'1501',title:'Song (Remix)'}]},file)
  mergeYandex({...input,id:'copy',copy:true},file)
  assert.equal(getPlaylist('main',file).autoCoverId,'ym:1501')
  assert.equal(getPlaylist('copy',file).autoCoverId,'ym:1')
  assert.deepEqual(getPlaylist('main',file).tracks.map(x=>x.id),Array.from({length:1501},(_,i)=>`ym:${i+1}`))
  assert.equal(getPlaylist('copy',file).tracks.length,1500)
  assert.deepEqual(listPlaylists(file).map(summary).filter(x=>x.ymSource===input.sourceId).map(x=>x.id),['main'])
  assert.throws(()=>mergeYandex({...input,sourceId:'ym:other:10'},file))
  fs.writeFileSync(file,'broken')
  assert.throws(()=>mergeYandex(input,file))
  assert.equal(fs.readFileSync(file,'utf8'),'broken')
})
