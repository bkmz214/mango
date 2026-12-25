import fs from 'node:fs'
import {join} from 'node:path'
import {Writable} from 'node:stream'
import {streamToResponse} from '../yt-stream.mjs'

// Лабораторный путь: без отправки клиенту до проверки файла.
export async function hybrid(id,dir,extract,{clock=Date.now,transfer=streamToResponse}={}) {
  if(!/^[\w-]{11}$/.test(id))throw Error('invalid id')
  const start=clock(),left=()=>14000-(clock()-start)
  const row={id,attempts:[]}
  for(const engine of ['fix','dlp']) {
    if(left()<=0)break
    const attempt={engine,errors:[]};row.attempts.push(attempt)
    let info,timer
    try {
      info=await Promise.race([extract(engine,id),new Promise((_,reject)=>{
        timer=setTimeout(()=>reject(Error('deadline')),Math.max(1,left()))
      })])
    } catch {attempt.errors.push('extract');continue} finally {clearTimeout(timer)}
    if(info?.id!==id || !(info.seconds>0)){attempt.errors.push(info?.error||'metadata');continue}
    const languages=new Set(info.formats.filter(f=>f.original).map(f=>f.language))
    if(languages.size!==1){attempt.errors.push('ambiguous');continue}
    for(const code of [140,251]) {
      if(left()<=0)break
      const matches=info.formats.filter(f=>f.code===code && f.original===true)
      if(matches.length!==1)continue
      const f=matches[0]
      if(!Number.isSafeInteger(f.size)||f.size<32768||!f.url?.startsWith('https://'))continue
      const target=join(dir,Buffer.from(id).toString('hex')+(code===140?'.m4a':'.webm'))
      const tmp=target+'.part'
      let first
      try {
        const sink=new Writable({write(chunk,enc,done){first??=clock()-start;done()}})
        sink.writeHead=()=>{}
        await transfer(f.url,tmp,sink,{timeout:3000,headerTimeout:3000,signal:AbortSignal.timeout(Math.max(1,left())),
          webmSize:code===251?f.size:undefined})
        const data=fs.readFileSync(tmp)
        if(data.length!==f.size || (code===140?data.toString('ascii',4,8)!=='ftyp':data.readUInt32BE()!==0x1a45dfa3))throw Error('invalid')
        if(left()<=0)break
        fs.renameSync(tmp,target)
        return {...row,engine,code,first,end:clock()-start,seconds:info.seconds,bytes:data.length,target}
      } catch(e){attempt.errors.push([code,e.code||'invalid'])}
      finally {fs.rmSync(tmp,{force:true})}
    }
  }
  return {...row,end:clock()-start}
}
