import test from 'node:test'
import assert from 'node:assert/strict'
import * as local from './wave-local.mjs'
import { sessionState } from './session-context.mjs'

const now = Date.now()
test('two different confirmed tracks strengthen the session, not two events on one', () => {
  const row = { vec: [1,0], ts: now, weight: 1, type: 'finish', track: 'a' }
  const weight = track => sessionState([row, {...row, type:'like', track}], now).weight
  assert.ok(weight('b') > weight('a'))
})
test('cooldown moves only a repeatedly skipped song; expires or resets with positive feedback', () => {
  const a = { artist:'band', title:'song' }, b = {...a, title:'other'}
  const skip = { ...a, ts:now-100, type:'skip', pos:40, dur:200 }
  const rows = [a,b]
  const order = (events, t=now) => local.deferSkipped(rows, events, t)
  assert.deepEqual(order([skip]), rows)
  assert.deepEqual(order([skip,{...skip,ts:now-50}]), [b,a])
  assert.deepEqual(order([skip,skip,{...skip,type:'like',ts:now}]), [a,b])
  assert.deepEqual(order([skip,skip], now+8*86400000), [a,b])
  assert.deepEqual(order([skip,{...skip, pos:120}]), [a,b])
})
test('all quick skips widen exploration without inventing a positive profile; like restores artist', () => {
  const row = {artist:'A', type:'skip', quickSkip:true, weight:-.05, vec:[1,0], ts:now-10}
  const rows = Array(5).fill(row)
  const miss = sessionState(rows, now)
  assert.equal(miss.weight,0)
  assert.ok(miss.explore > 0 && miss.explore <= .5)
  assert.ok(miss.bannedArtists.has('a'))
  const accepted = sessionState([...rows,{...row,type:'like',weight:2,quickSkip:false,ts:now}],now)
  assert.equal(accepted.bannedArtists.has('a'),false)
})
test('personal queue: defer a single session skip, including a local copy; restore on acceptance or timeout',()=>{
  const a = {artist:'One',title:'Track'}, b = {artist:'Two',title:'Other'}
  const skip = {...a,type:'skip',pos:2,dur:90,ts:now-10}
  const order = (events,t=now) => local.deferSkipped([a,b],events,t,true)
  assert.deepEqual(order([skip]),[b,a])
  assert.deepEqual(order([skip],now+86400000),[a,b])
  assert.deepEqual(order([skip,{...skip,type:'like',ts:now}]),[a,b])
  assert.deepEqual(order([{...skip,technical:true}]),[a,b])
  assert.deepEqual(local.deferSkipped([a],[skip],now,true),[a])
})
test('space adjacent lead artists across a queue boundary without dropping a small pool',async()=>{
  const {arrangeVersions} = await import('./version-taste.mjs')
  const a={artist:'One',title:'First'}, b={artist:'One, Two',title:'Second'}, c={artist:'Three',title:'Third'}
  assert.deepEqual(arrangeVersions([b,c],{previous:a}),[c,b])
  assert.deepEqual(arrangeVersions([a,b,c]),[a,c,b])
  assert.deepEqual(arrangeVersions([a,b]),[a,b])
})
