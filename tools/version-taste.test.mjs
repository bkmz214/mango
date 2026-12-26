import test from 'node:test'
import assert from 'node:assert/strict'
import * as v from './version-taste.mjs'

const describe = title => v.describeVersion({ artist:'A', title })
test('reserve after sequencing, cross-batch boundary and quality',()=>{
  const [a,remix,b]=['A','A (Remix)','B'].map((title,id)=>({id:`cat:${id}`,artist:'Band',title}))
  assert.deepEqual(v.arrangeVersions([a,remix,b]).slice(0,2),[a,b])
  assert.deepEqual(v.arrangeVersions([remix,b],{previous:a}),[b,remix])
  assert.deepEqual(v.arrangeVersions([remix],{previous:a}),[remix])
  const timeout={...b,error:'ETIMEDOUT'}
  assert.deepEqual(v.arrangeVersions([a,timeout,b,{...remix,ytId:'bad'},{...a,id:'c',bytes:0},{...a,id:'d',corrupt:true},{...a,id:'e',truncated:true}],{unavailable:new Set(['bad'])}),[a,timeout])
  assert.deepEqual(v.arrangeVersions([{...a,audioHash:'h'},{...b,audioHash:'h'}]).length,1)
  assert.deepEqual(v.arrangeVersions([remix],{unavailable:new Set([a.id])}),[remix])
})
test('compound, named mixes and false titles', () => {
  for (const tag of ['original','slowed','super-slowed','reverb','sped-up','nightcore','daycore','remix','phonk-remix','mashup','edit','tiktok-version','cover','acoustic','live','instrumental','bass-boosted','8d']) {
    assert.deepEqual(describe(`Song (${tag.replaceAll('-', ' ')})`).tags,[tag])
  }
  assert.deepEqual(describe('Song [Super Slowed + Reverb]').tags,['super-slowed','reverb'])
  assert.deepEqual(describe('Song - Кавер').tags,['cover'])
  for (const title of ['Live Forever','Slow Dancing','Live','Cover Me']) assert.deepEqual(describe(title).tags,[])
  const a = describe('Song (DJ A Remix)'), b = describe('Song (DJ B Remix)')
  assert.notEqual(a.recording,b.recording)
  assert.equal(a.work,b.work)
  assert.equal(a.work,describe('Song').work)
})
test('speed needs a related reference, not a tempo octave', () => {
  const speed = (bpm, similarity=1) => v.speedEvidence({bpm,referenceBpm:120,similarity,sameWork:true})
  assert.equal(speed(100),'slowed'); assert.equal(speed(140),'sped-up')
  for (const bpm of [undefined,60,120,240]) assert.equal(speed(bpm),null)
  assert.equal(speed(100,0.6),null)
})

const now = 1700000000000
test('tempo adds weak evidence only to a matched unlabelled recording',()=>{
  const meta=['Song (Original)','Song','Other'].map((title,id)=>({id,artist:'A',title,genre:'Rap'}))
  const taste=new Map([['rap',new Map([['slowed',.04]])]])
  v.addSpeedHints(taste,meta,new Map([[0,120],[1,100],[2,100]]),()=>.96)
  assert.equal(v.versionBonus(taste,meta[1]),.01)
  assert.equal(v.versionBonus(taste,meta[2]),0)
})
const rows = Array.from({length:8},(_,id)=>({id:id+1,artist:`A${id}`,genre:id<4?'Phonk':'Rap',title:`T${id} (${id%4<2?'Slowed':'Original'})`}))
const events = rows.map(row=>({...row,catalogId:row.id,ts:now,pos:2,type:[1,2,7,8].includes(row.id)?'like':'skip'}))
test('mixed tastes: same effect, opposite genres',()=>{
  const taste = v.buildVersionTaste(events,rows,now)
  const scores = rows.map(row=>v.versionBonus(taste,row))
  assert.ok(scores[0]>scores[2] && scores[4]<scores[6])
  assert.equal(v.versionBonus(taste,{title:'No tags',genre:'Rap'}),0)
  assert.ok(scores.every(n=>Math.abs(n)<=.04))
  assert.deepEqual(v.buildVersionTaste([...events,{...events[0],type:'finish'}],rows,now),taste)
})
test('preview finishes and failed playback cannot undo actual skips',()=>{
  for (const extra of [{preview:true},{error:true}]) {
    const falseFinishes=events.filter(e=>e.type==='skip').map(e=>({...e,...extra,type:'finish',ts:now+1}))
    assert.deepEqual(v.buildVersionTaste([...events,...falseFinishes],rows,now),v.buildVersionTaste(events,rows,now))
  }
})
test('resolve local and cached identities before cutting catalog results',()=>{
  const batch=['A','B','C','D','E'].map(title=>({id:'cat:'+title,artist:'Band',title}))
  const result=v.arrangeVersions(batch,{localId:r=>({A:'same',B:'same',C:'empty'})[r.title],badLocal:new Set(['empty']),cachedId:r=>['D','E'].includes(r.title)?'same-video':null})
  assert.deepEqual(result.map(r=>r.title),['A','D'])
  assert.equal(result[0].songId,'same')
})
test('two independent likes can teach without skips; one skip cannot change that preference',()=>{
  const likes = events.slice(0,2)
  const taste = v.buildVersionTaste(likes,rows,now)
  assert.ok(v.versionBonus(taste,rows[0])>0)
  assert.equal(v.versionBonus(taste,rows[4]),0)
  assert.deepEqual(v.buildVersionTaste([...likes,events[2]],rows,now),taste)
})
test('replays, preview, errors, single skip and ambiguous names are neutral',()=>{
  const neutral = [events[0],events[0],events[2],{...events[1],preview:true},{...events[3],type:'error'}]
  assert.equal(v.buildVersionTaste(neutral,rows,now).size,0)
  assert.equal(v.buildVersionTaste(events.map(e=>({...e,catalogId:null})),[...rows,...rows.map(r=>({...r,id:r.id+10}))],now).size,0)
  assert.equal(v.buildVersionTaste(events,rows.map(r=>({...r,genre:null})),now).size,0)
})

