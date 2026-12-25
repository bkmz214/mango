// node tools/experimental/bench.mjs <fresh-lab-dir-with-py> <json-array-of-ids>
import fs from 'node:fs'
import {join,resolve} from 'node:path'
import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {hybrid} from './hybrid.mjs'

const lab=resolve(process.argv[2]), ids=JSON.parse(fs.readFileSync(process.argv[3])).map(x=>x.id??x)
if(ids.length!==30 || new Set(ids).size!==30 || ids.some(i=>!/^[-\w]{11}$/.test(i)))throw Error('expected 30 distinct IDs')
const dir=fs.mkdtempSync(join(lab,'run-')),workers={},rows=[]
console.log(dir)
const python=resolve('bin/python/python.exe')
try {
  for(const name of ['fix','dlp']){
    const p=spawn(python,['-B','-u',join(import.meta.dirname,'resolve.py'),name,join(lab,'py')],{
      cwd:dir,stdio:['pipe','pipe','ignore'],windowsHide:true,
      env:{...process.env,TEMP:dir,TMP:dir,XDG_CACHE_HOME:dir,PYTHONDONTWRITEBYTECODE:'1'},
    })
    workers[name]={p,lines:createInterface({input:p.stdout})[Symbol.asyncIterator](),exit:once(p,'exit')}
  }
  async function extract(name,id){
    const w=workers[name]
    w.p.stdin.write(id+'\n')
    w.pending=w.lines.next()
    const line=await w.pending
    if(line.done)throw Error('worker exited')
    return JSON.parse(line.value)
  }
  for(const id of ids){
    const r=await hybrid(id,dir,extract)
    await Promise.all(Object.values(workers).map(w=>w.pending))
    if(r.target){
      try {
        r.duration=Number(execFileSync('python',['-B',process.env.MANGO_PROBE,r.target,'--field','duration'],{stdio:['ignore','pipe','ignore']}))
        r.ok=Math.abs(r.duration-r.seconds)<1
      } catch {r.ok=false}
      delete r.target
    } else r.ok=false
    rows.push(r);fs.writeFileSync(join(dir,'report.json'),JSON.stringify(rows,null,2))
    console.log(id,r.ok?r.engine:'fail',r.first,r.end,JSON.stringify(r.attempts.map(x=>x.errors)))
  }
} finally {
  for(const {p} of Object.values(workers))p.stdin.end()
  await Promise.all(Object.values(workers).map(w=>w.exit))
}
