import test from 'node:test'
import assert from 'node:assert/strict'
import {rankMatrix} from './wave-catalog.mjs'
const song = (artist,title) => ({artist,title})
const meta = [song('Other','First'),song('A, B','Song'),song('Near','Next'),song('C','Else')].map((x,i)=>({...x,id:i+1}))
const m = {dim:2,meta,count:4,ids:[1,2,3,4],mat:Float32Array.of(0,1,1,0,1,0,0,1),invNorms:[1,1,1,1]}
const pl = (...tracks) => [{tracks}]
test('playlist: empty, repeated collaborations, alternate versions and ambiguous matches',async()=>{
  const {playlistTaste} = await import('./playlist-taste.mjs')
  assert.equal(playlistTaste([],m).matched,0)
  const a = song('B feat. A','Song')
  const r = playlistTaste(pl(a,a,song('A, B','Song (remix)')),m)
  assert.equal(r.total,2)
  assert.equal(r.matched,1)
  assert.ok(r.bonus[2]>r.bonus[0])
  const dup = {...m,meta:[meta[1],meta[1]],count:2}
  assert.equal(playlistTaste(pl(a),dup).matched,0)
  assert.equal(playlistTaste(pl(song('C','Else')),m).bonus[2],0)
})
test('playlist: local vectors count once, invalid dimensions and missing names ignored',async()=>{
  const {playlistTaste} = await import('./playlist-taste.mjs')
  const t = song('Local','Track')
  const p = pl(t,t,{},song('X','Y'))
  assert.equal(playlistTaste(p,m,{one:{...t,vec:[1]}}).matched,0)
  assert.equal(playlistTaste(p,m,{one:{...t,vec:[1,0]}}).matched,1)
})
test('playlist bonus breaks ties for single and multiple directions without reviving exclusions',()=>{
  const profile = {vec:[1,1],share:.5}
  for(const profiles of [null,[profile,profile]]) {
    const options = {profile,profiles,limit:1,playlistBonus:Float32Array.of(0,.08,0,0)}
    assert.equal(rankMatrix(m,options)[0].id,2)
    assert.notEqual(rankMatrix(m,{...options,excludeIds:new Set([2])})[0].id,2)
  }
})
test('duplicate local copies need consistent audio; same size edits invalidate cache',async()=>{
  const {cachedPlaylistTaste} = await import('./playlist-taste.mjs')
  const get = cachedPlaylistTaste()
  const t = song('Local','Same')
  const lib = {a:{...t,vec:[1,0]},b:{...t,vec:[1,0]}}
  const first = get(m,lib,{},'1',()=>pl(t))
  assert.equal(first.matched,1)
  assert.equal(get(m,lib,{},'1',()=>{throw Error('cache miss')}),first)
  assert.equal(get(m,lib,{},'2',()=>pl(song('Local','Different'))).matched,0)
  assert.equal(get(m,{...lib,b:{...t,vec:[0,1]}},{},'2',()=>pl(t)).matched,0)
})
test('playlist protects the leading three quarters, filling the remainder from reserve',()=>{
  const options = {profile:{vec:[1,1]},limit:3}
  const normal = rankMatrix(m,options)
  const bonus = Float32Array.of(0,0,0,.1)
  const actual = rankMatrix(m,{...options,playlistBonus:bonus})
  assert.deepEqual(actual.slice(0,2),normal.slice(0,2))
  assert.equal(actual[2].id,4)
})
test('playlist uses visible size, not the larger candidate pool',()=>{
  const options = {profile:{vec:[1,1]},limit:4,visible:3}
  const normal = rankMatrix(m, options)
  const mixed = rankMatrix(m,{...options,playlistBonus:Float32Array.of(0,0,0,.1)})
  assert.deepEqual(mixed.slice(0,2),normal.slice(0,2))
  assert.equal(mixed[2].id,4)
  assert.equal(new Set(mixed.map(r=>r.id)).size,4)
})
test('local collaboration requires full cache key, exact title and lead artist',async()=>{
  const {playlistTaste} = await import('./playlist-taste.mjs')
  const track = song('Lead, Guest','New Song')
  const local = {...song('Lead','New Song'),vec:[1,0]}
  const match = (entry, tracks = pl(track)) => playlistTaste(tracks,m,{'lead guest|new song':entry})
  assert.equal(match(local).matched,1)
  assert.ok(match(local).bonus[1]>0)
  assert.equal(match({...local,artist:'Guest'}).matched,0)
  assert.equal(match({...local,title:'New Song (remix)'}).matched,0)
  assert.equal(match({...local,vec:[0,0]}).matched,0)
  assert.equal(match(local,pl(song('Lead, Other','New Song'))).matched,0)
  assert.equal(match(local,[...pl(track),...pl(song('Lead Guest','New Song'))]).matched,0)
  assert.equal(playlistTaste(pl(track),m,{id:local}).matched,0)
  assert.equal(match(local,pl(track,song('Lead','New Song'))).matched,1)
  assert.equal(match(local,pl(song('Lead','New Song'))).matched,0)
})

test('unmatched recordings use distinct artists for genre and one-hop links without claiming audio',async()=>{
  const {playlistTaste,cachedPlaylistTaste} = await import('./playlist-taste.mjs')
  const catalog = {...m,meta:meta.map((row,i)=>({...row,genre:i===3?'Pop':'Dance'}))}
  const a = song('Other','Missing'), b = song('A','Unknown')
  const graph = {nodes:{other:{related:{c:1}},c:{related:{near:1}}}}
  const single = playlistTaste(pl(a,a,song('Other','Missing too')),catalog,{}, {}, [],graph)
  assert.equal(single.matched,0)
  assert.equal(single.bonus[2],0)
  assert.ok(single.bonus[3]>0 && single.bonus[3]<single.bonus[0])
  const both = playlistTaste(pl(a,b),catalog)
  assert.ok(both.bonus[2]>0 && both.bonus[2]<both.bonus[0])
  assert.equal(both.bonus[3],0)
  assert.equal(both.matched,0)
  const covered = playlistTaste(pl(meta[0],meta[1]),catalog,{}, {}, [],graph)
  assert.deepEqual(covered.bonus,playlistTaste(pl(meta[0],meta[1]),catalog).bonus)
  const read = cachedPlaylistTaste(), lib = {}
  const run = g => read(catalog,lib,{},'same',()=>pl(a),undefined,g)
  assert.equal(run(null).bonus[3],0)
  assert.ok(run(graph).bonus[3]>0)
})
test('a ubiquitous genre is not evidence of personal preference',async()=>{
  const {playlistTaste} = await import('./playlist-taste.mjs')
  const all = {...m,meta:meta.map(row=>({...row,genre:'Pop'}))}
  const r = playlistTaste(pl(song('C','Missing'),song('Other','New')),all)
  assert.equal(r.bonus[2],0)
})
test('metadata helps discovery only, without mutating cached bonuses',async()=>{
  const {playlistTaste,discoveryBonus} = await import('./playlist-taste.mjs')
  const graph = {nodes:{other:{related:{c:1}}}}
  const taste = playlistTaste(pl(song('Other','Missing')),m,{}, {}, [],graph)
  const played = {...meta[3], type:'start'}
  assert.ok(taste.bonus[3]>0)
  for (const type of ['start','skip','dislike']) {
    assert.equal(discoveryBonus(taste,m,[{...played,type}])[3],0)
  }
  assert.equal(discoveryBonus(taste,m,[{...played,preview:true}])[3],taste.bonus[3])
  assert.ok(taste.bonus[3]>0)
})
