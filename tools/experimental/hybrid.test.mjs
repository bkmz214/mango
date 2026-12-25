import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {join} from 'node:path'
import {hybrid} from './hybrid.mjs'

const id='R708rOwuHSI'
const track={id,seconds:144,formats:[{code:140,size:65536,url:'https://test.invalid',language:'en',original:true}]}
for(const mode of ['success','wrong-id','translation','partial','expired','ambiguous','both-fail']) test(mode,async t=>{
  const dir=fs.mkdtempSync(join(import.meta.dirname,'lab-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  let now=0, calls=[],transfers=0
  const result=await hybrid(id,dir,async engine=>{
    calls.push(engine)
    if(engine==='dlp')return track
    if(mode==='wrong-id')return {...track,id:'other'}
    if(mode==='translation')return {...track,formats:[{...track.formats[0],original:false}]}
    if(mode==='ambiguous')return {...track,formats:[...track.formats,...track.formats]}
    if(mode==='expired')now=14001
    return track
  },{clock:()=>now,transfer:async (_,file)=>{
    transfers++
    const buf=Buffer.alloc(mode==='both-fail'||(mode==='partial'&&transfers===1)?32768:65536)
    buf.write('ftyp',4);fs.writeFileSync(file,buf)
  }})
  assert.equal(result.engine,mode==='success'?'fix':['expired','both-fail'].includes(mode)?undefined:'dlp')
  assert.equal(transfers,mode==='expired'?0:['partial','both-fail'].includes(mode)?2:1)
  assert.deepEqual(calls,['success','expired'].includes(mode)?['fix']:['fix','dlp'])
  assert.equal(fs.readdirSync(dir).length,result.engine?1:0)
})
