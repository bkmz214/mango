import test from 'node:test'
import assert from 'node:assert/strict'
import { stationFill } from './station-selection.mjs'
import { sleepSearch } from './sleep-search.mjs'
import { waveKeyOf } from './wave-exclude.mjs'
const song = {artist:'A',title:'Ambient Sleep',album:'Relax',genre:'Ambient',source:'itunes',id:'itunes:1',duration:160,explicit:0,preview:'https://audio-ssl.itunes.apple.com/a'}
const excluded = new Set([waveKeyOf(song.artist,song.title)])
test('refill continues past two exhausted alternate queries',async()=>{
  const next={...song,id:'itunes:2',artist:'B'}
  const fill=stationFill(async q=>q.endsWith('classics')?[next,{...song,genre:'Rock',id:'itunes:3'}]:[song])
  assert.deepEqual(await fill({kind:'genre',name:'Ambient'},[],24,excluded,x=>x),[next])
})
test('sleep refill can recover from unavailable primary queries without accepting rock',async()=>{
  const next={...song,id:'itunes:2',artist:'B'}
  const get=sleepSearch(async q=>q==='Deep Sleep'?[next,{...song,genre:'Rock'}]:[])
  assert.deepEqual(await get(),[])
  assert.deepEqual(await get(excluded),[next])
})

test('empty start and offline refill use matching reserve, never blocked songs',async()=>{
  const next={...song,id:'cat:2',artist:'B'}
  const fill=stationFill(async()=>[])
  for(const start of [true,false]){
    const rows=await fill({kind:'genre',name:'Ambient'},[],24,start?null:excluded,rows=>rows.filter(t=>t.artist!=='A'),start,x=>x,()=>[song,next,{...song,id:'cat:3',artist:'C',genre:'Rock'}])
    assert.deepEqual(rows,[next])
  }
})

test('short activity start uses targeted alternate, not a broad genre substitution',async()=>{
  const road={...song,genre:'Rock',title:'Road Home'}
  const next={...road,artist:'B',id:'itunes:2'}
  const fill=stationFill(async q=>q==='driving songs'?[next]:[])
  assert.deepEqual(await fill({kind:'activity',name:'В дорогу',id:'activity:В дорогу'},[road],2,null,x=>x,true),[road,next])
})

test('partial road batch can use a second query when the first repeats', async () => {
  const road={...song,genre:'Rock',title:'Road Home'}
  const next={...road,artist:'B',id:'itunes:2'}
  const fill=stationFill(async q=>q==='road trip essentials'?[next]:[road])
  assert.deepEqual(await fill({kind:'activity',name:'В дорогу',id:'activity:В дорогу'},[road],2,null,x=>x,true),[road,next])
})

test('sleep candidates use measured tempo before artist limits', async () => {
  const { sleepPool } = await import('./station-selection.mjs')
  const fast = {...song,id:1}, calm = {...song,id:2,title:'Quiet Sleep'}
  assert.deepEqual(sleepPool([fast,calm], row => row.id===1 ? 150 : 80),[calm])
})
