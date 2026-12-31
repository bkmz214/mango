import test from 'node:test'
import assert from 'node:assert/strict'
import {rankMatrix} from './wave-catalog.mjs'
const song = (artist,title) => ({artist,title})
const meta = [song('Other','First'),song('A, B','Song'),song('Near','Next'),song('C','Else')].map((x,i)=>({...x,id:i+1}))
const m = {dim:2,meta,count:4,ids:[1,2,3,4],mat:Float32Array.of(0,1,1,0,1,0,0,1),invNorms:[1,1,1,1]}
const pl = (...tracks) => [{tracks}]
test('first Wave keeps both playlist directions ahead of the averaged decoys', async () => {
  const {playlistTaste} = await import('./playlist-taste.mjs')
  const {playlistDirections} = await import('./wave-catalog.mjs')
  const tracks = Array.from({length: 12}, (_, i) => song(`Playlist artist ${i}`, `Anchor ${i}`))
  const pairs = [[1,0],[0,1],[.707,.707]]
  const candidates = Array.from({length: 60}, (_, i) => ({...song(`Candidate artist ${i}`, `Held out ${i}`), id:i+1}))
  const matrix = {dim:2,meta:candidates,count:60,ids:candidates.map(t=>t.id),
    mat:Float32Array.from(candidates.flatMap((_,i)=>pairs[Math.floor(i/20)])),invNorms:Array(60).fill(1),mean:[0,0]}
  const library = Object.fromEntries(tracks.map((t,i)=>[String(i),{...t,vec:pairs[i%2]}]))
  const taste = playlistTaste(pl(...tracks),matrix,library)
  const options = {profile:{vec:taste.axis}, seedCentered:true, limit:20, salt:42}
  const baseline = rankMatrix(matrix,options)
  assert.ok(baseline.filter(t=>t.id>40).length>10)
  const profiles = playlistDirections(taste.anchors)
  assert.ok(Math.abs(profiles.reduce((sum, p) => sum + p.share, 0) - 1) < 1e-9, 'доли направлений — доли 0..1')
  assert.ok(profiles.every((p) => p.topArtists && p.topArtists.length > 0), 'у направления есть артисты')
  const result = rankMatrix(matrix,{...options,profiles,minSimilarity:.8})
  assert.equal(result.length,20)
  assert.equal(new Set(result.map(t=>t.id)).size,20)
  assert.equal(result.filter(t=>t.id<=20).length,10)
  assert.equal(result.filter(t=>t.id>20&&t.id<=40).length,10)
  const mixed = rankMatrix(matrix,{...options,limit:40,visible:20,profiles,minSimilarity:.8,mixDirections:true})
  const primaryWithReserve = rankMatrix(matrix,{...options,limit:40,visible:20,minSimilarity:.8})
  assert.deepEqual(mixed.slice(0,15).map(t=>t.id),primaryWithReserve.slice(0,15).map(t=>t.id))
  assert.ok(mixed.slice(15,20).some(t=>t.id<=20))
  assert.ok(mixed.slice(15,20).some(t=>t.id>20&&t.id<=40))
  assert.equal(new Set(mixed.map(t=>t.id)).size,mixed.length)
})

test('personal Wave starts with neighbours of each taste, then varies discoveries', async () => {
  const {playlistTaste} = await import('./playlist-taste.mjs')
  const {playlistDirections} = await import('./wave-catalog.mjs')
  const vectors = [[1,0,0],[0,1,0],[.707,.707,0],[0,0,1]]
  const tracks = vectors.flatMap((_,group) => Array.from({length:20}, (_,i) => ({
    id:group*20+i+1, artist:`Artist ${group}-${i}`, title:`Recording ${i}`,
  })))
  const matrix = {dim:3,meta:tracks,count:80,ids:tracks.map(t=>t.id),mean:[0,0,0],
    mat:Float32Array.from(vectors.flatMap(v=>Array(20).fill(v).flat())),invNorms:Array(80).fill(1)}
  const saved = [...tracks.slice(0,6),...tracks.slice(20,26)]
  const taste = playlistTaste(pl(...saved),matrix)
  const profiles = playlistDirections(taste.anchors)
  const excluded = new Set([...saved.map(t=>t.id),7])
  const run = salt => rankMatrix(matrix, {profile:{vec:taste.axis}, profiles, seedCentered:true,
    excludeIds:excluded, novelty:1, salt, closeStart:3, limit:20, mixDirections:true, minSimilarity:.2}).map(t=>t.id)
  const batches = [4,42,70,99].map(run)
  for (const ids of batches) {
    assert.equal(ids.length,20)
    assert.equal(new Set(ids).size,20)
    assert.ok(ids.every(id=>!excluded.has(id)))
    const head = ids.slice(0,3)
    assert.ok(head.every(id=>id<=40), `averaged decoy in the opening: ${head}`)
    assert.ok(head.some(id=>id<=20) && head.some(id=>id>20), `missing direction: ${head}`)
  }
  assert.ok(new Set(batches.map(ids=>ids.slice(3).join(','))).size>1)
  const otherTaste = rankMatrix(matrix,{profile:{vec:[0,0,1]}, seedCentered:true, novelty:1, salt:42, closeStart:3, limit:20})
  assert.ok(otherTaste.slice(0,3).every(t=>t.id>60))
})

