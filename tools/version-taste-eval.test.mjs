import test from 'node:test'
import assert from 'node:assert/strict'
import { rankMatrix } from './wave-catalog.mjs'
import { buildVersionTaste, arrangeVersions } from './version-taste.mjs'

const labels = ['Original','Slowed','Nightcore']
const count = Number(process.env.VERSION_BENCH_SIZE || 360)
const meta = Array.from({length:count},(_,i)=>({id:i+1,artist:`Band ${i}`,title:`Song ${i} (${labels[i%3]})`,genre:i%2?'Rap':'Phonk'}))
const matrix = {count,dim:2,mean:[0,0],invNorms:new Float64Array(count).fill(1),mat:new Float32Array(count*2).map((_,i)=>i%2?0:1),ids:meta.map(x=>x.id),meta}
const base = {profile:[1,0],limit:24,novelty:.3}
function train(pref) {
  const events=meta.slice(0,30).map(row=>({...row,ts:10000,pos:1,catalogId:row.id,type:row.title.endsWith(`(${pref[row.genre]})`)?'like':'skip'}))
  return buildVersionTaste(events,meta,10000)
}
if (process.env.VERSION_BENCH_SIZE) {
  const start=performance.now()
  const times=[]
  for(let salt=1;salt<=10;salt++) {
    const t=performance.now()
    const versionTaste=process.env.VERSION_BENCH_ON==='1'?train({Rap:'Original',Phonk:'Slowed'}):null
    assert.equal(rankMatrix(matrix,{...base,salt,versionTaste}).length,24)
    times.push(Math.round(performance.now()-t))
  }
  console.log({count,ms:Math.round(performance.now()-start),times,rssMB:Math.round(process.memoryUsage().rss/1048576)})
} else {
  for (const pref of [...labels.map(label=>({Rap:label,Phonk:label})),{Rap:'Original',Phonk:'Slowed'}]) {
    test(`matched cohorts ${JSON.stringify(pref)}`,()=>{
      const taste=train(pref)
      for(const genre of ['Rap','Phonk']) {
        const hits = versionTaste=>Array.from({length:20},(_,i)=>rankMatrix(matrix,{...base,genres:[genre],salt:i+1,versionTaste}))
          .flat().filter(row=>row.title.endsWith(`(${pref[genre]})`)).length
        const before=hits(null), after=hits(taste)
        console.log(genre,pref[genre],before,after)
        assert.ok(after>before)
        assert.equal(hits(new Map()),before)
      }
    })
  }
  test('five batches without repeats',()=>{
    const ids=new Set(),versionTaste=train({Rap:'Original',Phonk:'Slowed'})
    let previous
    for (let salt=1;salt<=5;salt++) {
      const batch=rankMatrix(matrix,{...base,salt,versionTaste,excludeIds:ids})
      const candidates=batch.map((row,i)=>({...row,artist:'Band',title:`Work ${Math.floor(i/2)} (${i%2?'Remix':'Original'})`}))
      if (previous) candidates[0].title=previous.title.replace('Remix','Slowed')
      const rows=arrangeVersions(candidates,{previous})
      for (const row of rows) {
        assert.notEqual(previous?.title.split(' (')[0],row.title.split(' (')[0])
        ids.add(row.id); previous=row
      }
    }
    assert.equal(ids.size,120)
  })
}
