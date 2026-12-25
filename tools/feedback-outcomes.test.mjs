import {test} from 'node:test'
import assert from 'node:assert/strict'
import {skipWeight, SKIP_STEPS, eventWeight, annotateSkips, cancelSkips} from './rank.mjs'
const ev = (type, ts, extra={}) => ({type, artist:'A', title:'B', ts, ...extra})
const weigh = events => cancelSkips(annotateSkips(events, 10000)).map(eventWeight)

test('skip escalation saturates even with an artist penalty', () => {
  for (const skipRepeat of [3,4,8,99]) assert.equal(skipWeight({skipRepeat,artistSkips:8}), SKIP_STEPS.at(-1))
})
test('one play: skip or finish supersedes its start, even if a later like cancels the skip', () => {
  const pair = [ev('start',1), ev('skip',2,{pos:10,dur:100})]
  assert.deepEqual(weigh(pair),[0,-.05])
  assert.deepEqual(weigh([...pair,ev('like',3)]),[0,2])
  assert.deepEqual(weigh([ev('start',1),ev('finish',2)]),[0,1])
})
test('preview and technical events never cancel or strengthen a real skip', () => {
  const rows = [ev('skip',1,{preview:true}),ev('skip',2,{technical:true}),ev('skip',3),ev('finish',4,{preview:true})]
  assert.deepEqual(weigh(rows).filter(Boolean),[-.05])
})
test('long-term feedback ignores browsing and bounds the total rejection per song', async () => {
  const {feedbackEvents} = await import('./rank.mjs')
  const rows = Array.from({length:20},(_,i)=>ev('skip',i+1,{pos:12,dur:100}))
  const total = feedbackEvents(rows,10000).reduce((s,e)=>s+eventWeight(e),0)
  assert.ok(total >= -0.86 && total <= -0.6)
  assert.equal(feedbackEvents([ev('start',1),ev('skip',2,{pos:1,dur:90})],10000).filter(eventWeight).length,0)
})
test('partial listens stay weaker than a full finish; explicit repeat survives pairing',()=>{
  assert.equal(eventWeight(ev('finish',1,{ratio:null,pos:10,dur:100})),0)
  assert.ok(eventWeight(ev('finish',1,{ratio:.6})) < .5)
  const pair = [ev('start',1,{selected:true}),ev('finish',2,{ratio:1})]
  assert.ok(weigh(pair)[1]>1)
})