test('first Wave does not pad missing directions with weak matches', () => {
  const primary = {vec:[1,0],share:.5}
  const secondary = {vec:[-1,0],share:.5}
  const result = rankMatrix(m,{profile:primary,profiles:[primary,secondary],minSimilarity:.2,mixDirections:true,limit:20})
  assert.deepEqual(result.map(t=>t.id).sort(),[2,3])
})

test('personal discovery uses raw sound before popularity and preserves fit after exclusions', () => {
  const scores = [.92,.85,.8,.71,.67,.65,.36,.34,.31,.29,.25,.19]
  const tracks = scores.map((_,i)=>({...song(`Voice ${i}`,`Track ${i}`),id:i+1}))
  const matrix = {dim:2,meta:tracks,count:tracks.length,ids:tracks.map(t=>t.id),
    mat:Float32Array.from(scores.flatMap((s,i)=>[s,(i%2?1:-1)*Math.sqrt(1-s*s)])),invNorms:scores.map(()=>1)}
  const options = {profile:{vec:[1,0]}, seedCentered:true, tasteGuard:true, limit:5, novelty:1,
    playlistBonus:Float32Array.from(scores.map((_,i)=>i>=6?.1:0)),
    trends:new Map([[7,1],[8,1]]),trendBoost:.05}
  const lists = [42,56,92,117].map(salt=>rankMatrix(matrix,{...options,salt}).map(t=>t.id))
  for (const ids of lists) {
    assert.equal(ids.length,5)
    assert.ok(ids.every(id=>id<=6),`distant track with boosts entered the queue: ${ids}`)
  }
  assert.ok(new Set(lists.map(ids=>ids.join(','))).size>1)
  const tail = rankMatrix(matrix,{...options,salt:42,excludeIds:new Set([1,2,3,4,5])})
  assert.deepEqual(tail.map(t=>t.id),[6])
})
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

test('current library artists help discovery without audio or duplicate votes', async () => {
  const {playlistTaste,discoveryBonus,cachedPlaylistTaste} = await import('./playlist-taste.mjs')
  const good = {...song('C','Library only'),id:'present',size:100}
  const copy = {...good,id:'copy'}
  const broken = {...song('Near','Empty file'),id:'broken',size:0}
  const lib = {deleted:{...song('Other','Deleted file'),vec:[0,1]}}
  const read = cachedPlaylistTaste()
  const live = read(m,lib,{},'same',()=>[],[good,copy,broken])
  const scores = discoveryBonus(live,m,[],true)
  assert.equal(live.lists,0)
  assert.equal(live.matched,0)
  assert.equal(live.artists,0)
  assert.ok(scores[3]>0 && scores[3]<=.035)
  assert.deepEqual([...scores.slice(0,3)],[0,0,0])
  const single = playlistTaste([],m,lib,{},[good])
  assert.deepEqual(scores,discoveryBonus(single,m,[],true))
  assert.equal(discoveryBonus(live,m,[])[3],0,'playlist-only station ordering must stay unchanged')
  const both = playlistTaste(pl(good),m,lib,{},[good])
  assert.equal(discoveryBonus(both,m,[],true)[3],both.bonus[3])
  const other = read(m,lib,{},'same',()=>[],[])
  assert.deepEqual([...discoveryBonus(other,m,[],true)],[0,0,0,0])
})

test('metadata-only personal taste can bring a library artist into discovery, not the opening',async()=>{
  const {playlistTaste,discoveryBonus} = await import('./playlist-taste.mjs')
  const tracks = Array.from({length:12},(_,i)=>({...song(`Artist ${i+1}`,`Track ${i+1}`),id:i+1}))
  const matrix = {...m,meta:tracks,count:12,ids:tracks.map(t=>t.id)}
  const library = [{...song('Artist 8','Saved'),id:'local-1',size:100}]
  const taste = playlistTaste([],matrix,{}, {},library)
  const opts = {profile:null,limit:8,closeStart:3,playlistBonus:discoveryBonus(taste,matrix,[],true)}
  const rows = rankMatrix(matrix,opts)
  const plain = rankMatrix(matrix,{...opts,playlistBonus:null})
  assert.deepEqual(rows.slice(0,6).map(t=>t.id),plain.slice(0,6).map(t=>t.id))
  assert.equal(new Set(rows.map(t=>t.id)).size,8)
  assert.ok(rows.every(t=>!t.closeOpening),'artist names are not an audio profile')
  assert.equal(rankMatrix(matrix,{...opts,limit:1})[0].id,rankMatrix(matrix,{...opts,limit:1,playlistBonus:null})[0].id,'a one-track opening cannot be a discovery slot')
})
