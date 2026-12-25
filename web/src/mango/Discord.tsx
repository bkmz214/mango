import { useEffect, type RefObject } from 'react'
import { HUB_BASE, hubCall } from '../api'

// Плеер использует локальный прокси, а Discord нужен адрес исходной картинки.
function artwork(src = '') {
  const prefix = HUB_BASE + '/img?u='
  const url = src.startsWith(prefix) ? new URL(src).searchParams.get('u') || '' : src
  return /^https:\/\/[\w.-]+\/[\w./-]+$/.test(url) && url.length <= 512 ? url : ''
}

const clientId = '1585356535180169228'
type Track = {key:string; title:string; artist?:string; cover?:string; duration?:number}

export function useDiscord(audio:RefObject<HTMLAudioElement|null>, track:Track|null|undefined, playing:boolean, enabled:boolean) {
  useEffect(()=>{
    const a = audio.current
    if (!a || !track || !playing || !enabled) return
    let active = false
    const post = (body:object) => { void hubCall('/api/discord', JSON.stringify(body)).catch(()=>{}) }
    const clear = () => {
      if (active) post({clear:true})
      active = false
    }
    const sync = () => {
      if (!active || a.paused || a.ended || a.seeking) return
      post({clientId,title:track.title,artist:track.artist || '',cover:artwork(track.cover),
        position:a.currentTime, duration:Number.isFinite(a.duration) ? a.duration : track.duration || 0})
    }
    const start = () => { active = true; sync() }
    let previous = a.currentTime
    const progress = () => {
      const advanced = a.currentTime > previous
      previous = a.currentTime
      if (!active && advanced && !a.paused && !a.ended && !a.seeking && !a.error && a.readyState >= 2) start()
    }
    const handlers:Record<string,()=>void> = {playing:start,timeupdate:progress,seeked:sync,durationchange:sync,pause:clear,ended:clear,error:clear,emptied:clear,waiting:clear}
    for (const [name, handler] of Object.entries(handlers)) a.addEventListener(name,handler)
    if (!a.paused && a.readyState >= 3 && a.currentTime > 0) start()
    const timer = window.setInterval(sync,25000)
    return ()=>{
      window.clearInterval(timer)
      for (const [name,handler] of Object.entries(handlers)) a.removeEventListener(name,handler)
      clear()
    }
  },[audio,track?.key,track?.artist,track?.title,track?.cover,playing,enabled])
}

export function DiscordSettings({enabled,change}:{enabled:boolean;change:(value:boolean)=>void}) {
  return <label><input type="checkbox" role="switch" checked={enabled} onChange={e=>change(e.target.checked)}/> Показывать музыку в Discord</label>
}
