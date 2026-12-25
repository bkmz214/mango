import test from 'node:test'
import assert from 'node:assert/strict'
import { cachedPlaylistTaste } from './playlist-taste.mjs'

const song = (id,title) => ({id,artist:'Artist',title})
const regular = song('1','Song (Remix)'), wanted = song('2','Song')
const playlists = [{tracks:[wanted]}]
const matrix = {dim:2,count:1,meta:[song('3','Other')],mat:Float32Array.of(1,0),invNorms:[1]}

test('background: one exact playlist file first, then remaining local files; no duplicate work', async()=>{
  const { backgroundLibrary } = await import('./library-background.mjs')
  const tick = backgroundLibrary()
  const calls = [], library = {}, warming = new Set()
  const options = {songs:[regular,wanted], playlists, library, warming, dim:2, busy:()=>false,
    embed:async id=>{ calls.push(id); assert.ok(warming.has(id)); return Float32Array.of(1,0) }, save:()=>taste.invalidate()}
  const taste = cachedPlaylistTaste()
  assert.equal(taste(matrix,library,{},'same',()=>playlists).matched,0)
  await Promise.all([tick(options), tick(options)])
  assert.deepEqual(calls,['2'])
  assert.deepEqual(library['2'].vec,[1,0])
  assert.equal(taste(matrix,library,{},'same',()=>playlists).matched,1)
  await tick(options); await tick(options)
  assert.deepEqual(calls,['2','1'])
  assert.equal(warming.size,0)
})

test('background: skip busy, ambiguous and empty files; back off failed or malformed embeddings',async()=>{
  const { backgroundLibrary } = await import('./library-background.mjs')
  const tick = backgroundLibrary(), calls = [], library = {}
  const options = {songs:[wanted,song('3','Song'),{...regular,size:0},song('4','A'),song('5','B'),song('6','C')],
    playlists,library,warming:new Set(),dim:2,busy:()=>true,save:()=>{},
    embed:async id=>{calls.push(id); if(id==='4') throw Error('paused'); return id==='5'?[NaN,1]:[0,1]}}
  await tick(options)
  assert.deepEqual(calls,[])
  options.busy=()=>false
  await tick(options); await tick(options); await tick(options)
  assert.deepEqual(calls,['4','5','6'])
  assert.deepEqual(Object.keys(library),['6'])
  assert.equal(options.warming.size,0)
})

test('only a unique current file resolves conflicting old vectors, and cache follows rescans',()=>{
  const taste = cachedPlaylistTaste()
  const library = {old:{...wanted,vec:[0,1]}, '2':{...wanted,vec:[1,0]}}
  const read = songs => taste(matrix,library,{},'same',()=>playlists,songs)
  assert.equal(read([]).matched,0)
  assert.equal(read([wanted]).matched,1)
  assert.equal(read([wanted]).bonus[0] > 0,true)
  assert.equal(read([wanted,song('9','Song')]).matched,0)
  assert.equal(read([song('2','Song (Remix)')]).matched,0)
})
