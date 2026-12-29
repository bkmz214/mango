import test from 'node:test'
import assert from 'node:assert/strict'
import { freshWave } from './wave-fresh.mjs'
const now=Date.parse('2026-12-22T10:00Z')
const base=Array.from({length:40},(_,i)=>({artist:i<20?'Known '+i:'New '+i,title:'Song',id:'cat:'+i}))
const events=base.slice(0,20).map(t=>({...t,type:'like',ts:now}))
const search=async artist=>['2026-12-21','2026-11-22','2026-12-23'].map((releaseDate,i)=>({artist,id:'itunes:'+artist+i,title:'Single '+i,releaseDate,preview:'url',duration:150}))
test('cold start does not wait, warm wave keeps first song, 14/4/2 and exact dates',async()=>{
 const mix=freshWave(search), run=()=>mix(base,events,20,x=>x,now)
 assert.equal(run().length,20)
 await new Promise(r=>setImmediate(r))
 const rows=run(); assert.equal(rows[0],base[0]);assert.equal(rows.length,20)
 assert.equal(rows.filter(t=>t.artist.startsWith('New')).length,4)
 assert.deepEqual(rows.filter(t=>t.releaseDate).map(t=>t.releaseDate),['2026-12-21','2026-12-21'])
 assert.equal(new Set(rows.map(t=>t.id)).size,20)
 assert.ok(!mix(base,events,20,()=>[],now).some(t=>t.releaseDate))
 const liked=rows.filter(t=>t.releaseDate).map(t=>({...t,preview:false,type:'like',ts:now}))
 assert.equal(mix(base,[...events,...liked],20,x=>x,now).filter(t=>t.releaseDate).length,3)
 const skipped=rows.filter(t=>t.releaseDate).flatMap(t=>Array(10).fill({...t,preview:false,type:'skip',ratio:0.01,ts:now}))
 assert.ok(!mix(base,[...events,...skipped],20,x=>x,now).some(t=>t.releaseDate && skipped.some(s=>s.id===t.id)))
 assert.equal(mix(base,[...events,...skipped],20,x=>x,now).filter(t=>t.releaseDate).length,1)
})
test('no history or failed source preserves recommendations',async()=>{
 const mix=freshWave(async()=>{throw Error('offline')})
 assert.deepEqual(mix(base,[],20,x=>x,now),base.slice(0,20))
 mix(base,events,20,x=>x,now);await new Promise(r=>setImmediate(r))
 assert.equal(mix(base,events,20,x=>x,now).length,20)
})
test('a sound-checked queue can promote the ranked reserve but not an unchecked release',async()=>{
 const mix=freshWave(search)
 mix(base,events,20,x=>x,now); await new Promise(r=>setImmediate(r))
 const guarded=mix(base,events,20,x=>x,now,{rankedOnly:true})
 assert.equal(guarded.length,20)
 assert.equal(guarded.filter(t=>t.artist.startsWith('New')).length,4)
 assert.ok(guarded.every(t=>base.includes(t)))
})
test('latest eligible release per artist wins without changing artist priority',async()=>{
 const mix=freshWave(async artist=>['2026-11-24','2026-12-21','2026-12-19'].map(releaseDate=>({artist,title:releaseDate,releaseDate,preview:'url',duration:150})))
 const run=()=>mix(base,events,20,rows=>rows.filter(t=>t.artist!=='Known 0'||t.releaseDate!=='2026-12-21'),now)
 run(); await new Promise(r=>setImmediate(r))
 assert.deepEqual(run().filter(t=>t.releaseDate).map(t=>[t.artist,t.releaseDate]),[
  ['Known 0','2026-12-19'],['Known 1','2026-12-21'],
 ])
})
