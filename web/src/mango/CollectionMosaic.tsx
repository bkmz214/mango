import { useState, type ReactNode } from 'react'
import './SearchLists.css'

export function mosaicCovers(covers:string[], online=false) {
  const cells:string[]=[]
  for(const cover of covers){
    const src=cover?.trim() || ''
    if(!src || /d41d8cd98f00b204e9800998ecf8427e/i.test(src)) {
      if(!online) cells.push('')
    }
    else if(!cells.includes(src)) cells.push(src)
    if(cells.length===4) break
  }
  if(!cells.length && !online) return ['']
  return cells.length>1 && cells.length<4 ? [...cells,...cells.slice(0,4-cells.length)] : cells
}

export function CollectionMosaic({covers,online=false,children}:{covers:string[];online?:boolean;children:(cover:string,index:number)=>ReactNode}) {
  const [failed,setFailed]=useState<string[]>([])
  const filled=mosaicCovers(online ? covers.filter(s=>!failed.includes(s?.trim())) : covers,online)
  const grid=filled.length>1
  return <span className={'collection-art'+(grid?' grid4':'')}>
    {filled.length ? filled.map((s,i)=><span className={online?'collection-art-cell':'collection-art-cell cover'} key={s+':'+i}
      onErrorCapture={online ? ()=>setFailed(prev=>prev.includes(s)?prev:[...prev,s]) : undefined}>
      {s && children(s,i)}</span>) : <span className="collection-art-empty" aria-hidden="true">♫</span>}
  </span>
}
