import test from 'node:test'
import assert from 'node:assert/strict'
import {parseSource, rows} from './yt-source.mjs'
test('video and list require explicit scope',()=>{
  const url='https://youtu.be/abcdefghijk?list=PL1234567890'
  assert.equal(parseSource(url,'video').ambiguous,true)
  assert.equal(parseSource(url,'playlist').videoId,undefined)
  assert.throws(()=>parseSource('https://youtube.com.fake/watch?v=abcdefghijk'))
  assert.throws(()=>parseSource('https://youtube.com/watch?v=abcdefghijk&list=..','playlist'))
})
test('timestamps, numbering and invalid boundaries',()=>{
  assert.equal(rows('1:02:03 A')[0].seconds,3723)
  assert.equal(rows('1. Artist — Song')[0].label,'Artist — Song')
  for(const text of ['0:20 A\n0:20 B','0:20 A\n00:19 B','0:20 A\n00:78 B','0:20 A\n1:00 B']) assert.ok(rows(text,60)[1].issue)
})
