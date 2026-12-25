import test from 'node:test'
import assert from 'node:assert/strict'
import {sleepCandidate,ACTIVITIES} from './stations-spec.mjs'

test('sleep requires positive cues and consistent genres',()=>{
  const song={artist:'A',title:'Quiet sleep'}
  assert.equal(sleepCandidate(song,['Ambient']),true)
  for(const genres of [[],['Rock'],['Ambient','Metal'],['Hardcore'],['Electronic'],['Unknown']])assert.equal(sleepCandidate(song,genres),false)
  for(const title of ['Forever','Ambient Hardstyle','Calm rock','Sleep EDM','Quiet Techno','Calm House'])assert.equal(sleepCandidate({...song,title},['Ambient']),false)
  assert.equal(sleepCandidate({...song,bpm:170},['Ambient']),false)
})
test('activity profiles have distinct selection rules',()=>{
  assert.equal(new Set(ACTIVITIES.map(x=>JSON.stringify([x.genres,x.axis,x.tempo]))).size,ACTIVITIES.length)
})