test('capSpeedVersions: держит потолок головы и доли, не трогает обычные remix и не теряет треки',()=>{
  const items = [
    { id:'s1', artist:'A', title:'One (Slowed)' },
    { id:'s2', artist:'A', title:'Two (Super Slowed)' },
    { id:'r1', artist:'B', title:'Three (Remix)' },
    { id:'p1', artist:'C', title:'Four' },
    { id:'s3', artist:'D', title:'Five (Sped Up)' },
    { id:'p2', artist:'E', title:'Six' },
    { id:'s4', artist:'F', title:'Seven (Nightcore)' },
    { id:'p3', artist:'G', title:'Eight' },
    { id:'p4', artist:'H', title:'Nine' },
    { id:'p5', artist:'I', title:'Ten' },
    { id:'p6', artist:'J', title:'Eleven' },
    { id:'p7', artist:'K', title:'Twelve' },
    { id:'p8', artist:'L', title:'Thirteen' },
    { id:'p9', artist:'M', title:'Fourteen' },
    { id:'p10', artist:'N', title:'Fifteen' },
    { id:'p11', artist:'O', title:'Sixteen' },
  ]
  const out = v.capSpeedVersions(items, { head:8, maxInHead:1, maxShare:0.15 })
  assert.equal(out.length, items.length)
  assert.deepEqual([...out.map(x=>x.id)].sort(), [...items.map(x=>x.id)].sort())
  const isSpeed = r => /slowed|sped up|nightcore/i.test(r.title)
  assert.ok(out.slice(0,8).filter(isSpeed).length <= 1, 'в первых 8 не больше одной скоростной версии')
  assert.ok(out.findIndex(r=>r.id==='r1') < 4, 'обычный remix не ограничивается')
  // Все кандидаты — версии: ничего не теряется и длина прежняя.
  const only = items.slice(0,2)
  assert.equal(v.capSpeedVersions(only).length, 2)
  // Скрытая скорость по BPM без тега в названии тоже считается версией.
  const vt = new Map([['@speed', new Map([[77,'slowed']])]])
  const hidden = [{ id:77, artist:'A', title:'Plain' }, ...Array.from({length:9},(_,i)=>({id:100+i,artist:'B',title:'T'+i}))]
  const capped = v.capSpeedVersions(hidden.concat([{id:78,artist:'C',title:'Plain2'},{id:79,artist:'D',title:'Plain3'}]), { head:8, maxInHead:0, versionTaste:vt })
  assert.notEqual(capped[0].id, 77)
})

test('versions of the same song are spaced apart in wave queue, not every other track', () => {
  const artist = 'Qura, pipenpodol & aulol 6eats'
  const v1 = { id: 'v1', artist, title: 'Freaked Out (HardTrap & Mylancore - Sped Up)' }
  const v2 = { id: 'v2', artist, title: 'Freaked Out (HardTrap & Mylancore - Slowed)' }
  const orig = { id: 'orig', artist, title: 'Freaked Out (HardTrap & Mylancore)' }
  const filler = Array.from({ length: 24 }, (_, i) => ({ id: 'f' + i, artist: 'Band ' + i, title: 'Track ' + i }))
  const input = [v1, filler[0], filler[1], v2, orig, ...filler.slice(3)]
  const out = v.capSpeedVersions(v.arrangeVersions(input), { head: 8, maxInHead: 1, maxShare: 0.15 })
  assert.equal(out.length, input.length)
  const posOf = id => out.findIndex(r => r.id === id)
  for (const [a, b] of [[v1, v2], [v1, orig], [v2, orig]]) {
    assert.ok(Math.abs(posOf(a.id) - posOf(b.id)) > 8, `${a.id} и ${b.id} слишком близко: ${posOf(a.id)} и ${posOf(b.id)}`)
  }

  // Граница батча: предыдущий трек — Slowed, Sped Up не встаёт вплотную следом.
  const nextBatch = v.arrangeVersions([v1, ...filler.slice(0, 12)], { previous: v2 })
  assert.ok(nextBatch.findIndex(r => r.id === 'v1') >= 8)

  // Пул из одних версий одной песни: ничего не теряется и длина прежняя.
  const tight = [v1, v2, { ...v1, id: 'v3', title: 'Freaked Out (Sped Up + Reverb)' }]
  const tightOut = v.capSpeedVersions(v.arrangeVersions(tight), { head: 8, maxInHead: 1, maxShare: 0.15 })
  assert.equal(tightOut.length, tight.length)
})

test('технические скипы (подвисания потока) нейтральны для вкуса версий', () => {
  const base = v.buildVersionTaste(events, rows, now)
  const techSkips = events.filter(e => e.type === 'skip').map(e => ({ ...e, technical: true, ratio: 0.02, pos: 4, dur: 200, ts: e.ts + 1000 }))
  assert.deepEqual(v.buildVersionTaste([...events, ...techSkips], rows, now), base)
})
