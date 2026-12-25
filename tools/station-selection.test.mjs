import test from 'node:test'
import assert from 'node:assert/strict'
import { fits, stationFill, stationOrder } from './station-selection.mjs'
import { waveKeyOf } from './wave-exclude.mjs'
const song = {artist:'Artist', title:'My Song', year:2007, genre:'Pop', id:'cat:1'}
const other = { ...song, artist:'Other', title:'Next', id:'cat:2' }
test('playlist affinity moves nearby candidates but not the tail to first place', () => {
  const order = stationOrder([], 'a', t => t.id === other.id ? .1 : 0)
  assert.equal(order([song, other])[0], other)
  const pool = Array.from({length:20}, (_,i) => ({artist:`A${i}`,title:'Track'}))
  assert.equal(order([...pool,other])[0], pool[0])
})
test('a skip affects this station, not the same artist elsewhere', () => {
  const events = Array.from({length:3}, () => ({...song, station:'a', type:'skip', pos:15, ts:Date.now()}))
  const rows = [{...song,title:'New'},other]
  assert.equal(stationOrder(events,'a')(rows)[0],other)
  assert.deepEqual(stationOrder(events,'b')(rows),rows)
})
test('recent plays move behind fresh tracks across sources without losing small pools', () => {
  const event = {...song, station:'a', type:'finish', ts:Date.now()}
  const copy = {...song,id:'itunes:42'}
  assert.deepEqual(stationOrder([event],'b')([copy,other]),[other,copy])
  assert.deepEqual(stationOrder([{...event,preview:true}],'b')([copy,other]),[copy,other])
})
test('era uses release year and rejects misleading versions', () => {
  const s = {yearFrom:1970, yearTo:2009}
  assert.ok(fits(s,song))
  for (const patch of [{title:'2007 (Hardstyle Remake 2025)'},{year:null},{year:2025},{album:'Remastered'},{title:'2007 (2025)'}]) assert.ok(!fits(s,{...song,...patch}))
})
test('moods, language and activity require matching evidence', () => {
  assert.ok(!fits({kind:'lang',id:'lang:ru'},song))
  assert.ok(fits({kind:'lang',id:'lang:en'},song))
  assert.ok(!fits({kind:'mood',name:'Dance · House'},song))
  assert.ok(!fits({kind:'activity',name:'Радость'},song))
  assert.ok(fits({kind:'activity',name:'Радость'},{...song,title:'Happy Song'}))
})
test('local first, exclude duplicates, cache and reject off-profile results', async () => {
  let calls=0
  const remote={...song,id:'itunes:2',duration:100,preview:'url',title:'Another'}
  const fill=stationFill(async()=>{ calls++;return [remote,remote,{...remote,id:'itunes:3',title:'Other',genre:'Rock'}] })
  const page=(n,x)=>fill({kind:'genre',name:'Pop'},[song],n,x,a=>a)
  assert.deepEqual(await page(1),[song]);assert.equal(calls,0)
  assert.deepEqual(await page(20,new Set([waveKeyOf(song.artist,song.title)])),[remote])
  assert.deepEqual(await page(20),[song,remote]);assert.equal(calls,1)
})

test('start can return a filtered local batch before search; refill reuses the search', async () => {
  const local=Array.from({length:8},(_,i)=>({...song,id:`cat:${i}`,artist:`Artist ${i}`}))
  let finish, calls=0
  const fill=stationFill(()=>{calls++;return new Promise(resolve=>{finish=resolve})})
  const page=quick=>fill({kind:'genre',name:'Pop'},local,20,new Set(),a=>a,quick)
  assert.deepEqual(await page(true),local)
  const remote={...song,id:'itunes:99',duration:180,preview:'url'}
  finish([remote])
  assert.deepEqual(await page(false),[...local,remote])
  assert.equal(calls,1)
})

test('partial start fills from reserve, respecting exclusions, dislikes, duplicate titles and limit', async () => {
  const fill = stationFill(async () => [])
  const reserve = [song, other, ...['Blocked','Queued','Fresh','Extra'].map(artist => ({...song, artist, id:artist}))]
  const rows = await fill({kind:'genre',name:'Pop'}, [song], 3, new Set([waveKeyOf('Queued',song.title)]),
    rows => rows.filter(t => t.artist !== 'Blocked'), true, rows => rows, () => reserve)
  assert.deepEqual(rows.map(t => t.artist), ['Artist','Other','Fresh'])
})

test('activity ranking prefers measured tempo and never treats Pop as Indie Pop', async () => {
  const { activityPool } = await import('./station-selection.mjs')
  const known = {...other, genre:'Rock'}
  const unknown = {...song, genre:'Indie Pop'}
  const rows = activityPool([song,unknown,known], ['Indie Pop','Rock'], t => t === known ? 110 : 0)
  assert.deepEqual(rows,[known,unknown])
})
