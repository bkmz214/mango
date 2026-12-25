import test from 'node:test'
import assert from 'node:assert/strict'
import {summary, jobs} from './yt-preview.mjs'
test('playlist keeps gaps and chapter order',()=>{
  const p=summary({entries:[{title:'A'},null,{title:'B'}]})
  assert.deepEqual(p.rows.map(r=>r.index),[0,1,2]); assert.ok(p.rows[1].issue)
  assert.deepEqual(summary({description:'hello\n00:00 A\n01:22 B'}).rows.map(r=>r.seconds),[0,82])
  assert.equal(summary({title:'Podcast',duration:3600}).rows[0].manual,true)
})
test('cancel ignores late result',async()=>{
  let finish
  const service=jobs(()=>new Promise(resolve=>{finish=resolve}))
  const {id}=service.start({input:'https://youtu.be/abcdefghijk'})
  service.cancel(id); finish({title:'late'}); await new Promise(r=>setImmediate(r))
  assert.equal(service.status(id).state,'cancelled')
})
