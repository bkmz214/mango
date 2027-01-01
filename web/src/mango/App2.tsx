import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { VolumeX, WifiOff } from 'lucide-react'
import './extras.css'
import { smartShuffleQueue } from './smartShuffle'
import { TasteSummary } from './TasteSummary'
import { DiscordSettings, useDiscord } from './Discord'
import { parseTheme, parseNovelty, type Theme } from './profileSettings'
import { ytIdFromPath } from './ytCover'
import { loadConfig } from '../api'
import { WaveLandscape, waveTones } from './WaveLandscape'
import { alternatives, matchesQuery, matchingArtists, rankSearch, songsOnly } from './smartSearch'
import { phraseResults } from './phraseSearch'
import AccentPicker from './AccentPicker'
import SettingHint from './SettingHint'
import { paintWave } from './waveColor'
import type { RefObject } from 'react'

type AudioRef = RefObject<HTMLAudioElement | null>
export const artistNames = (s: string) => [...new Set(s.split(/\s*[,;、]\s*|\s+(?:&|feat\.?|ft\.?|featuring|×|x)\s+/i).map(x => x.trim()).filter(Boolean))]
/** Основной исполнитель: по нему работают запрет и настройка «реже/чаще». */
export const primaryArtist = (s: string) => artistNames(s)[0] || String(s || '').trim()

function ArtistLinks({ artist, visit }: { artist: string; visit: (name: string) => void }) {
  return artistNames(artist).map((name, i, names) => (
    <span key={name} className="artist-link"><button type="button" onClick={e => {
      e.stopPropagation()
      visit(name)
    }}>{name}</button>{i < names.length - 1 ? ', ' : ''}</span>
  ))
}
const nativeCatalog = (args:object) => (window as unknown as {__TAURI_INTERNALS__: {invoke:(cmd:string,args:object)=>Promise<string>}}).__TAURI_INTERNALS__.invoke('artist_catalog',args).then(raw=>JSON.parse(raw))
type AlbumArt = {cover_medium:string; cover_big?:string; cover_xl?:string}
type Release = AlbumArt & {id:number; title:string; artist?:{id:number}}
function albumArt(album: AlbumArt) {
  return {cover:album.cover_medium, coverLarge:album.cover_xl || album.cover_big}
}
type MediaWithArt = HubMedia & {coverLarge?:string}
type Credit = {name:string; role?:string}
export function creditedNames(track:{artist:Credit;contributors?:Credit[]}) {
  const names = new Map<string,string>()
  for(const c of track.contributors || []) {
    if(c.role && !/^(main|featured|featuring|artist|performer)$/i.test(c.role))continue
    const key=c.name?.trim().toLowerCase()
    if(key && !names.has(key))names.set(key,c.name.trim())
  }
  const main=track.artist.name.trim()
  return [...(names.has(main.toLowerCase())?[]:[main]),...names.values()].join(', ')
}
function useTrackCredits(rows:HubMedia[],limit:number){
  const [credits,setCredits]=useState<Record<string,string>>({})
  useEffect(()=>{
    if(!('__TAURI_INTERNALS__' in window))return
    let alive=true
    const pending=rows.slice(0,limit).filter(t=>/^dz:\d+$/.test(String(t.id)) && !credits[t.id])
    async function worker(){
      while(alive && pending.length){
        const t=pending.shift()!
        const id=Number(String(t.id).slice(3))
        try {
          const detail=await nativeCatalog({name:'',section:'credits',artist:id,offset:0})
          if(alive && detail.id===id && detail.contributors?.length){
            const artist=creditedNames(detail)
            setCredits(prev=>({...prev,[t.id]:artist}))
          }
        }catch{ /* Keep the catalog attribution when offline. */ }
      }
    }
    void worker();void worker()
    return ()=>{alive=false}
  },[rows,limit])
  return rows.map(t=>credits[t.id]?{...t,artist:credits[t.id]}:t)
}
type ArtistMenu = (e: React.MouseEvent, track: HubMedia) => void
function ArtistRow({track,index,play,visit,menu}:{track:HubMedia;index:number;play:()=>void;visit?:(name:string)=>void;menu?:ArtistMenu}){
  return <div className="artist-song" onClick={play} onContextMenu={e=>menu?.(e,track)}>
    <span>{index+1}</span><span className="cover"><Cover src={artUrl(track.cover)}/></span>
    <div><button className="song-launch">{track.title}</button>
      <small><ArtistLinks artist={track.artist || ''} visit={name => visit?.(name)} /></small>
    </div><Play size={16}/>
  </div>
}
export function Discography({id,name,play,onArt,visit,menu}:{id:number;name:string;play:(list:HubMedia[],index:number)=>void;onArt?:(urls:string[])=>void;visit?:(name:string)=>void;menu?:ArtistMenu}) {
  const [albums,setAlbums]=useState<Release[]>([])
  useEffect(()=>{if(albums.length)onArt?.(albums.map(a=>a.cover_medium).filter(Boolean))},[albums,onArt])
  const [selected,select]=useState<Release>()
  const [songs,setSongs]=useState<HubMedia[]>([])
  const annotated=useTrackCredits(songs,songs.length)
  const [offset,setOffset]=useState(0)
  const [next,setNext]=useState(false)
  const [status,setStatus]=useState('Загрузка…')
  const [retry,reload]=useState(0)
  useEffect(()=>{
    const ctrl=new AbortController()
    const section=selected?'tracks':'albums'
    const artist=selected?.id ?? id
    const path=selected?`album/${artist}/tracks`:`artist/${artist}/albums`
    async function load(){
      setStatus('Загрузка…');setNext(false)
      const result='__TAURI_INTERNALS__' in window ? await nativeCatalog({name,section,artist,offset}) : await fetch(`https://api.deezer.com/${path}?index=${offset}&limit=50`,{signal:ctrl.signal}).then(r=>r.json())
      if(ctrl.signal.aborted)return
      if(!Array.isArray(result.data))throw Error()
      if(selected){
        const tracks:HubMedia[]=result.data.map((h:ReleaseTrack)=>({id:`dz:${h.id}`,title:h.title,artist:creditedNames(h),album:selected.title,...albumArt(selected),duration:h.duration,source:'deezer'}))
        setSongs(prev=>[...new Map([...prev,...tracks].map(t=>[t.id,t])).values()])
      }else{
        const releases:Release[]=result.data
        setAlbums(prev=>[...new Map([...prev,...releases].map(a=>[a.id,a])).values()])
      }
      setNext(!!result.next && result.data.length>0);setStatus('')
    }
    load().catch(()=>{if(!ctrl.signal.aborted)setStatus('Повторить загрузку')})
    return ()=>ctrl.abort()
  },[name,id,selected,offset,retry])
  return <section><h2>{selected?.title || 'Дискография · альбомы и синглы'}</h2>
    {selected?<><button className="big-btn" onClick={()=>{select(undefined);setOffset(0)}}>Все релизы</button>
      {annotated.map((t,i)=><ArtistRow key={t.id} track={t} index={i} play={()=>play(annotated,i)} visit={visit} menu={menu}/>)}</>:
      <div className="album-strip">{albums.map(a=><button key={a.id} onClick={()=>{setSongs([]);setOffset(0);select(a)}}><span className="cover"><Cover src={artUrl(a.cover_medium)}/></span>{a.title}</button>)}</div>}
    {next && <button className="big-btn" onClick={()=>setOffset(n=>n+50)}>Ещё {selected?'треки':'релизы'}</button>}
    {status && <button disabled={status==='Загрузка…'} onClick={()=>reload(x=>x+1)}>{status}</button>}</section>
}
const canonical = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
const chartNames: Record<string,string> = {all:'Общий', apple:'Apple Music', yandex:'Яндекс Музыка', shazam:'Shazam'}

function Timeline({ audio, duration, format }: { audio: AudioRef; duration: number; format: (n:number)=>string }) {
  const [time, update] = useState(audio.current?.currentTime || 0)
  useEffect(() => {
    const el = audio.current
    const sync = () => update(el?.currentTime || 0)
    const events = ['timeupdate','seeking','loadedmetadata','emptied']
    events.forEach(k => el?.addEventListener(k, sync))
    return () => events.forEach(k => el?.removeEventListener(k, sync))
  }, [audio])
  const elapsed = time ? format(time) : '0:00'
  return <div className="listen-time"><span>{elapsed}</span>
    <input type="range" aria-label="Перемотка большого плеера" min={0} max={duration || 1} disabled={!duration} value={Math.min(time,duration)} step={0.1} aria-valuetext={`${elapsed} из ${format(duration)}`} onKeyDown={e=>e.stopPropagation()} onChange={e=>{if(audio.current) audio.current.currentTime = e.target.valueAsNumber; update(e.target.valueAsNumber)}}/>
    <span>{duration > 0 ? format(duration) : '—:—'}</span></div>
}

export function parseEnhanced(raw: string) {
  const stamp = (m:string,s:string) => +m * 60 + +s
  const shift = Number(raw.match(/\[offset:([+-]?\d+)\]/i)?.[1] || 0) / 1000
  return raw.split(/\r?\n/).flatMap(row => {
    const times = [...row.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)]
    const body = row.replace(/\[\d+:\d+(?:\.\d+)?\]/g,'').trim()
    const text = body.replace(/<\d+:\d+(?:\.\d+)?>/g,'').trim()
    if (!text) return []
    return times.map(([,m,s]) => {
      const t = stamp(m,s) - shift
      const words = [...body.matchAll(/<(\d+):(\d+(?:\.\d+)?)>([^<]*)/g)].map(([,a,b,w])=>({t:stamp(a,b) - shift + stamp(m,s) - stamp(times[0][1],times[0][2]),w}))
      const timed = words.filter(x=>x.w.trim()).length > 1 && words.map(x=>x.w).join('').trim() === text && words.every((x,i)=>!i || x.t > words[i-1].t)
      return {t,text,words:timed ? words : []}
    })
  }).sort((a,b)=>a.t-b.t)
}

type ReaderText = {plain?:string; synced?:string; untimed?:boolean; original?:{lrc:string; duration:number; slower:boolean}}
const lyricCache = new Map<string,ReaderText>()
const latinLetters = 'a b v g d e e zh z i y k l m n o p r s t u f kh ts ch sh shch _ y _ e yu ya'.split(' ')
const latinQuery = (s:string)=>s.replace(/[а-яё]/gi,c=>{
  const letter=latinLetters['абвгдеёжзийклмнопрстуфхцчшщъыьэюя'.indexOf(c.toLowerCase())]
  return letter==='_'?'':c===c.toUpperCase()?letter[0].toUpperCase()+letter.slice(1):letter
})
const lyricKey = (s:string)=>canonical(latinQuery(s.replace(/ремикс/gi,'remix').replace(/\brmx\b/gi,'remix')))
type Hit = {artistName:string;trackName:string;duration:number;plainLyrics?:string;syncedLyrics?:string}
async function searchLyrics(name:string,title:string,signal:AbortSignal):Promise<Hit[]> {
  if(signal.aborted)return []
  if('__TAURI_INTERNALS__' in window)return nativeCatalog({section:'lyrics',name,title,artist:null,offset:0})
  const params=new URLSearchParams({artist_name:name,track_name:title})
  return fetch('https://lrclib.net/api/search?'+params,{signal:AbortSignal.any([signal,AbortSignal.timeout(6000)])}).then(r=>r.json())
}

async function remixText(artist:string,title:string,base:string,duration:number|undefined,signal:AbortSignal):Promise<ReaderText|null> {
  const credits=artistNames(artist).slice(0,3)
  const native='__TAURI_INTERNALS__' in window
  if(!duration || !credits.length || signal.aborted)return null
  // Короткий запрос расширяет выдачу, но версия должна совпасть полностью.
  const queries=new Map<string,[string,string]>()
  for(const name of credits){
    for(const pair of [[name,base],[latinQuery(name),latinQuery(base)]] as const){
      queries.set(JSON.stringify(pair),[...pair])
    }
  }
  const hits=await Promise.all([...queries.values()].map(async ([name,track])=>{
    const results=await searchLyrics(name,track,signal).catch(()=>[])
    return results.filter(h=>lyricKey(h.trackName)===lyricKey(title) && Math.abs(h.duration-duration)<3 &&
      artistNames(h.artistName).some(a=>lyricKey(a)===lyricKey(name)) && h.syncedLyrics && parseEnhanced(h.syncedLyrics).length>1)
  }))
  const match=hits.flat().sort((a,b)=>Math.abs(a.duration-duration)-Math.abs(b.duration-duration))[0]
  if(match)return {synced:match.syncedLyrics}
  if(native && !signal.aborted){
    try {
      const catalog=await nativeCatalog({section:'appleLyrics',name:credits[0]+' '+title,artist:null,offset:0})
      type Recording={trackId:number;trackName:string;artistName:string;trackTimeMillis:number;trackViewUrl:string}
      const hit=(catalog.results as Recording[]).find(h=>canonical(h.trackName)===canonical(title) &&
        Math.abs(h.trackTimeMillis/1000-duration)<3 && credits.every(c=>artistNames(h.artistName).some(a=>canonical(a)===canonical(c))))
      if(hit && !signal.aborted){
        const record=await nativeCatalog({section:'shazamLyrics',name:title,artist:hit.trackId,offset:0})
        const plain=record?.recordingOf?.lyrics?.text?.trim()
        if(plain && canonical(record.name)===canonical(title))return {plain}
      }
    } catch { /* Нет подтверждённого текста этой версии. */ }
  }
  return null
}

const remixSuffix = /(?:\s+[хx×]\s+|\s*[-–—(\[]\s*)(?:mylancore|hardstyle|hardtekk|phonk|hoodtrap|(?:[^()\[\]]{1,36}\s+)?(?:mashup|remix|ремикс|rmx|bootleg|edit|bass boosted))\s*[)\]]?\s*$|\s+(?:remix|ремикс|rmx|bootleg|mashup)$/i

async function findText(artist:string,title:string,duration:number|undefined,lookup: typeof getLyrics, signal:AbortSignal, actual:number):Promise<ReaderText|null> {
  const lead = artistNames(artist)[0] || artist
  const speed = /\s*(?:[([]|[-–—])\s*(?:(?:super|ultra)\s+)?(slowed|spee?d\s*up)(?:\s+version)?\s*[)\]]?\s*$/i.exec(title)
  const remix = remixSuffix.exec(title)
  const base = speed ? title.slice(0,speed.index).trim() : remix ? title : title.replace(/\s*(?:[([]|[-–—] )\s*(?:feat\b|ft\b|official|(?:super |ultra )?slowed|sped up|speed up|remaster|remix|radio edit).*$/i,'').trim()
  const targetDuration = actual || duration
  const direct = lookup(artist,title,targetDuration).catch(()=>null)
  const search = async () => {
    const hits = await searchLyrics(lead,base,signal)
    const sameArtist = hits.filter(h=>artistNames(h.artistName).some(n=>canonical(n)===canonical(lead)))
    if (!speed && actual && duration && Math.abs(actual-duration)>4) {
      const variant = sameArtist.find(h=>{
        const suffix = /\s*(?:[([]|[-–—])\s*(?:(?:super|ultra)\s+)?(slowed|spee?d\s*up)\s*[)\]]?\s*$/i.exec(h.trackName)
        return suffix && canonical(h.trackName.slice(0,suffix.index))===canonical(title) &&
          (/^slowed$/i.test(suffix[1]) === (actual>duration)) && Math.abs(actual-h.duration)<1 &&
          h.syncedLyrics && parseEnhanced(h.syncedLyrics).length>1
      })
      if (variant) return {plain:variant.plainLyrics,synced:variant.syncedLyrics,variant:true}
    }
    const delta = (h:Hit)=>targetDuration ? Math.abs(h.duration-targetDuration) : 0
    const choices = sameArtist.filter(h=>[canonical(title),canonical(base)].includes(canonical(h.trackName)) && (h.syncedLyrics || h.plainLyrics) &&
      (delta(h)<4 || (speed && canonical(h.trackName)===canonical(base))))
    const competing = choices.filter(h=>canonical(title)===canonical(h.trackName) && delta(h)<4 && h.syncedLyrics)
    const score = (h:Hit)=> (canonical(title)===canonical(h.trackName)?100:0) + (h.syncedLyrics && delta(h)<4?20:0) - Math.min(60,delta(h))
    const best = choices.sort((a,b)=>score(b)-score(a))[0]
    if (!best) return null
    if (new Set(competing.map(h=>h.syncedLyrics)).size > 1) {
      // Две записи с разными таймкодами — не повод включать равномерную
      // синхронизацию с 0:00 (текст уезжал задолго до вокала). Берём
      // ближайшую по длительности версию с настоящими таймкодами.
      const syncedBest = competing.slice().sort((a, b) => Math.abs(a.duration - (targetDuration || 0)) - Math.abs(b.duration - (targetDuration || 0)))[0]
      return { plain: best.plainLyrics || parseEnhanced(best.syncedLyrics || '').map(line=>line.text).join('\n'), synced: syncedBest?.syncedLyrics || '' }
    }
    const original = speed
      ? choices.find(h=>canonical(h.trackName)===canonical(base) && h.duration>0 && h.syncedLyrics && parseEnhanced(h.syncedLyrics).length>1)
      : undefined
    return {plain:best.plainLyrics || parseEnhanced(best.syncedLyrics || '').map(x=>x.text).join('\n'), synced:delta(best)<4 && canonical(title)===canonical(best.trackName) ? best.syncedLyrics : '',
      original: original?.syncedLyrics && speed ? {lrc:original.syncedLyrics,duration:original.duration,slower:/^slowed$/i.test(speed[1])} : undefined}
  }
  const alternative = search().catch(()=>null)
  const exact = await direct
  const other = await alternative
  if (other?.variant) return other
  // Точный /api/get уже проверил исполнителя, название и длительность —
  // он важнее расхождения между несколькими версиями в общем поиске.
  if (exact?.synced) return exact
  if (other?.synced) return {synced:other.synced,plain:other.plain}
  if (other?.original) {
    if (!signal.aborted && lead !== artist) {
      const single = await lookup(lead,title,targetDuration).catch(()=>null)
      if (single?.synced) return single
    }
    return {original:other.original}
  }
  if (speed) return null
  if (remix && remix.index>0) {
    const found=await remixText(artist,title,title.slice(0,remix.index).trim(),targetDuration,signal)
    const remBase = found || (exact?.plain ? exact : other?.plain ? other : null)
    if (remBase || signal.aborted) return remBase
    return (await getAudsetLyrics(artist, title, base, targetDuration, true).catch(() => null)) || null
  }
  if (exact?.plain || other?.plain) return exact?.plain ? exact : other
  if (!signal.aborted && lead !== artist) {
    const single=await lookup(lead,title,targetDuration).catch(()=>null)
    if(single?.plain || single?.synced)return single
  }
  if(!signal.aborted && lead && base){
    const url='https://api.lyrics.ovh/v1/'+encodeURIComponent(lead)+'/'+encodeURIComponent(base.replace(/[’‘]/g,"'"))
    const reply=await fetch(url,{signal:AbortSignal.any([signal,AbortSignal.timeout(5500)])}).catch(()=>null)
    if(reply?.ok){
      const body=await reply.json().catch(()=>null)
      if(typeof body?.lyrics==='string' && body.lyrics.trim())return {plain:body.lyrics.trim()}
    }
  }
  if(!signal.aborted && artist){
    const alt=await getAudsetLyrics(artist,title,base,targetDuration).catch(()=>null)
    if(alt?.plain || alt?.synced)return alt
  }
  return null
}

export function LyricReader({audio,artist,title,duration,lookup}:{audio:AudioRef;artist:string;title:string;duration?:number;lookup:typeof getLyrics}) {
  const [song,setSong] = useState<ReaderText|null>()
  const [retry,setRetry] = useState(0)
  const [position,setPosition] = useState(0)
  const view = useRef<HTMLDivElement>(null)
  const lastLine = useRef(-1)
  const manualUntil = useRef(0)
  const seekPending = useRef(false)
  const [length,setLength] = useState(0)
  const actual = duration && length && Math.abs(length-duration)>4 ? Math.round(length*10)/10 : 0
  const lookupDuration = duration || length || undefined
  useEffect(()=>{setSong(undefined)},[artist,title,retry,actual])
  useEffect(()=>{
    const key=JSON.stringify([artist,title,lookupDuration,actual])
    const cached=lyricCache.get(key)
    if(cached){setSong(cached);return}
    const ctrl = new AbortController()
    findText(artist,title,lookupDuration,lookup,ctrl.signal,actual).then(value=>{
      if(ctrl.signal.aborted)return
      if(value?.synced && parseEnhanced(value.synced).length){
        if(lyricCache.size>=100)lyricCache.delete(lyricCache.keys().next().value!)
        lyricCache.set(key,value)
      }
      setSong(value)
    }).catch(()=>{if(!ctrl.signal.aborted)setSong(null)})
    return ()=>ctrl.abort()
  },[artist,title,duration,lookupDuration,lookup,retry,actual])
  const timed = useMemo(()=>{
    const original = song?.original
    if (!original) return parseEnhanced(song?.synced || '')
    const scale = length / original.duration
    // Не растягиваем метки на другую редакцию или трек с противоположным темпом.
    if (original.slower ? scale <= 1 || scale > 1.6 : scale >= 1 || scale < 0.65) return []
    return parseEnhanced(original.lrc).map(line=>({...line,t:line.t*scale,
      words:line.words.map(word=>({...word,t:word.t*scale}))}))
  },[song,length])
  useEffect(()=>{
    const el = audio.current
    const update=()=>{
      const seconds = el?.duration || duration || 0
      setLength(Number.isFinite(seconds) && seconds > 0 ? seconds : 0)
    }
    update()
    el?.addEventListener('durationchange',update)
    el?.addEventListener('loadedmetadata',update)
    return ()=>{
      el?.removeEventListener('durationchange',update)
      el?.removeEventListener('loadedmetadata',update)
    }
  },[audio,duration])
  const lines = useMemo(()=>{
    // Точные таймкоды строк — основа. Обычный текст (без LRC) ведём как
    // примерную синхронизацию по строкам.
    if (timed.length) return timed.map(l => ({ text: l.text, t: l.t }))
    if (!length || !song?.plain) return timed
    const rows = song.plain.split(/\r?\n/).map(row=>row.trim()).filter(Boolean)
    const step = length / rows.length
    return rows.map((text,i)=>({ text, t: i * step }))
  },[timed,song,length])
  const approximate = !timed.length && lines.length > 0
  useEffect(()=>{
    if (!lines.length) return
    const el = audio.current
    const sync=()=>setPosition(el?.currentTime || 0)
    let timer: number | undefined
    const visibility = () => {
      window.clearInterval(timer)
      if (document.hidden) return
      sync()
      timer = window.setInterval(sync,approximate?250:100)
    }
    const seek = () => { seekPending.current=true; manualUntil.current=0; if (!document.hidden) sync() }
    el?.addEventListener('seeking',seek)
    document.addEventListener('visibilitychange',visibility)
    visibility()
    return ()=>{
      window.clearInterval(timer)
      el?.removeEventListener('seeking',seek)
      document.removeEventListener('visibilitychange',visibility)
    }
  },[audio,lines,approximate])
  let active=-1
  for(let i=0;i<lines.length && lines[i].t<=position;i++) active=i
  useEffect(()=>{
    const box=view.current
    const target=box?.children[active] as HTMLElement | undefined
    const adjacent = lastLine.current >= 0 && active === lastLine.current + 1
    lastLine.current = active
    const jump = seekPending.current
    seekPending.current = false
    if (!box || performance.now() < manualUntil.current) return
    const top = target ? target.offsetTop - Math.max(0,(box.clientHeight-target.clientHeight)/2) : 0
    const smooth = adjacent && !jump && Math.abs(top-box.scrollTop)<box.clientHeight && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    box.scrollTo?.({top,behavior:smooth?'smooth':'instant'})
  },[active,lines])
  return <section className="reader">
    <div className="reader-tabs"><strong>Текст</strong>{song?.untimed && <small>Версия записи не определена</small>}{approximate && <small>Примерная синхронизация</small>}{!approximate && !song?.untimed && song?.original && timed.length > 0 && <small>По таймкодам оригинала</small>}</div>
    <div className="verse-box" ref={view} onWheel={()=>{manualUntil.current=performance.now()+4000}} onTouchMove={()=>{manualUntil.current=performance.now()+4000}} onPointerDown={()=>{manualUntil.current=performance.now()+4000}}>
      {lines.length ? lines.map((l,i)=>(
        <button className="verse" key={i} aria-current={i===active} onClick={()=>{if(audio.current)audio.current.currentTime=Math.max(0,l.t)}}>
          {l.text}
        </button>
      )) : song?.plain || (song===undefined?'Ищу текст…':<div>Текст не найден<br/><button className="big-btn" onClick={()=>setRetry(x=>x+1)}>Искать снова</button></div>)}
    </div>
  </section>
}

type ReleaseTrack = {id:number;title:string;duration:number;rank:number;artist:{id?:number;name:string};album:AlbumArt & {title:string}}
function ArtistPage({name,title,close,backLabel='К плееру',play,playTrack,visit,menu}:{name:string;title:string;close:()=>void;backLabel?:string;play:(list:HubMedia[],i:number)=>void;playTrack:(track:HubMedia)=>void;visit:(name:string)=>void;menu:ArtistMenu}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const panel = dialog.current!
    panel.querySelector('button')?.focus()
    const player=document.querySelector<HTMLElement>('.shell > .player')
    const resize=()=>panel.style.bottom=(player?.getBoundingClientRect().height || 96)+'px'
    const observer=new ResizeObserver(resize)
    if(player)observer.observe(player)
    resize()
    return ()=>observer.disconnect()
  }, [])
  const [photo,setPhoto]=useState('')
  const [releaseArt,setReleaseArt]=useState<string[]>([])
  const [rejected,rejectImage]=useState<Set<string>>(()=>new Set())
  const [profile,setProfile]=useState<number>()
  const [rows,setRows]=useState<HubMedia[]>([])
  const portrait=[photo,...rows.map(t=>t.cover),...releaseArt].find((src):src is string=>!!src && !rejected.has(src) && !/\/(?:artist|cover)\/\/|default[-_]cover|placeholder|\/images\/(?:artist|cover)\/0{32}\//i.test(src))
  const [offset,setOffset]=useState(0)
  const [more,setMore]=useState(false)
  const [pending,setPending]=useState(true)
  const [album,setAlbum]=useState('')
  const [chart,setChart]=useState(false)
  const [failed,setFailed]=useState(false)
  const [retry,setRetry]=useState(0)
  useEffect(()=>{
    const ctrl=new AbortController()
    const request=async (artist?:number,section?:'albums'|'tracks')=>{
      ctrl.signal.throwIfAborted()
      if ('__TAURI_INTERNALS__' in window) return (await nativeCatalog({name,artist:artist ?? null,offset,section})).data
      const path=section==='tracks' ? `album/${artist}/tracks?limit=50&index=${offset}` :
        artist ? `artist/${artist}/${section || 'top'}?limit=50&index=${offset}` : 'search/artist?q='+encodeURIComponent(name)
      const r=await fetch('https://api.deezer.com/'+path,{signal:AbortSignal.any([ctrl.signal,AbortSignal.timeout(5500)])})
      if(!r.ok)throw Error()
      return (await r.json()).data
    }
    async function load(){
      setPending(true);setFailed(false)
      try {
        const people:{id:number;name:string;picture_xl?:string;picture_big?:string}[]=profile ? [{id:profile,name}] : await request()
        const matches=people.filter(p=>canonical(p.name)===canonical(name))
        if(!matches.length || matches.length>5) throw Error()
        const candidates = await Promise.all(matches.map(async person => {
          const top:ReleaseTrack[] = await request(person.id)
          return {person,top}
        }))
        const verified = candidates.filter(c => c.top.some(h=>canonical(h.title)===canonical(title)))
        const choice = matches.length===1 ? candidates[0] : verified.length===1 ? verified[0] : null
        if(!choice)throw Error()
        const {person,top}=choice
        if(ctrl.signal.aborted)return
        setProfile(person.id)
        let items=top
        if(!top.length && !offset){
          const releases:Release[]=await request(person.id,'albums')
          // Limit parallel requests; the full discography remains available below.
          const batches=await Promise.all(releases.slice(0,4).map(async album=>{
            const tracks:ReleaseTrack[]=await request(album.id,'tracks').catch(()=>[])
            return (tracks || []).filter(t=>t.artist?.id===person.id).map(t=>({...t,album}))
          }))
          items=batches.flat()
          if(!items.length)throw Error()
        }
        if(ctrl.signal.aborted)return
        if(matches.length===1 || verified.length===1) {
          const url=person.picture_xl || person.picture_big
          if(url && !url.includes('/artist//'))setPhoto(url)
        }
        const list=items.map(h=>({id:`dz:${h.id}`,title:h.title,artist:creditedNames(h),album:h.album.title,...albumArt(h.album),duration:h.duration,source:'deezer'}))
        setRows(prev=>[...new Map([...prev,...list].map(x=>[x.id,x])).values()]);setChart(!!top.length || !!offset);setMore(top.length===50)
      } catch {
        if(ctrl.signal.aborted)return
        if(offset){setFailed(true);return}
        const hits=await hubSearch(name).catch(()=>[])
        if(ctrl.signal.aborted)return
        const own=hits.filter(h=>artistNames(h.artist||'').some(a=>canonical(a)===canonical(name)))
        setRows(own);setFailed(!own.length)
      } finally {if(!ctrl.signal.aborted)setPending(false)}
    }
    void load();return ()=>ctrl.abort()
  },[name,offset,retry])
  const [limit,setLimit]=useState(20)
  const albums=[...new Set(rows.map(x=>x.album).filter((a):a is string=>!!a))]
  const annotated=useTrackCredits(rows,limit)
  const list=album?annotated.filter(x=>x.album===album):annotated
  const tracks=(start:number,end:number)=>list.slice(start,end).map((x,i)=><ArtistRow key={`${x.id}-${i}`} track={x} index={start+i} play={()=>album ? play(list,start+i) : playTrack(x)} visit={visit} menu={menu}/>)
  return <dialog open ref={dialog} className="artist-page" aria-label={name}
    onCancel={e=>{e.preventDefault();close()}}
    onKeyDown={e=>{
      e.stopPropagation()
      if(e.key==='Escape'){e.preventDefault();close()}
    }}>
    <button className="big-btn" onClick={close}><ChevronLeft size={16}/> {backLabel}</button>
    <header><div className="portrait">{portrait?<img key={portrait} src={portrait} alt={name} onLoad={e=>{if(e.currentTarget.naturalWidth<32)rejectImage(old=>new Set(old).add(portrait))}} onError={()=>rejectImage(old=>new Set(old).add(portrait))}/>:name.split(/\s+/).slice(0,2).map(x=>x[0]).join('').toUpperCase()}</div><h1>{name}</h1></header>
    {album?<><button className="big-btn" onClick={()=>setAlbum('')}>Все треки</button><h2>{album}</h2>{tracks(0,list.length)}</>:<>
    {!!rows.length && <><h2>{chart?'Популярные · Deezer':'Треки из каталога'}</h2>{tracks(0,5)}</>}
    {profile ? <Discography key={profile} id={profile} name={name} play={play} onArt={setReleaseArt} visit={visit} menu={menu}/> : !!albums.length && <><h2>Альбомы и синглы</h2><div className="album-strip">{albums.map(a=><button key={a} onClick={()=>setAlbum(a)}><span className="cover"><Cover src={artUrl(rows.find(x=>x.album===a)?.cover)}/></span>{a}</button>)}</div></>}
    {rows.length>5 && <><h2>Другие треки</h2>{tracks(5,limit)}</>}
    {!pending && (rows.length>limit || more) && <button className="big-btn" onClick={()=>{if(limit>=rows.length)setOffset(x=>x+50);setLimit(x=>x+20)}}>Показать ещё</button>}</>}
    {pending && <p>Загружаю музыку…</p>}{failed && <button className="big-btn" onClick={()=>setRetry(x=>x+1)}>Не удалось загрузить · Повторить</button>}
  </dialog>
}

const listeningStyles = `
dialog.artist-page { position:fixed; margin:0; border:0; box-sizing:border-box; width:100%; height:100%; max-width:none; max-height:none; background-color:#12121b; overscroll-behavior:contain; }
.shell:has(dialog.artist-page[open]) > :is(main,aside,nav){visibility:hidden}
.shell:has(dialog.artist-page[open]) > footer.player{position:fixed;inset:auto 0 0;width:100%;z-index:1000;background:#16151f}
.shell .big:has(dialog.artist-page[open]){background:transparent;pointer-events:none;z-index:999}
.shell .big dialog.artist-page[open]{height:auto;top:0;pointer-events:auto;overflow-y:auto;background-color:#12121b}
.shell:has(.big) > .pick-back{z-index:1001}
.shell:has(.big) > :is(.ctx-menu,.pick-menu){z-index:1002}
.shell:has(.big) > .confirm-back{z-index:1003}
.shell:has(.big) > .confirm{z-index:1004}
.artist-page .album-strip{align-items:flex-start}.artist-page .album-strip button{display:flex;flex-direction:column;justify-content:flex-start;min-width:0}
.artist-song button{font:inherit;color:inherit;padding:0;text-align:left}.artist-song button:hover{text-decoration:underline;color:var(--wave-tone)}
.big:has(>dialog.artist-page[open]) > :not(dialog) { display:none; }
.big .big-body{padding:16px 5vw 36px;gap:5vw;grid-template-columns:repeat(2,minmax(0,1fr));overflow:auto}
.big .big-left{gap:clamp(10px,1.7vh,22px)}.big .big-art{width:min(90%,43vh,460px);height:auto;aspect-ratio:1}
.shell .big .big-title{font-size:clamp(22px,2.5vw,48px);overflow-wrap:anywhere}
.big .big-artist{display:flex;flex-wrap:wrap;justify-content:center;gap:6px 0;color:white}.big-artist button:hover,.reader-file:hover{color:var(--wave-tone);text-decoration:underline}
.listen-time{display:flex;align-items:center;gap:14px;width:min(100%,520px);font-size:14px;font-variant-numeric:tabular-nums;color:white}.listen-time input{flex:1;min-width:0;accent-color:var(--wave-tone);cursor:pointer}
.reader{min-width:0;display:flex;flex-direction:column;gap:15px;height:70vh;background:#101019a8;border-radius:26px;padding:clamp(14px,2vw,36px);color:white}.reader-tabs{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.reader-tabs button,.reader-file{font-size:15px;font-weight:650;padding:9px 14px;border-radius:30px;cursor:pointer}.reader-tabs button[aria-pressed=true]{background:var(--wave-tone);color:#151321}.reader-file{position:relative;margin-left:auto}.reader-file input{position:absolute;inset:0;width:100%;opacity:0;cursor:pointer}.reader-file:focus-within{outline:2px solid white}
.verse-box{position:relative;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font-size:clamp(20px,1.7vw,34px);font-weight:650;line-height:1.55;user-select:text}.verse-box .verse{display:block;width:100%;font:inherit;text-align:left;color:#ccc9d6;padding:7px 0;white-space:pre-wrap}.verse-box .verse[aria-current=true]{color:white}.sung{background:var(--wave-tone);color:#12121d;border-radius:6px}
.reader .verse-box{scrollbar-gutter:stable;overscroll-behavior:contain}
.reader .verse-box .verse{
  width:96%;padding:10px 12px 10px 16px;border-left:4px solid transparent;border-radius:0 12px 12px 0;
  color:#bab7c8;font-weight:700;overflow-wrap:anywhere;transform-origin:left center;
  transition:transform 420ms cubic-bezier(.22,.8,.25,1),color 330ms,background-color 360ms,border-color 320ms,text-shadow 320ms;
}
.reader .verse-box .verse[aria-current=true]{border-color:var(--wave-tone);color:#fff;text-shadow:0 0 .65px currentColor;background-color:#ffffff12;transform:scale(1.035)}
.reader .sung{background:#fff;color:#15111e;box-shadow:0 0 0 2px white}
@media(prefers-reduced-motion:reduce){.reader .verse-box .verse,.reader .verse-box .verse[aria-current=true]{transition:none;transform:none}}
.artist-page{position:absolute;inset:0;z-index:5;padding:30px 8vw 60px;overflow:auto;background:radial-gradient(ellipse at top left,var(--wave-glow),transparent 60%),#12121b;color:white}.artist-page header{display:flex;gap:4vw;align-items:center;margin:28px 0}.portrait{display:grid;place-items:center;width:clamp(105px,17vw,290px);aspect-ratio:1;flex:none;background:var(--wave-tone);color:#17131c;border-radius:50%;font-size:5vw;font-weight:800;overflow:hidden}.portrait img{width:100%;height:100%;object-fit:cover}.artist-page h1{font-size:clamp(30px,5vw,90px);overflow-wrap:anywhere}.artist-page h2{margin:26px 0 14px}.artist-song{width:100%;display:grid;grid-template-columns:32px 48px 1fr 24px;gap:14px;align-items:center;text-align:left;padding:8px;border-radius:12px;font-size:17px;overflow-wrap:anywhere}.artist-song:hover{background:#ffffff14}.artist-song small{display:block;color:#cdcbd7}.album-strip{display:flex;gap:18px;overflow:auto;padding-bottom:16px}.album-strip button{flex:0 0 154px;text-align:left;overflow-wrap:anywhere}.artist-page .cover{display:block;width:100%;height:auto;aspect-ratio:1;border-radius:10px;overflow:hidden;margin-bottom:6px}
@media(max-width:820px){.big .big-body{display:flex;flex-direction:column;align-items:stretch;padding:16px;gap:18px}.big .big-art{width:min(32vh,60vw)}.reader{flex:none;height:56vh}.reader-tabs button,.reader-file{padding:8px;font-size:14px}}
`
import { isAiTagged } from '../ai-tags'
import { aiKeyOf, aiBaseKeyFromKey, hubAiMarks, hubAiMarkAdd, hubAiMarkRemove, setNoAi } from '../api'
import { rebuildQueueForAi } from '../ai-queue'
import {
  AudioLines, AudioWaveform, Check, ChevronDown, ChevronLeft, ChevronRight, CloudRain, Disc2, Disc3, Download,
  Film, Flame, Flower2, FolderInput, FolderOpen, Globe, Guitar, Heart, Image as ImageIcon, Leaf, Library,
  ListMusic, ListPlus, Maximize2, Mic2, Moon, Music, PartyPopper, Pause, Pencil, Piano, Play, Plus, Radio, Repeat, Repeat1,
  Search, Settings, Shuffle, SkipBack, SkipForward, Snowflake, Sparkles, Sunrise, Trash2, Volume2,
  Waves, X, Zap, GripVertical, MoreHorizontal, Pin, RefreshCw, RotateCcw, UserX,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { Album, ChartCountry, ChartResult, HubMedia, Playlist, Song } from './../api'
import {
  addCatalogToPlaylist, addToPlaylist, albumList, albumTracks, coverUrl, createPlaylist, getAllSongs, getLyrics, getAudsetLyrics, setPlaylistCover, setTrackCover, trackCovers, searchSongsDeep,
  hubDislike, hubDislikes, hubUndislike, hubDownload, hubFeedback, hubHealth, hubSchema, hubServices, hubImg, hubJobs, hubListen, hubLocalSimilar, hubMix, hubTaste, hubOpen, hubSearch, hubSearchYT, hubStation, hubStations, hubSuggest, normWords,
   deleteLocalFile, deleteCatalogPlaylist, deletePlaylist, renamePlaylist, removeCatalogFromPlaylist, removeFromPlaylist, removeSongFromPlaylist, hubHistory, hubHistoryAdd, hubSearchAdd, hubSearches, hubWaveDetail, hubWaveSeed, hubAudioUrl, hubGain, hubWarm, hubYtUrl, hubStreamUrl, hubStreamResolve, hubScStreamUrl, ping, playlistSongs, playlists, saveAudioFile, setStar, getStarred, streamUrl, ymLogin, ymStatus,
  refreshLibraryConnection,
  hubPlaybackTrace,
  unplayableKeyOf, hubMarkWaveUnplayable,
  hubChartCountries, hubCharts, hubSources, setPlaylistOrder, hubWavePlaylist,
  hubShelves, hubSnooze, hubSetArtistTuning, hubSkipReport, hubExternalSources, hubSaveExternalSources,
  type SkipReportRow, type ExternalSourcesState,
  type SourceProbe, type YmState,
} from './../api'
import Onboarding, { type OnboardingChoice } from './Onboarding'
import { canStartPreparedWave, initialSetup, waveItems } from './firstLaunch'
import { hubOnbStatus } from '../api'
import { findExistingTrack, plTrackKey } from '../playlistDedup'
import UpgradeBanner from './UpgradeBanner'
import HardwareSettings from './HardwareSettings'
import ProfileBackup from './ProfileBackup'
import SelectMenu from './SelectMenu'
import Updates from './Updates'

type Tab = 'wave' | 'search' | 'library' | 'playlists' | 'charts' | 'import'
type Why = {
  kind: string; similarity: number; plays: number | null
  lastPlayedDays: number | null; artistLastDays: number | null; artistDislikes: number
  // Сигналы, которые подняли трек поверх чистого косинуса: тренд, язык, граф.
  trend?: number; lang?: string; affinity?: number
  // Wave 2.0: слот, в который трек попал (ядро направления / текущий настрой / исследование).
  mode?: 'core' | 'session' | 'explore' | string
  text: string
}
import { SearchLists, thematicSongs } from './SearchLists'
type Item = {
  key: string; title: string; artist: string; cover?: string; coverLarge?: string; duration?: number; ytId?: string
  ymId?: string; songId?: string; preview?: string; source?: string; reason?: string
  album?: string
  // Совет умного перемешивания: рекомендация вклинилась в перемешанный плейлист.
  smartShuffle?: boolean
  exactRecording?: boolean
  // Ссылка трека SoundCloud: хаб достанет по ней прямой поток (/sc-stream).
  scUrl?: string
  // «Почему этот трек»: конкретика из rank.buildWhy (совпадение, прослушивания,
  // дизлайки). Может отсутствовать — тогда показываем ярлык reason.
  why?: Why
  // Трек помечен как сгенерированный ИИ (по тегам файла).
  ai?: boolean
  // Место в живом чарте: 0 или нет — не тренд. Показываем «в топе».
  trend?: number
  // Год выпуска: есть только у каталога. В станциях эр это главный признак.
  year?: number
}

export function insertNext(queue: Item[], idx: number, items: Item[]) {
  const current = queue[idx]
  if (!current) return { queue: items, idx: 0 }
  // Позицию определяет индекс: один ключ может встречаться в очереди несколько раз.
  const incoming = items.filter((x) => x.key !== current.key)
  const keys = new Set(incoming.map((x) => x.key))
  const keep = (x: Item) => !keys.has(x.key)
  const before = queue.slice(0, idx).filter(keep)
  const after = queue.slice(idx + 1).filter(keep)
  return { queue: [...before, current, ...incoming, ...after], idx: before.length }
}

type Dl = { id: string; title: string; artist: string; pct: number; status: string; error?: string; item?: HubMedia }
type MixTrack = { id?: string; duration?: number; artist: string; title: string; songId?: string; cover?: string; score: number; reason: string; why?: Why }
type MixState = { ready: boolean; evidence: number; results: MixTrack[] }
type PickItem = { key?: string; title: string; artist: string; album?: string; duration?: number; songId?: string; mediaId?: string; ymId?: string; ytId?: string; url?: string; cover?: string; preview?: string; scUrl?: string; source?: string }
export function videoOf(item: PickItem) {
  if (item.songId || !item.key) return undefined
  const key = item.key.replace(/^cat:/, '')
  return key.startsWith('yt:') ? key.slice(3) : undefined
}

/** ID для POST /download: ym:ID, yt:ID, sc:..., числовой id каталога или медиа-id. Пустая строка — уже в библиотеке. */
export function downloadIdOf(item: PickItem): string {
  if (item.songId) return ''
  const key = String(item.key || '')
  const ymDigits = String(item.ymId || key.match(/^(?:cat:)?ym:(\d+)/)?.[1] || '')
  if (ymDigits || key.startsWith('ym:')) return 'ym:' + ymDigits
  if (key.startsWith('sc:')) return key
  if (key.startsWith('yt:')) return key
  if (item.ytId) return 'yt:' + item.ytId
  const bare = key.replace(/^cat:/, '')
  if (bare.startsWith('sc:') || bare.startsWith('yt:') || bare.startsWith('dz:') || bare.startsWith('itunes:')) return bare
  // Префикс cat: обязателен: хаб по нему находит строку каталога (deezer_id
  // или источник для поиска). Без него «cat:2132» превращался в числовой
  // Deezer-ID 2132 и качал не тот трек / падал с «not found».
  if (key.startsWith('cat:')) return key
  if (key.startsWith('dz:')) return key
  return item.mediaId || key
}

function normArtistName(s?: string): string {
  return normWords(String(s || '').replace(/\s*-\s*topic\b.*$/i, ''))
}

type DownloadIndex = {
  byId: Map<string, Song>
  byYm: Map<string, Song>
  byYt: Map<string, Song>
  byNormTitle: Map<string, Song[]>
  byExactTitle: Map<string, Song[]>
}

// Индекс пересобирается один раз на массив библиотеки. Раньше на каждую
// строку списка делалось до пяти полных lib.find, то есть O(N²) на рендер.
const downloadIndexes = new WeakMap<Song[], DownloadIndex>()

function splitArtistCredits(v?: string) {
  return String(v || '').split(/\s*(?:,|&|\/|\bfeat\.?\b|\bft\.?\b)\s*/i).map(normArtistName).filter(Boolean)
}

function downloadIndexOf(all: Song[]): DownloadIndex {
  const cached = downloadIndexes.get(all)
  if (cached) return cached
  const index: DownloadIndex = {
    byId: new Map(), byYm: new Map(), byYt: new Map(), byNormTitle: new Map(), byExactTitle: new Map(),
  }
  const addTitle = (map: Map<string, Song[]>, key: string, s: Song) => {
    if (!key) return
    const list = map.get(key)
    if (list) list.push(s)
    else map.set(key, [s])
  }
  for (const s of Array.isArray(all) ? all : []) {
    if (!s) continue
    if (s.id != null && !index.byId.has(String(s.id))) index.byId.set(String(s.id), s)
    const path = String(s.path || '')
    const ym = path.match(/ \[ym-(\d+)\]\./)
    if (ym && !index.byYm.has(ym[1])) index.byYm.set(ym[1], s)
    const yt = path.match(/ \[yt-([0-9a-f]+)\]\./i)
    if (yt && !index.byYt.has(yt[1].toLowerCase())) index.byYt.set(yt[1].toLowerCase(), s)
    addTitle(index.byNormTitle, normWords(s.title || ''), s)
    addTitle(index.byExactTitle, String(s.title || '').toLowerCase().trim(), s)
  }
  downloadIndexes.set(all, index)
  return index
}

/** Ищет уже скачанный в библиотеку файл: по суффиксу [ym-ID]/[yt-hex], а для каталога — по нормализованной паре artist+title. */
export function downloadedSong(all: Song[], title: string, mediaId: string, artist?: string) {
  const index = downloadIndexOf(all)
  const rawMid = String(mediaId || '')
  const ymDigits = rawMid.match(/(?:cat:)?ym:(\d+)/)?.[1]
  const wantT = normWords(title)
  const wantA = normArtistName(artist)
  const wantCredits = splitArtistCredits(artist)
  const byPair = () => {
    if (!wantT) return undefined
    for (const s of index.byNormTitle.get(wantT) || []) {
      if (!wantA) return s
      const credits = splitArtistCredits(s.artist)
      if (normArtistName(s.artist) === wantA || credits.includes(wantA) || (wantCredits.length > 0 && wantCredits.some(w => credits.includes(w)))) return s
    }
    return undefined
  }
  if (ymDigits) {
    const byYm = index.byYm.get(ymDigits)
    if (byYm) return byYm
  }
  if (rawMid.startsWith('yt:')) {
    // Суффикс downloadTrackInner сохраняет регистр ID на Windows.
    const hex = Array.from(rawMid.slice(3), c => c.charCodeAt(0).toString(16)).join('')
    const byYt = index.byYt.get(hex)
    if (byYt) return byYt
    return wantA ? byPair() : undefined
  }
  const byP = byPair()
  if (byP) return byP
  // Если артист известен, чужой трек с тем же названием не засчитываем как скачанный.
  if (wantA) return undefined
  const want = String(title || '').toLowerCase().trim()
  if (!want) return undefined
  return (index.byExactTitle.get(want) || [])[0]
}

/** Проверка «Скачано» для любого трека UI: локальный songId → mediaId (ym:/cat:/yt: и т.п.) → пара артист+название. */
export function downloadedForItem(all: Song[], item: PickItem): Song | undefined {
  if (!item || !item.title) return undefined
  const index = downloadIndexOf(all)
  if (item.songId) {
    const byId = index.byId.get(String(item.songId))
    if (byId) return byId
  }
  if (item.mediaId) {
    const byMid = index.byId.get(String(item.mediaId))
    if (byMid) return byMid
  }
  const mid = item.mediaId || item.ymId && 'ym:' + item.ymId || downloadIdOf(item) || String(item.key || '')
  return downloadedSong(all, item.title, String(mid || ''), item.artist || undefined)
}
type CtxState = {
  trigger?: HTMLElement
  x: number; y: number; item: PickItem
  // Меню от кнопки «⋯» привязано к её прямоугольнику, а не к точке клика:
  // при активации с клавиатуры (Enter/Space) clientX/clientY приходят нулями,
  // и меню улетало в левый нижний угол. anchor='button' => x это правый край
  // кнопки, up — кромка, от которой разворачиваемся вверх.
  anchor?: 'cursor' | 'button'
  up?: number
  // У трека, альбома и плейлиста разные действия: один общий набор врал бы.
  // playlistPage — меню из шапки открытого плейлиста, там набор шире.
  kind: 'track' | 'album' | 'playlist' | 'playlistPage'
  albumId?: string
  pl?: Playlist
  fromPlaylist?: boolean; index?: number
}

const EQ_BANDS = [60, 170, 310, 600, 1000, 3000, 6000, 12000, 14000, 16000]
const EQ_PRESETS: Record<string, number[]> = {
  'Ровно': [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  'Басы': [8, 7, 5, 3, 1, 0, -1, -2, -3, -4],
  'Вокал': [-2, -1, 0, 2, 4, 5, 4, 2, 1, 0],
  'Электро': [6, 4, 2, 0, -1, 1, 3, 4, 4, 3],
  'Тихо': [-4, -3, -1, 0, 0, 1, 0, -1, -2, -3],
}

/** Акценты темы: 5 пресетов, выбор хранится в localStorage `mango.accent`. */
const ACCENTS: { id: string; name: string; color: string }[] = [
  { id: 'mango', name: 'Манго', color: '#ffb020' },
  { id: 'orange', name: 'Оранж', color: '#ff7a3d' },
  { id: 'mint', name: 'Мята', color: '#34d399' },
  { id: 'lavender', name: 'Лаванда', color: '#a78bfa' },
  { id: 'coral', name: 'Коралл', color: '#ff6b6b' },
]
const DEFAULT_ACCENT = '#ff7a3d'

/** Ключ дизлайка: artist|title в нижнем регистре — как на хабе. */
// Состояние сервисов и кнопка повтора модели рекомендаций: ./serviceProblem
import { canRetryEmbedder, describeServiceProblem } from './serviceProblem'

/** Источник трека: локальная библиотека, Яндекс, YouTube, Deezer, iTunes. */
function sourceOf(it: Item): { id: string; label: string } {
  const s = String(it.source || '').toLowerCase()
  const key = String(it.key || '')
  if (it.songId || key.startsWith('s:')) return { id: 'local', label: 'в библиотеке' }
  if (it.ymId || s.includes('yandex') || s === 'ym' || key.startsWith('ym:')) return { id: 'yandex', label: 'яндекс' }
  if (s === 'catalog' || key.startsWith('cat:')) return { id: 'catalog', label: 'каталог' }
  if (s.includes('youtube') || s === 'yt' || key.startsWith('yt:')) return { id: 'youtube', label: 'youtube' }
  if (s.includes('deezer') || s === 'dz' || key.startsWith('dz:')) return { id: 'deezer', label: 'deezer' }
  if (s.includes('itunes') || s.includes('apple') || key.startsWith('it:')) return { id: 'itunes', label: 'itunes' }
  if (s === 'listenbrainz' || key.startsWith('listenbrainz:')) return { id: 'listenbrainz', label: 'listenbrainz' }
  if (s === 'lastfm' || key.startsWith('lastfm:')) return { id: 'lastfm', label: 'last.fm' }
  if (s.includes('soundcloud')) return { id: 'other', label: 'soundcloud' }
  return { id: 'other', label: '' }
}

/** Маленький бейдж источника: в строке трека или поверх карточки. */
function SourceBadge({ item, card, downloaded }: { item: Item; card?: boolean; downloaded?: boolean }) {
  const s = sourceOf(item)
  if (!s.label && !downloaded) return null
  return <>
    {!!s.label && <span className={'src-badge src-' + s.id + (card ? ' card-badge' : '')} title={'Источник: ' + s.label}>{s.label}</span>}
    {downloaded && <span className={'src-badge src-downloaded' + (card ? ' card-dl-badge' : '')} title="Файл уже в библиотеке — повторное скачивание не нужно">Скачано</span>}
  </>
}

export const fmt = (s?: number) => { const v = Number(s); return Number.isFinite(v) && v > 0 ? Math.floor(v / 60) + ':' + String(Math.floor(v % 60)).padStart(2, '0') : '0:00' }

import { Cover } from './Cover'
/**
 * Обложка любого происхождения. В разных местах `cover` — то id Navidrome
 * (`mf-…`), то готовый http-URL (каталог, чарты). Один помощник вместо двух веток
 * в каждой карточке: http идёт через прокси хаба, id — в getCoverArt.
 */
function artUrl(cover?: string): string {
  const s = String(cover || '')
  if (!s) return ''
  if (/^(?:https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/|blob:|data:image\/)/i.test(s)) return s
  return /^https?:\/\//i.test(s) ? hubImg(s) : coverUrl(s)
}

/**
 * Обложка лайкнутого трека. У библиотечных песен это coverArt Navidrome,
 * у онлайн-лайков (Яндекс, YouTube, каталог) — cover: URL или прокси хаба.
 */
export function likedCover(s?: Pick<Song, 'coverArt' | 'cover'>): string | undefined {
  if (!s) return undefined
  if (s.coverArt) return coverUrl(s.coverArt)
  return s.cover ? artUrl(s.cover) : undefined
}

export function onlineId(s: { artist?: string; title?: string }) {
  return 'online:' + JSON.stringify([s.artist, s.title].map(x => (x || '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ')))
}

/**
 * Онлайн-трек для «Мне нравится»: сохраняем обложку и всё, чем его можно
 * воспроизвести. Раньше здесь оставались только artist/title/duration, поэтому
 * лайкнутый трек из поиска или волны навсегда оставался с заглушкой.
 */
export function onlineLikedSong(item: PickItem): Song {
  const ytId = videoOf(item)
  const cover = item.cover ? artUrl(item.cover) : undefined
  return {
    id: onlineId(item),
    artist: item.artist || '',
    title: item.title,
    ...(item.duration ? { duration: item.duration } : {}),
    ...(cover ? { cover } : {}),
    ...(ytId ? { ytId } : {}),
    ...(item.ymId ? { ymId: item.ymId } : {}),
    ...(item.source ? { source: item.source } : {}),
    ...(item.scUrl ? { scUrl: item.scUrl } : {}),
    ...(item.key ? { sourceKey: String(item.key) } : {}),
  }
}

/**
 * Полезная нагрузка события лайка для /listen. Раньше для онлайн- и
 * каталожных треков терялись ymId и catalogId: профиль находил вектор только
 * по artist|title, а при другом написании лайк молча выпадал из обучения.
 */
export function tasteLikePayload(s: Song): { key: string; songId?: string; ymId?: string } {
  const k = ((s.artist || '') + '|' + (s.title || '')).trim().toLowerCase()
  const rawKey = String(s.sourceKey || '')
  const key = s.ytId ? 'yt:' + s.ytId : (rawKey || (s.id.startsWith('online:') ? k : s.id))
  const ymId = s.ymId || rawKey.match(/^(?:cat:)?ym:(\d+)/)?.[1] || s.id.match(/^(?:cat:)?ym:(\d+)/)?.[1]
  return {
    key,
    ...(s.id.startsWith('online:') ? {} : { songId: s.id }),
    ...(ymId ? { ymId } : {}),
  }
}

/** Время обновления чарта: «сегодня 14:20» / «27.11 14:20». Пусто — строки нет. */
/** Приветствие по времени суток — крупная строка в начале главной. */
function greetFor(hour = new Date().getHours()): string {
  if (hour < 5) return 'Доброй ночи'
  if (hour < 12) return 'Доброе утро'
  if (hour < 18) return 'Добрый день'
  return 'Добрый вечер'
}

function fmtUpdated(iso?: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return ''
  const hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
  const today = new Date()
  const same = d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate()
  return same ? 'сегодня ' + hm : String(d.getDate()).padStart(2, '0') + '.' + String(d.getMonth() + 1).padStart(2, '0') + ' ' + hm
}
/** «01 - Artist - Title.mp3» -> «01artisttitle»: сравнение имени файла с названием трека. */
const normName = (s: string) => String(s || '').toLowerCase().replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[^a-zа-яё0-9]+/gi, '')

type HistRow = import('../api').HistoryItem
function historyKey(h: HistRow) {
  return h.ytId ? 'yt:' + h.ytId : 'h:' + h.artist + '|' + h.title
}

/** Локальное зеркало истории: хаб может быть недоступен, а «Недавние» должны жить. */
function localHist(): HistRow[] {
  try {
    const v = JSON.parse(localStorage.getItem('mango.hist') || '[]')
    return Array.isArray(v) ? v.slice(0, 20) : []
  } catch { return [] }
}

function hubToItem(h: MediaWithArt): Item {
  const ymMatch = String(h.id || '').match(/^(?:cat:)?ym:(\d+)/)
  const ymId = ymMatch ? ymMatch[1] : undefined
  // SoundCloud-результат узнаём по id sc:… и храним его url: без него трек
  // из поиска нельзя ни играть, ни скачать.
  const scUrl = String(h.id || '').startsWith('sc:') ? String(h.url || '') : undefined
  return { key: String(h.id || h.songId || aiKeyOf(h.artist || '', h.title || '')), title: h.title || '', artist: h.artist || '', album: h.album, cover: artUrl(h.cover), coverLarge: artUrl(h.coverLarge), duration: h.duration, ymId, songId: h.songId, preview: h.preview, source: h.source, reason: h.reason, scUrl, trend: h.trend, year: h.year, why: h.why, ai: isAiTagged({ genres: (h as any).genres ?? (h as any).genre, comment: (h as any).comment, moods: (h as any).moods }) || undefined }
}

function searchKey(artist: string, title: string) {
  return (normWords(artist) || artist.trim()) + '|' + (normWords(title) || title.trim())
}

function SearchArtists({ q, rows, visit, compact = false }: { q: string; rows: HubMedia[]; visit: (name: string) => void; compact?: boolean }) {
  const artists = useMemo(() => matchingArtists(q, rows, artistNames), [q, rows])
  if (!artists.length) return null
  return <div className="search-artists">
    {artists.slice(0, compact ? 1 : 3).map(({ name, photo }) => (
      <button key={name} className="sugg-row" aria-label={'Исполнитель: ' + name} onClick={() => visit(name)}>
        <span className="cover">{photo ? <Cover src={artUrl(photo)} /> : name.slice(0, 1).toUpperCase()}</span>
        <span className="track-main"><span className="sugg-title">{name}</span><span className="sugg-sub">Исполнитель</span></span>
      </button>
    ))}
  </div>
}

import { YouTubeImport } from './YouTubeImport'
import { PlaylistDownload } from './PlaylistDownload'
import { localYandexIndex } from './yandexTransfer'
export function songToItem(s: Song): Item {
  // Каталожный трек: нет songId, зато есть прямой cover/preview.
  if (String(s.id || '').startsWith('cat:')) {
    const raw = String(s.id).slice(4)
    // Локальный трек в каталожном плейлисте: ключ остаётся cat:local:… (удаление
    // и порядок идут через хаб), а плеер получает songId из библиотеки.
    if (raw.startsWith('local:')) return { key: String(s.id), title: s.title || '', artist: s.artist || '', album: s.album, cover: s.cover || '', duration: s.duration, preview: s.preview, songId: raw.slice(6) }
    // Онлайн-ссылка из поиска, сохранённая в плейлист без скачивания:
    // key остаётся cat:… (по нему работают удаление и порядок), а плеер
    // получает исходный источник — scUrl, ytId или поиск полной версии.
    if (raw.startsWith('sc:')) return { key: String(s.id), title: s.title || '', artist: s.artist || '', album: s.album, cover: s.cover || '', duration: s.duration, preview: s.preview, source: 'soundcloud', scUrl: s.scUrl || '' }
    if (raw.startsWith('yt:')) return { key: String(s.id), title: s.title || '', artist: s.artist || '', album: s.album, cover: s.cover || '', duration: s.duration, preview: s.preview, source: 'youtube', ytId: raw.slice(3) }
    if (raw.startsWith('dz:') || raw.startsWith('it:') || raw.startsWith('itunes:')) return { key: String(s.id), title: s.title || '', artist: s.artist || '', album: s.album, cover: s.cover || '', duration: s.duration, preview: s.preview, source: raw.startsWith('dz:') ? 'deezer' : 'itunes' }
    const ymId = s.ymId || s.id.match(/^cat:ym:(\d+)$/)?.[1]
    const common = { key: String(s.id), title: s.title || '', artist: s.artist || '', album: s.album, cover: s.cover || '', duration: s.duration, preview: s.preview }
    if (s.scUrl) return { ...common, source: 'soundcloud', scUrl: s.scUrl }
    if (s.source && s.source !== 'catalog' && s.source !== 'yandex' && !ymId) return { ...common, source: s.source }
    return { ...common, source: 'catalog', ymId }
  }
  const ytId = ytIdFromPath(s.path)
  return { key: 's:' + s.id, title: s.title || '', artist: s.artist || '', album: s.album, cover: s.coverArt ? coverUrl(s.coverArt) : '', duration: s.duration, songId: s.id, ai: isAiTagged(s), ...(ytId ? { ytId } : {}) }
}

/**
 * «Все версии трека». Одна песня живёт в десятке вариантов — slowed, speed up,
 * nightcore, ремикс, live. Отдельная страница трека показывает их рядом,
 * вместо ручного поиска по десяти запросам.
 */
const VERSION_WORDS = /(slowed|slow|speed\s?up|sped\s?up|nightcore|remix|rmx|live|instrumental|karaoke|acapella|acappella|extended|radio\s?edit|bass\s?boost|8d|reverb|hardstyle|hardtekk?|phonk|mylancore|hoodtrap|cover|минус|замедлен|ускорен)/i

/**
 * Тип версии и стиль — разные вещи, и у трека их может быть два сразу:
 * «MONTAGEM ESTRELA POLAR HARDSTYLE (SLOWED)» — это и Slowed, и Hardstyle.
 * Поэтому не один kind, а набор тегов.
 */
type VersionKind =
  | 'original' | 'slowed' | 'superslowed' | 'ultraslowed' | 'speedup' | 'nightcore'
  | 'remix' | 'live' | 'cover' | 'instr'
  | 'hardstyle' | 'hardtekk' | 'phonk' | 'mylancore' | 'hoodtrap' | 'funk' | 'other'

const VERSION_LABELS: Record<VersionKind, string> = {
  original: 'Оригинал', slowed: 'Slowed', superslowed: 'Super Slowed', ultraslowed: 'Ultra Slowed',
  speedup: 'Speed up', nightcore: 'Nightcore', remix: 'Ремикс', live: 'Live', cover: 'Кавер', instr: 'Минус',
  hardstyle: 'Hardstyle', hardtekk: 'Hardtekk', phonk: 'Phonk', mylancore: 'Mylancore',
  hoodtrap: 'Hoodtrap', funk: 'Funk', other: 'Другое',
}
const VERSION_ORDER: VersionKind[] = [
  'original', 'slowed', 'superslowed', 'ultraslowed', 'speedup', 'nightcore', 'remix', 'live', 'cover', 'instr',
  'hardstyle', 'hardtekk', 'phonk', 'mylancore', 'hoodtrap', 'funk', 'other',
]

/** Все теги трека. Порядок важен: «Ultra Slowed» проверяем раньше обычного slowed. */
function versionTags(title: string): VersionKind[] {
  const t = String(title || '')
  const out: VersionKind[] = []
  const add = (k: VersionKind) => { if (!out.includes(k)) out.push(k) }
  if (/ultra\s*slow/i.test(t)) add('ultraslowed')
  else if (/super\s*slow/i.test(t)) add('superslowed')
  else if (/\bslow(ed)?\b|замедлен/i.test(t)) add('slowed')
  if (/speed\s?up|sped\s?up|ускорен/i.test(t)) add('speedup')
  if (/nightcore/i.test(t)) add('nightcore')
  if (/remix|rmx/i.test(t)) add('remix')
  if (/\blive\b|концерт/i.test(t)) add('live')
  if (/instrumental|karaoke|минус/i.test(t)) add('instr')
  if (/\bcover\b|кавер/i.test(t)) add('cover')
  if (/hardstyle/i.test(t)) add('hardstyle')
  if (/hardtekk?/i.test(t)) add('hardtekk')
  if (/phonk/i.test(t)) add('phonk')
  if (/mylancore/i.test(t)) add('mylancore')
  if (/hoodtrap/i.test(t)) add('hoodtrap')
  if (/\bfunk\b/i.test(t)) add('funk')
  if (!out.length) return ['original']
  return out
}

/** Главный тег: по нему строка сортируется и получает цвет. */
function versionKind(title: string): VersionKind {
  return versionTags(title)[0] || 'original'
}

/** Название без пометки версии: по нему ищем родственников и режем чужие песни. */
function baseTitle(title: string): string {
  let t = String(title || '')
  // группы в скобках, где есть слово-версия: «(Slowed)», «[Speed Up]»
  t = t.replace(/[([{][^)\]}]*[)\]}]/g, (m) => (VERSION_WORDS.test(m) ? ' ' : m))
  // хвост через тире: «zany - slowed»
  t = t.replace(/\s*[-–—]\s*([^-–—]*)$/, (m) => (VERSION_WORDS.test(m) ? ' ' : m))
  // хвост без разделителя: «SPHERE Super Slowed»
  t = t.replace(/\s+(super\s+|ultra\s+)?(slowed|speed\s?up|sped\s?up|nightcore|remix|instrumental)$/i, '')
  return t.replace(/\s+/g, ' ').trim()
}

/** Длительность словами: в шапке плейлиста «1 ч 12 мин» читается лучше секунд. */
function fmtLong(sec: number): string {
  const m = Math.round((Number(sec) || 0) / 60)
  if (m < 1) return ''
  if (m < 60) return m + ' мин'
  return Math.floor(m / 60) + ' ч ' + (m % 60) + ' мин'
}

const NAV: { id: Tab; label: string; icon: LucideIcon }[] = [
  { id: 'wave', label: 'Моя волна', icon: AudioWaveform },
  { id: 'search', label: 'Поиск', icon: Search },
  { id: 'charts', label: 'Популярное', icon: Globe },
  { id: 'library', label: 'Библиотека', icon: Library },
  { id: 'playlists', label: 'Плейлисты', icon: ListMusic },
  { id: 'import', label: 'Импорт', icon: FolderInput },
]

/** Единый сет иконок: lucide 24x24, stroke 1.75, round caps. */
const STROKE = 1.75

const ST_GRADS: [string, string][] = [
  ['#ff7a3d', '#5c2130'], ['#ff4d8d', '#3a1f4d'], ['#ffb020', '#5a3410'],
  ['#7c5cff', '#241d4d'], ['#22c1a0', '#123a37'], ['#ff6b6b', '#3d1a24'],
  ['#4dabff', '#14263d'], ['#c86bff', '#2a1a3d'], ['#ffd166', '#4a3410'],
  ['#5ce1a6', '#123326'],
]
const hashOf = (s: string) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 997; return h }

/** Монограмма: до 2 букв (кириллица/латиница), цифры и символы пропускаем; без букв — первая цифра. */
function monoOf(raw?: string) {
  const s = String(raw || '').trim()
  const letters = s.match(/[A-Za-zА-Яа-яЁё]/g)
  if (letters && letters.length) return letters.slice(0, 2).join('').toUpperCase()
  const digit = s.match(/\d/)
  return digit ? digit[0] : '?'
}
/** Фон плитки из ST_GRADS по hashOf(название); в CSS приглушается (opacity .55). */
function monoGrad(raw?: string): React.CSSProperties {
  const g = ST_GRADS[hashOf(String(raw || '')) % ST_GRADS.length]
  return { ['--mono-a' as any]: g[0], ['--mono-b' as any]: g[1] } as React.CSSProperties
}
const ST_ICONS: [RegExp, LucideIcon][] = [
  [/агресс|зл|хардкор|hardcore|metal|метал|панк|тяжёл/i, Flame],
  [/весен|цвет|радост|добр/i, Flower2],
  [/груст|печаль|мрачн|тоск/i, CloudRain],
  [/зим|снег|новый год/i, Snowflake],
  [/красив|эпичн|миров|величеств/i, Sparkles],
  [/крут|энерг|бол|мощ|гимн/i, Zap],
  [/лето|солн|пляж/i, Sunrise],
  [/ночь|ночн|для сна|сон/i, Moon],
  [/осен|фолк|кельт|лист/i, Leaf],
  [/спокой|медитац|волн|отдых|релакс/i, Waves],
  [/сентимент|романт|любов|сердц|свидан/i, Heart],
  [/рок|гитар|метал/i, Guitar],
  [/рэп|хип|микрофон/i, Mic2],
  [/электро|техно|хаус|транс|edm|диско|фонк|бейс|брейк|дабстеп/i, Disc3],
  [/реггетон|лат|афро|бачата|сальса/i, PartyPopper],
  [/джаз|соул|фанк|бибоп|блюз/i, Disc2],
  [/классик|опер|вокал|пиан|симфон/i, Piano],
  [/фильм|сериал|мульт|игр|кино|саундтрек/i, Film],
  [/инди|альтернатив|пост|шугейз/i, Radio],
  [/поп|эстрад|шансон|танц/i, Music],
]
function stationIcon(name: string): LucideIcon {
  for (const [re, icon] of ST_ICONS) if (re.test(name)) return icon
  return Music
}

/** 1 раз / 2 раза / 5 раз — иначе получается «2 раз». */
function times(n: number): string {
  const n10 = n % 10, n100 = n % 100
  if (n10 === 1 && n100 !== 11) return n + ' раз'
  if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return n + ' раза'
  return n + ' раз'
}

/** «A, B, C, D» -> «A, B +2», чтобы строка артистов не разъезжалась. */
function shortArtists(raw?: string) {
  const list = String(raw || '').split(',').map((x) => x.trim()).filter(Boolean)
  if (list.length <= 2) return list.join(', ')
  return list.slice(0, 2).join(', ') + ' +' + (list.length - 2)
}
/** «A, B» -> ['a','b']: «похоже по звуку» матчится по любому из артистов. */
const artistTags = (s?: string) => String(s || '').toLowerCase().split(/[,/&]/).map(normWords).filter(Boolean)

function StationCard({ name, color, variant, onClick }: { name: string; color?: string; variant?: 'a' | 'b' | 'c'; onClick: () => void }) {
  const [a] = ST_GRADS[hashOf(name) % ST_GRADS.length]
  const tint = color || a
  const StationGlyph = stationIcon(name)
  const seed = hashOf(name) >>> 0
  const motif = /hardcore|hard rock|metal|хардкор|тяж[её]л|спорт|бег|трен|энерг|рок|метал|драйв/i.test(name) ? 1
    : /сон|ноч|для сна/i.test(name) ? 0
    : /дорог|машин|поезд|рул|ностальг|мечтат/i.test(name) ? 2
    : /танц|диско|вечерин|поп|хаус|dance|house|pop/i.test(name) ? 3
    : /утр|счаст|радос|лето|бодр|вдохнов/i.test(name) ? 4
    : /работ|фокус|уч[её]б|электр|техно|electronic|techno|hip.hop|rap|рэп/i.test(name) ? 5 : 6
  const accent = ['#83caff','#ff916a','#9ce3b8','#f795ce','#ffd477','#b6a1ff','#83d8d1'][motif]
  return (
    <button
      className={'st-card v' + (variant || 'b')}
      data-long={name.length > 20 || undefined}
      
      onClick={onClick}
      style={{ '--tint': tint, '--ink': accent } as React.CSSProperties}
      title={name}
    >
      <svg className="station-print" aria-hidden="true" viewBox="0 0 180 84" preserveAspectRatio="none" fill="none" stroke="currentColor">
        {motif===0 && <path fill="currentColor" d="M139 1a20 20 0 1 0 21 26Q134 30 139 1"/>}
        {motif===4 && <circle cx="88" cy="44" r="34" fill="currentColor"/>}
        {Array.from({length:12},(_,i)=>{
          const y=29+i*5
          const h=12+(i*31+seed)%47
          if(motif===1)return <path key={i} strokeWidth="8" d={`M${i*16-12} 88l28 -${h+12}`}/>
          if(motif===2)return <path key={i} strokeWidth="2" d={`M${i*23-40} 84Q${i*12} 52 104 38T${130+i*2} 6`}/>
          if(motif===3)return <ellipse key={i} cx={55+i*6} cy="49" rx="42" ry="32" transform={`rotate(${i*9} ${55+i*6} 49)`} strokeWidth="2.5"/>
          if(motif===5)return <rect key={i} x={i*15+3} y={74-h} width="9" height={h} rx="4" fill="currentColor" opacity={.5+i*.04}/>
          return <path key={i} stroke={motif===4?'#281e37':'currentColor'} strokeWidth="3" d={`M-8 ${y} Q${30+seed%25} ${y-42+i*2} 92 ${y+4}T195 ${y-5}`}/>
        })}
      </svg>
      {StationGlyph !== Music && <StationGlyph className="station-symbol" size={18} aria-hidden="true"/>}
      <span className="st-name">{name}</span>
      <span className="st-play"><Play size={12} fill="currentColor" strokeWidth={0} /></span>
    </button>
  )
}

/**
 * Подсказки [data-tip] показывает отдельный fixed-слой.
 * Псевдоэлемент внутри карточки обрезался .rail (overflow:auto) и .rail-wrap
 * (overflow:hidden) — «почему этот трек» в рейлах не появлялся вообще.
 */
function useTipLayer() {
  const [tip, setTip] = useState<{ text: string; x: number; y: number; below: boolean; on: boolean } | null>(null)
  const timer = useRef<number | null>(null)
  const host = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const clear = () => { if (timer.current) { clearTimeout(timer.current); timer.current = null } }
    const hide = () => { clear(); host.current = null; setTip((t) => (t ? { ...t, on: false } : null)) }
    const show = (target: HTMLElement) => {
      const text = target.getAttribute('data-tip')
      if (!text) return
      const r = target.getBoundingClientRect()
      if (!r.width && !r.height) return
      // у самого верха экрана подсказке некуда расти вверх — показываем снизу
      const below = r.top < 64
      setTip({ text, x: r.left + r.width / 2, y: below ? r.bottom + 8 : r.top - 8, below, on: true })
    }
    const over = (e: Event) => {
      const t = (e.target as HTMLElement | null)?.closest?.('[data-tip]') as HTMLElement | null
      // ушли на элемент без подсказки — старую гасим сразу, иначе она висит
      // после смены вкладки, когда pointerout у снятого хоста уже не придёт
      if (!t) { if (host.current) hide(); return }
      if (t === host.current) return
      clear()
      host.current = t
      timer.current = window.setTimeout(() => show(t), 340)
    }
    const out = (e: Event) => {
      const t = (e.target as HTMLElement | null)?.closest?.('[data-tip]') as HTMLElement | null
      if (t && t === host.current) hide()
    }
    document.addEventListener('pointerover', over, true)
    document.addEventListener('pointerout', out, true)
    document.addEventListener('pointerdown', hide, true)
    document.addEventListener('scroll', hide, true)
    return () => {
      document.removeEventListener('pointerover', over, true)
      document.removeEventListener('pointerout', out, true)
      document.removeEventListener('pointerdown', hide, true)
      document.removeEventListener('scroll', hide, true)
      clear()
    }
  }, [])
  return tip
}

function PlayGlyph({ playing, size = 20 }: { playing: boolean; size?: number }) {
  const Icon = playing ? Pause : Play
  return (
    <span key={playing ? 'pause' : 'play'} className="pop" style={{ display: 'grid', placeItems: 'center' }}>
      <Icon size={size} fill="currentColor" strokeWidth={STROKE} />
    </span>
  )
}

/**
 * Одно поведение для всех оверлеев: Esc закрывает, прокрутка фона закрывает,
 * фокус уходит внутрь и возвращается на открывшую кнопку.
 */
function useDismiss(open: boolean, onClose: () => void, ref: { current: HTMLElement | null }, focusFirst = false, trigger?: HTMLElement) {
  const cb = useRef(onClose)
  cb.current = onClose
  useEffect(() => {
    if (!open) return
    const opener = trigger ?? document.activeElement as HTMLElement | null
    const node = ref.current
    if (focusFirst && node) (node.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? node).focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cb.current(); return }
      if (e.key !== 'Tab' || e.defaultPrevented || node?.getAttribute('aria-modal') !== 'true') return
      const stops = Array.from(node.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], summary, [tabindex]'))
        .filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && el.getClientRects().length && getComputedStyle(el).visibility === 'visible')
      const active = document.activeElement
      const atBoundary = active === (e.shiftKey ? stops[0] : stops.at(-1))
      if (atBoundary || !stops.some(el => el === active)) {
        e.preventDefault()
        ;((e.shiftKey ? stops.at(-1) : stops[0]) ?? node).focus()
      }
    }
    const onScroll = (e: Event) => {
      const t = e.target
      if (node && t instanceof Node && node.contains(t)) return
      cb.current()
    }
    const onResize = () => cb.current()
    document.addEventListener('keydown', onKey)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onResize)
      if (opener && opener.isConnected && opener.focus) opener.focus({ preventScroll: true })
    }
  }, [open, ref, focusFirst, trigger])
}

/** Стрелки внутри меню: иначе Tab уводит фокус в страницу под ним. */
function menuNav(e: React.KeyboardEvent<HTMLElement>) {
  const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End']
  if (!keys.includes(e.key)) return
  e.preventDefault()
  const rows = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
  if (!rows.length) return
  const i = rows.indexOf(document.activeElement as HTMLButtonElement)
  let n = i
  if (e.key === 'ArrowDown') n = i < 0 ? 0 : (i + 1) % rows.length
  else if (e.key === 'ArrowUp') n = i <= 0 ? rows.length - 1 : i - 1
  else if (e.key === 'Home') n = 0
  else n = rows.length - 1
  rows[n].focus()
}

/** Рейл: заголовок-переключатель, стрелки, прокрутка колесом. */
/** Русское склонение: 1 станция, 2 станции, 8 станций. */
export function plural(n: number, one: string, few: string, many: string): string {
  const a = Math.abs(n) % 100
  const b = a % 10
  if (a > 10 && a < 20) return many
  if (b > 1 && b < 5) return few
  if (b === 1) return one
  return many
}

function Rail({ title, count, open, onToggle, children, compact, hint, unit }: { title: string; count: number; open: boolean; onToggle: () => void; children: any; compact?: boolean; hint?: string; unit?: 'stations' }) {
  const ref = useRef<HTMLDivElement>(null)
  // края рейла: стрелка гаснет, когда прокручивать некуда
  const [edge, setEdge] = useState({ left: true, right: true })
  const sync = () => {
    const el = ref.current
    if (!el) return
    const left = el.scrollLeft <= 0
    const right = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1
    setEdge((p) => (p.left === left && p.right === right ? p : { left, right }))
  }
  useEffect(() => {
    const el = ref.current
    if (!el) return
    sync()
    el.addEventListener('scroll', sync, { passive: true })
    const ro = new ResizeObserver(sync)
    ro.observe(el)
    return () => { el.removeEventListener('scroll', sync); ro.disconnect() }
  }, [open])
  // React onWheel пассивный: preventDefault в атрибуте не сработает, вешаем нативно
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth > el.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) { e.preventDefault(); el.scrollLeft += e.deltaY }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [open])
  useEffect(() => { sync() })
  const scroll = (dir: number) => {
    const el = ref.current
    if (!el) return
    el.scrollBy({ left: dir * Math.max(320, el.clientWidth * 0.8), behavior: 'smooth' })
  }
  return (
    <>
      <div className="rail-head">
        <button className={'rail-title rail-toggle' + (open ? ' open' : '')} onClick={onToggle} data-tip={open ? 'Свернуть' : 'Развернуть'}>
          {title}
          <ChevronRight className="rail-chev" size={14} strokeWidth={2} />
        </button>
        <div className="rail-tools">
          <button className="rail-arrow" data-tip="Назад" aria-label="Прокрутить рейл назад" disabled={edge.left} onClick={() => scroll(-1)}><ChevronLeft size={14} strokeWidth={2} /></button>
          <button className="rail-arrow" data-tip="Вперёд" aria-label="Прокрутить рейл вперёд" disabled={edge.right} onClick={() => scroll(1)}><ChevronRight size={14} strokeWidth={2} /></button>
          <span className="rail-more">{count} {unit === 'stations' ? plural(count, 'станция', 'станции', 'станций') : plural(count, 'трек', 'трека', 'треков')}</span>
        </div>
      </div>
      {hint ? <div className="rail-hint">{hint}</div> : null}
      <div className={'rail-wrap' + (open ? '' : ' closed')}>
        <div
          className={'rail' + (compact ? '' : ' st')}
          ref={ref}
        >
          {children}
        </div>
      </div>
    </>
  )
}

// TimeRanges excludes seek gaps and counts overlapping passages only once.
function heardSeconds(a: HTMLAudioElement) {
  const ranges = a.played
  if (!ranges?.length) return 0
  let heard = 0
  for (let i=0; i<ranges.length; i++) heard += ranges.end(i) - ranges.start(i)
  return heard
}

export function shouldRecordSkip(pos: number, duration: number | undefined, preview: boolean) {
  return !preview && pos > 0 && pos < (duration && Number.isFinite(duration) && duration > 0 ? duration / 2 : 30)
}

import { canRefresh, replaceTail } from './liveTail'

import './startup.css'

function StartupSplash({ settled }: { settled: boolean }) {
  const [visible, setVisible] = useState(true)
  useEffect(() => {
    const close = () => setVisible(false)
    const timer = window.setTimeout(close, 1400)
    window.addEventListener('keydown', close, { once: true })
    return () => { clearTimeout(timer); window.removeEventListener('keydown', close) }
  }, [])
  useEffect(() => {
    if (!settled) return
    const timer = window.setTimeout(() => setVisible(false), 380)
    return () => clearTimeout(timer)
  }, [settled])
  if (!visible) return null
  return <div className="mango-startup" role="status" aria-label="Запуск Mango Music" onPointerDown={() => setVisible(false)}>
    <div className="mango-intro" aria-hidden="true">
      <span className="mango-fruit">🥭</span>
      <strong>MANGO <span>music</span></strong>
      <div className="mango-pulse"><i/><i/><i/><i/><i/></div>
    </div>
  </div>
}

// Count retained positions, not keys: the same recording can occur twice.
function localQueue(items: Item[], index: number) {
  const queue = items.filter(item => !!item.songId)
  const idx = items.slice(0, index).filter(item => !!item.songId).length
  return { queue, idx }
}

function useOffline(activeStream: { current: boolean }) {
  const [offline, setOffline] = useState(() => !navigator.onLine)
  useEffect(() => {
    let timer = 0
    let request: AbortController | undefined
    let failures = 0
    // Origins must stay in sync with connect-src in src-tauri/tauri.conf.json.
    // Один Yandex Music в РФ недоступен, YouTube — не везде; проверяем несколько
    // независимых HTTPS-хостов, чтобы не показывать «нет сети» при рабочем Hub.
    const probes = [
      'https://music.yandex.ru/',
      'https://www.youtube.com/',
      'https://api.music.yandex.net/',
      'https://api.deezer.com/',
      'https://lrclib.net/',
    ]
    function stop() {
      clearTimeout(timer)
      request?.abort()
      request = undefined
    }
    function disconnected() {
      stop()
      failures = 2
      setOffline(true)
      timer = window.setTimeout(check, 5000)
    }
    async function check() {
      stop()
      const controller = new AbortController()
      request = controller
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5000)])
      try {
        // A local Hub response says nothing about the WAN. Any independent HTTPS origin suffices.
        await Promise.any(probes.map(url =>
          fetch(url, {method:'HEAD', mode:'no-cors', credentials:'omit', cache:'no-store', referrerPolicy:'no-referrer', signal})))
        if (controller.signal.aborted) return
        failures = 0
        setOffline(false)
      } catch (reason) {
        if (controller.signal.aborted) return
        // Only transport errors and timeouts are evidence about connectivity.
        if (!signal.aborted && !(reason instanceof AggregateError && reason.errors.every(e => e?.name === 'TypeError'))) {
          timer = window.setTimeout(check, 5000)
          return
        }
        // Недоступность двух сайтов не доказывает обрыв потока. Не удаляем
        // очередь по косвенному признаку; событие offline обрабатываем сразу.
        if (++failures >= 2 && !activeStream.current) setOffline(true)
      }
      controller.abort()
      timer = window.setTimeout(check, failures ? 5000 : 30000)
    }
    window.addEventListener('offline', disconnected)
    window.addEventListener('online', check)
    void check()
    return () => {
      stop()
      window.removeEventListener('offline', disconnected)
      window.removeEventListener('online', check)
    }
  }, [activeStream])
  return offline
}

export default function App2() {
  useEffect(() => {
    function suppressBrowserMenu(e: MouseEvent) {
      const target = e.target
      if (target instanceof HTMLElement && target.isContentEditable) return
      if (target instanceof HTMLTextAreaElement) return
      if (target instanceof HTMLInputElement && ['text', 'search', 'url', 'tel', 'email', 'password', 'number'].includes(target.type)) return
      e.preventDefault()
    }
    document.addEventListener('contextmenu', suppressBrowserMenu)
    return () => document.removeEventListener('contextmenu', suppressBrowserMenu)
  }, [])

  const [tab, setTab] = useState<Tab>('wave')
  const [playerMore, setPlayerMore] = useState(false)
  const activeStream = useRef(false)
  const offline = useOffline(activeStream)
  const offlineRef = useRef(offline)
  offlineRef.current = offline
  const requireNetwork = () => {
    if (!offlineRef.current) return true
    setNote('Нет сети · доступны только скачанные треки')
    return false
  }
  const [online, setOnline] = useState<boolean | null>(null)
  const onlineRef = useRef<boolean | null>(null)
  onlineRef.current = online
  const libraryLoadingRef = useRef(false)
  const [loginRequired, setLoginRequired] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [loginError, setLoginError] = useState('')
  const [hubOk, setHubOk] = useState<boolean | null>(null)
  // Профиль новее приложения: хаб отвечает, но данные не трогает. Это не «хаб
  // упал», и человеку нужен другой текст — «поставь новую версию».
  const [schemaError, setSchemaError] = useState('')
  const [serviceProblem, setServiceProblem] = useState('')
  const [embedderRetryable, setEmbedderRetryable] = useState(false)
  const [embedderRetrying, setEmbedderRetrying] = useState(false)
  const [note, setNote] = useState('')
  // Честная пометка деградации волны: какой ступенью пришлось расширить выдачу.
  // null — обычная волна, и тогда в полосе настроек ничего не добавляется.
  const [waveDegraded, setWaveDegraded] = useState<{ step: number; label: string } | null>(null)
  // Сбой хаба — отдельное состояние, не пустая волна: иначе «хаб лёг» выглядит
  // как «треков больше нет» и волна умирает до перезапуска.
  const [waveError, setWaveError] = useState('')

  const [query, setQuery] = useState('')
  // Скрывать треки, помеченные как сгенерированные ИИ (по тегам файла).
  // Ключи треков, помеченных вручную через хаб (/ai-marks).
  const [aiKeys, setAiKeys] = useState<Set<string>>(new Set())
  // Флаг выставляем сразу при инициализации: иначе первые запросы уходят без него.
  setNoAi((() => { try { return localStorage.getItem('hide-ai') === '1' } catch { return false } })())
  const [hideAi, setHideAi] = useState<boolean>(() => {
    try { return localStorage.getItem('hide-ai') === '1' } catch { return false }
  })
  const aiBaseKeys = useMemo(() => {
    const out = new Set<string>()
    for (const k of aiKeys) {
      const b = aiBaseKeyFromKey(k)
      if (b) out.add(b)
    }
    return out
  }, [aiKeys])
  const isAiItem = useCallback((it: { artist?: string; title?: string; ai?: boolean; genre?: string; genres?: unknown; comment?: string; moods?: unknown }) => {
    if (it.ai || isAiTagged({ genres: it.genres ?? it.genre, comment: it.comment, moods: it.moods })) return true
    if (!it.artist) return false
    const key = aiKeyOf(it.artist, it.title)
    if (aiKeys.has(key)) return true
    const base = aiBaseKeyFromKey(key)
    return base ? aiBaseKeys.has(base) : false
  }, [aiKeys, aiBaseKeys])
  const [sugg, setSugg] = useState<HubMedia[]>([])
  const [suggOpen, setSuggOpen] = useState(false)
  const [submitted, setSubmitted] = useState('')
  const searchBox = useRef<HTMLDivElement>(null)
  const [sHist, setSHist] = useState<string[]>([])
  const [searchFocus, setSearchFocus] = useState(false)
  const [results, setResults] = useState<HubMedia[]>([])
  // Поиск знает, идёт ли он, был ли он вообще и чем кончился. Без этого сбой
  // хаба и «ничего не нашлось» выглядели на экране одинаково.
  const [searchBusy, setSearchBusy] = useState(false)
  const [searchErr, setSearchErr] = useState('')
  const [searched, setSearched] = useState(false)

  const [lib, setLib] = useState<Song[]>([])
  // Библиотека на 4700 строк не должна каждый раз монтировать все DOM-узлы.
  // Показываем первые 100, остальные — по кнопке.
  const [libShown, setLibShown] = useState(100)
  useEffect(() => { setLibShown(100) }, [lib])
  // Отдельное состояние сбоя: «библиотека пустая» и «библиотека не отдалась»
  // не должны выглядеть одинаково (баг 2026-12-10: 0 треков без объяснения).
  const [libError, setLibError] = useState('')
  const [albums, setAlbums] = useState<Album[]>([])
  const [pls, setPls] = useState<Playlist[]>([])
  const [plOpen, setPlOpen] = useState<Playlist | null>(null)
  const [coverVer, setCoverVer] = useState(0)
  const [coverMap, setCoverMap] = useState<Record<string, string>>({})
  const coverPickRef = useRef<HTMLInputElement | null>(null)
  const coverTargetRef = useRef<{ artist: string; title: string } | null>(null)

  const coverKeyOf = (artist?: string, title?: string) => normWords(artist || '') + '|' + normWords(title || '')
  useEffect(() => { trackCovers().then(setCoverMap).catch(() => {}) }, [])
  const [plSongs, setPlSongs] = useState<Song[]>([])
  // Перетаскивание треков: ключи, а не индексы. plItems фильтруется (скрытие ИИ),
  // поэтому индексы в списке и в plSongs разъезжаются.
  const [dragKey, setDragKey] = useState<string | null>(null)
  const [dropKey, setDropKey] = useState<string | null>(null)
  // Закреплённые плейлисты в сайдбаре — личная настройка, на хабе её нет.
  const [pinned, setPinned] = useState<string[]>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem('mango.pinnedPl') || '[]')
      return Array.isArray(raw) ? raw.map(String) : []
    } catch { return [] }
  })
  function togglePin(id: string) {
    setPinned((cur) => {
      const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]
      try { localStorage.setItem('mango.pinnedPl', JSON.stringify(next)) } catch { /* приватный режим */ }
      return next
    })
  }
  const [pinnedCollections,setPinnedCollections]=useState<string[]>(()=>{
    try {const v=JSON.parse(localStorage.getItem('mango.pinnedCollections')||'[]');return Array.isArray(v)?v.map(String):[]}catch{return []}
  })
  function toggleCollectionPin(name:string){
    setPinnedCollections(cur=>{const next=cur.includes(name)?cur.filter(x=>x!==name):[...cur,name];try{localStorage.setItem('mango.pinnedCollections',JSON.stringify(next))}catch{};return next})
  }
  const [requestedCollection,setRequestedCollection]=useState('')
  // Поиск внутри открытого плейлиста.
  const [plQuery, setPlQuery] = useState('')
  // Страница трека: все версии одной песни рядом. Обложка в списках ведёт сюда.
  const [songOpen, setSongOpen] = useState<{ artist: string; title: string; cover?: string; songId?: string } | null>(null)
  const versionRequest = useRef(0)
  const [versions, setVersions] = useState<Item[]>([])
  const [verBusy, setVerBusy] = useState(false)
  const [verFilter, setVerFilter] = useState<VersionKind | 'all'>('all')
  // «Добавить в другой плейлист»: сначала выбираем целевой, потом копируем.
  const [copyTo, setCopyTo] = useState<Playlist | null>(null)
  const [plPick, setPlPick] = useState<PickItem | null>(null)
  const [plPickAt, setPlPickAt] = useState({ x: 0, y: 0 })
  const [plPickIn, setPlPickIn] = useState<Set<string>>(new Set())
  const plPickSeq = useRef(0)
  const [ctxMenu, setCtxMenu] = useState<CtxState | null>(null)
  const [setup, setSetup] = useState(initialSetup)
  const onbDone = setup === 'done'
  useEffect(() => {
    if (setup !== 'checking') return
    // Настройки по умолчанию сохраняются уже при первом рендере.
    try { localStorage.setItem('mango.onb.pending','1') } catch { /* storage unavailable */ }
    if (!hubOk || offline) return
    let active = true
    let retry: number | undefined
    async function check() {
      const status = await hubOnbStatus()
      if (!active) return
      if (typeof status?.done !== 'boolean') {
        retry = window.setTimeout(check, 5000)
        return
      }
      if (status.done) {
        try { localStorage.removeItem('mango.onb.pending') } catch { /* ignore */ }
      }
      setSetup(status.done ? 'done' : 'first')
    }
    void check()
    return () => { active = false; clearTimeout(retry) }
  }, [setup, hubOk, offline])
  // Популярное по странам: список стран и текущий чарт.
  const [chartCountries, setChartCountries] = useState<ChartCountry[]>([])
  const [chartCountry, setChartCountry] = useState<string>('us')
  const [chartSource, setChartSource] = useState('all')
  const availableCharts = chartCountries.find(c=>c.code===chartCountry)?.sources ?? ['apple']
  const [chart, setChart] = useState<ChartResult | null>(null)
  const [chartLoading, setChartLoading] = useState(false)
  const [libraryLikes, setLikedList] = useState<Song[]>([])
  const [onlineLikes, setOnlineLikes] = useState<Song[]>(() => {
    try {
      const rows = JSON.parse(localStorage.getItem('mango.onlineLikes.v1') || '[]')
      return Array.isArray(rows) ? rows.filter(s => typeof s?.title === 'string' && typeof s.artist === 'string' && s.id === onlineId(s)) : []
    } catch { return [] }
  })
  const pendingLikes = useRef(new Set<string>())
  const likedList = useMemo(() => {
    const seen = new Set(libraryLikes.map(onlineId))
    return [...onlineLikes.filter(s => !seen.has(s.id)), ...libraryLikes]
  }, [onlineLikes,libraryLikes])
  // Пользовательские обложки (coverMap) имеют приоритет и в мозаике «Мне нравится».
  const likedCoverSongs = useMemo(() => likedList.map(s => {
    const own = coverMap[coverKeyOf(s.artist || '', s.title || '')]
    return own ? { ...s, cover: own, coverArt: undefined } : s
  }), [likedList, coverMap])
  const stars = useMemo<Record<string,boolean>>(() => Object.fromEntries(likedList.map(s=>[s.id,true])),[likedList])
  const [mix, setMix] = useState<MixState | null>(null)
  const [taste, setTaste] = useState<Awaited<ReturnType<typeof hubTaste>>>(null)
  const [likedOpen, setLikedOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  // 2.3.0: полки волны, частые скипы, внешние источники рекомендаций.
  const [shelves, setShelves] = useState<{ releaseRadar: HubMedia[]; forgotten: (HubMedia & { daysAgo?: number })[] } | null>(null)
  const shelvesAsked = useRef(false)
  const [skips, setSkips] = useState<SkipReportRow[] | null>(null)
  const [skipsBusy, setSkipsBusy] = useState(false)
  const [skipsOpen, setSkipsOpen] = useState(false)
  const [extOpen, setExtOpen] = useState(false)
  const [extState, setExtState] = useState<ExternalSourcesState | null>(null)
  const [extUser, setExtUser] = useState('')
  const [extLbToken, setExtLbToken] = useState('')
  const [extLastfm, setExtLastfm] = useState('')
  const [extBusy, setExtBusy] = useState(false)
  const [smartBusy, setSmartBusy] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  // Своё подтверждение вместо window.confirm: системный диалог выбивается из темы
  // и блокирует поток, пока его не закроют.
  const [ask, setAsk] = useState<{ text: string; hint?: string; ok: string; run: () => void | Promise<void> } | null>(null)
  const askRef = useRef<HTMLDivElement>(null)
  useDismiss(!!ask, () => setAsk(null), askRef, true)
  // Своё поле ввода вместо window.prompt: системный диалог выбивается из темы
  // и блокирует поток. Одно на создание, переименование и обложку.
  const [askInput, setAskInput] = useState<{ title: string; hint?: string; value: string; placeholder?: string; ok: string; run: (v: string) => void | Promise<void> } | null>(null)
  const askInputRef = useRef<HTMLDivElement>(null)
  // focusFirst = false: фокус ставит autoFocus самого поля, иначе контейнер
  // забирает его у input и печатать некуда.
  useDismiss(!!askInput, () => setAskInput(null), askInputRef, false)
  // «Почему этот трек»: не третья строка в карточке (владелец против), а значок
  // и раскрывающиеся цифры по клику.
  const [whyPop, setWhyPop] = useState<{ x: number; y: number; key: string; why: Why } | null>(null)
  // Диагностика источников: за 5 секунд видно, кто виноват, когда трек не находится.
  const [srcOpen, setSrcOpen] = useState(false)
  const [srcData, setSrcData] = useState<{ at: number; order: string[]; probes: SourceProbe[] } | null>(null)
  const [srcBusy, setSrcBusy] = useState(false)
  const srcRef = useRef<HTMLDivElement>(null)
  useDismiss(srcOpen, () => setSrcOpen(false), srcRef, true)
  async function loadSources() {
    setSrcBusy(true)
    try { setSrcData(await hubSources()) } catch { setSrcData(null) }
    setSrcBusy(false)
  }
  useEffect(() => { if (srcOpen && !srcData) loadSources() }, [srcOpen])
  const whyRef = useRef<HTMLDivElement>(null)
  useDismiss(!!whyPop, () => setWhyPop(null), whyRef, false)
  useLayoutEffect(() => {
    const el = whyRef.current
    if (!el || !whyPop) return
    const pad = 12
    const w = el.offsetWidth || 260
    const h = el.offsetHeight || 160
    let x = whyPop.x
    let y = whyPop.y
    if (x + w + pad > window.innerWidth) x = window.innerWidth - w - pad
    if (y + h + pad > window.innerHeight) y = whyPop.y - h - 44
    el.style.left = Math.max(pad, x) + 'px'
    el.style.top = Math.max(pad, y) + 'px'
  }, [whyPop])
  const tip = useTipLayer()
  const ctxMenuRef = useRef<HTMLDivElement>(null)
  const pickRef = useRef<HTMLDivElement>(null)
  const setRef = useRef<HTMLDivElement>(null)
  const prevTrackRef = useRef<{ key: string; album?: string; artist?: string } | null>(null)
  useDismiss(!!ctxMenu, () => setCtxMenu(null), ctxMenuRef, true, ctxMenu?.trigger)
  useDismiss(!!plPick, () => setPlPick(null), pickRef, true)
  useDismiss(settingsOpen, () => setSettingsOpen(false), setRef, true)
  // Меню мерим по факту: константа «innerHeight - 200» не знала, что пунктов семь.
  // anchor='button' выравнивает меню по правому краю кнопки «⋯» и разворачивает
  // его вверх от кнопки, а не от точки клика.
  useLayoutEffect(() => {
    const el = ctxMenuRef.current
    if (!el || !ctxMenu) return
    const pad = 12
    const w = el.offsetWidth || 210
    const h = el.offsetHeight || 160
    const x = ctxMenu.anchor === 'button' ? ctxMenu.x - w : ctxMenu.x
    let y = ctxMenu.y
    if (y + h + pad > window.innerHeight) y = (ctxMenu.up ?? ctxMenu.y) - h
    if (y < pad) y = pad
    el.style.left = Math.max(pad, Math.min(x, window.innerWidth - w - pad)) + 'px'
    el.style.top = Math.max(pad, Math.min(y, window.innerHeight - h - pad)) + 'px'
  }, [ctxMenu])
  const [crossfade, setCrossfade] = useState<number>(() => { try { return Math.max(0, Math.min(8, Number(localStorage.getItem('mango.crossfade') || 0) || 0)) } catch { return 0 } })
  const [quality, setQuality] = useState<'high' | 'eco'>(() => (localStorage.getItem('mango.quality') === 'eco' ? 'eco' : 'high'))
  const [theme, setTheme] = useState<Theme>(() => { try { return parseTheme(localStorage.getItem('mango.theme')) } catch { return 'graphite' } })

  const [queue, setQueue] = useState<Item[]>([])
  const [idx, setIdx] = useState(0)
  const [inTray, setInTray] = useState(false)
  const [playRequested, setPlaying] = useState(false)
  const playing = playRequested && !inTray
  // Позиция не живёт в состоянии корня: обновляем время/полосы напрямую через
  // refs раз в секунду, а в state держим только два порога (старт и 10 с).
  // Иначе setPos перерисовывал всё дерево (включая библиотеку) каждую секунду.
  const posRef = useRef(0)
  const [hasProgress, setHasProgress] = useState(false)
  const [posPassed10, setPosPassed10] = useState(false)
  const waveTimeRef = useRef<HTMLSpanElement | null>(null)
  const waveSeekRef = useRef<HTMLDivElement | null>(null)
  const playerTimeRef = useRef<HTMLSpanElement | null>(null)
  const playerBarRef = useRef<HTMLDivElement | null>(null)
  const openingAudio = playing && !hasProgress
  const openingAudioLabel = 'Загружаю трек — нажмите, чтобы отменить'
  // Позиция меняется 4 раза в секунду, а pos живёт в корне: каждое setPos
  // перерисовывало всё дерево, включая список до 4700 строк. На экране видна
  // только секунда — по ней и обновляемся.
  const posSecRef = useRef(-1)
  const [durState, setDurState] = useState<{ key: string; value: number }>({ key: '', value: 0 })
  const currentKey = queue[idx]?.key || ''
  const dur = durState.key === currentKey ? durState.value : 0
  const setDur = (value: number) => { if (Number.isFinite(value) && value > 0) setDurState({ key: currentKey, value }) }
  const [volume, setVolume] = useState(0.85)
  const beforeMute = useRef(0.85)
  const [big, setBig] = useState(false)
  const [visualizer, setVisualizer] = useState(false)
  const [videoId, setVideoId] = useState('')
  const [videoThumb, setVideoThumb] = useState('')
  const [artistPage, setArtistPage] = useState('')
  const artistFromSearch = useRef(false)
  const [sim, setSim] = useState<{ artist: string; title: string; score: number }[]>([])

  // история прослушиваний: подтягиваем при старте
  // hideAi в зависимостях: тумблер меняет то, что отдаёт хаб, поэтому данные
  // перезапрашиваем, а не только фильтруем уже загруженное на клиенте.
  useEffect(() => {
    hubHistory(20).then((r) => setHist(r.length ? r : localHist())).catch(() => setHist(localHist()))
    hubSearches().then(rows => setSHist(prev => mergeSearches([...prev, ...rows]))).catch(() => {})
  }, [hideAi])
  // Персональные подборки нужны только на вкладке поиска.
  useEffect(() => {
    if (offline || tab !== 'search') return
    let active = true
    hubMix(40).then(result => { if (active) setMix(result) }).catch(() => {})
    return () => { active = false }
  }, [tab, hideAi, offline])

  // прогреваем звук следующих треков, чтобы play не ждал yt-dlp
  useEffect(() => {
    // Для волны файл уже готовит ограниченный Range ниже.
    if (offline || !queue.length || stationModeRef.current) return
    // Готовим ТРИ трека вперёд — именно ФАЙЛЫ: прогрев ссылки не помогал,
    // /yt-audio всё равно перезапускал yt-dlp на ~4.6 с.
    // Три, а не восемь: при канале ~3 МБ/с докачка делит полосу с играющим
    // треком. Три — это ~9 МБ, следующий трек нужен через минуты, и прогрев
    // успевает. Восемь в чате №23 забирали полосу и первый трек ждал 10 с.
    for (let i = idx + 1; i < Math.min(idx + 4, queue.length); i++) {
      const it = queue[i]
      if (it?.songId || !it?.title) continue
      hubWarm(it.artist || '', it.title, videoOf(it), quality).catch(() => {})
    }
    // Первый клик раньше всегда был холодным: грелись только СЛЕДУЮЩИЕ треки,
    // а тот, по которому человек кликнет, — нет. Замер 2026-12-12 на холодном
    // хабе: первый клик 4.1 с (резолв 3.8 с + отдача 1.0 с), второй 2.2 с.
    // Пока ничего не играет, полосу делить не с кем, поэтому греем и текущий:
    // к моменту клика файл уже на диске и играет за 0.02 с.
    if (!playing) {
      const cur = queue[idx]
      if (cur && !cur.songId && cur.title) hubWarm(cur.artist || '', cur.title, videoOf(cur), quality).catch(() => {})
    }
  }, [queue, idx, playing, offline, quality])

  // прогреваем обложки следующих треков, чтобы в плеере не было пустых квадратов
  useEffect(() => {
    if (offline || !queue.length) return
    for (let i = idx; i < Math.min(idx + 5, queue.length); i++) {
      const cover = queue[i]?.cover
      if (cover) { const im = new Image(); im.src = cover }
    }
  }, [queue, idx])
  const [closed, setClosed] = useState<Record<string, boolean>>({})
  const toggleRail = (id: string) => setClosed((m) => ({ ...m, [id]: !m[id] }))
  const [hist, setHist] = useState<HistRow[]>([])

  const [eqOpen, setEqOpen] = useState(false)
  const [eqOn, setEqOn] = useState(false)
  const [eq, setEq] = useState<number[]>(() => {
    try {
      const v = JSON.parse(localStorage.getItem('mango.eq') || '[]')
      return Array.isArray(v) && v.length === 10 && v.every((x) => Number.isFinite(Number(x))) ? v.map(Number) : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
    } catch { return [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }
  })
  const [pre, setPre] = useState<number>(() => { try { return Number(localStorage.getItem('mango.pre') || 1) || 1 } catch { return 1 } })
  // Артисты и языки, которые человек убрал. Отдельно от трековых дизлайков:
  // ключи живут в разных пространствах имён (artist, lang, track).
  const [artistBans, setArtistBans] = useState<string[]>([])
  const [langBans, setLangBans] = useState<string[]>([])
  const [accent, setAccent] = useState<string>(() => { try { return localStorage.getItem('mango.accent') || DEFAULT_ACCENT } catch { return DEFAULT_ACCENT } })
  const [shuffleOn, setShuffleOn] = useState(false)
  const [repeat, setRepeat] = useState<'off' | 'all' | 'one'>('off')
  const [recent, setRecent] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('mango.recent') || '[]') } catch { return [] } })
  const [dl, setDl] = useState<Dl[]>([])
  const [dlOpen, setDlOpen] = useState(false)

  const [stations, setStations] = useState<{ id: string; name: string; kind: string; image: string; color?: string }[]>([])
  const [waveLoading, setWaveLoading] = useState(false)
  const [ymAuthed, setYmAuthed] = useState(false)
  // Отдельно от ymAuthed: токен бывает на месте, а доступ мёртвым.
  const [ymState, setYmState] = useState<YmState>('unknown')
  const [ymCode, setYmCode] = useState('')
  const [ymUrl, setYmUrl] = useState('')
  const localYm = useMemo(() => localYandexIndex(lib), [lib])
  function playlistItem(s: Song) {
    const item = songToItem(s)
    if (item.ymId) {
      const lid = localYm.get(item.ymId)
      if (lid) item.songId = lid
    }
    // Локальный файл может лежать в Navidrome с чистым путём (без [ym-ID] в path):
    // подставляем songId по совпадению названия и артиста — тогда виден «Скачано» и играет диск.
    if (!item.songId) {
      const m = downloadedSong(lib, item.title, item.ymId ? 'ym:' + item.ymId : item.key, item.artist)
      if (m) item.songId = m.id
    }
    return item
  }

  const audio = useRef<HTMLAudioElement | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)
  /** Плейлист, в который попадут файлы, выбранные через «Загрузить с ПК». */
  const pendingPl = useRef<string | null>(null)

  // WebView2 восстанавливает scrollTop при старте — сбрасываем, иначе hero уезжает под шапку.
  useEffect(() => { const el = contentRef.current; if (el) el.scrollTop = 0 }, [tab, plOpen?.id, likedOpen])
  const ctxRef = useRef<AudioContext | null>(null)
  const waveMeter = useRef<AnalyserNode | null>(null)
  const filtersRef = useRef<BiquadFilterNode[]>([])
  const gainRef = useRef<GainNode | null>(null)
  // Поправка громкости текущего трека (1 = без поправки). Отдельно от `pre`:
  // pre — ручка пользователя, она не должна сбрасываться при смене трека.
  const normRef = useRef(1)
  // true, когда играет волна или станция: там превью запрещено (см. onError).
  const stationModeRef = useRef(false)
  const recentRef = useRef<string[]>([])
  recentRef.current = recent
  const srcKeyRef = useRef('')
  const ytLaunch = useRef<{ key: string; trace: string; sent: Set<string>; failed: boolean; ymMiss?: string } | null>(null)
  const manualRetry = useRef('')
  const historyStartRef = useRef('')
  function traceStage(stage: 'playing' | 'progress' | 'error' | 'slow-skip') {
    const launch = ytLaunch.current
    if (!launch || launch.key !== current?.key || previewRef.current) return
    launch.failed = stage === 'error' || stage === 'slow-skip'
    if (launch.sent.has(stage)) return
    launch.sent.add(stage)
    void hubPlaybackTrace(launch.trace, stage)
  }
  function recordingFile(item: Item) {
    const yt = videoOf(item)
    // exactRecording имеет смысл только для уже подтверждённого ролика.
    // Каталожный трек без ytId сначала проверяется через /stream-url, а если
    // точной записи там нет — идёт обычным путём через YouTube-резолвер.
    return hubAudioUrl(item.artist, item.title, quality, yt) + (item.exactRecording && yt ? '&exactRecording=1' : '')
  }
  function tracedFile(item: Item) {
    const file = recordingFile(item)
    const launch = ytLaunch.current
    return launch?.key === item.key ? file + '&trace=' + launch.trace + (launch.ymMiss ? '&ymMiss=' + encodeURIComponent(launch.ymMiss) : '') : file
  }
  const failCountRef = useRef(0)
  const unavailable = useRef(new Map<string, number>())
  const recovering = useRef(false)
  function coolingDown(item: Item) {
    return (unavailable.current.get(unplayableKeyOf(item.artist, item.title)) || 0) > Date.now()
  }
  function failedTrack(slowStart = false) {
    if (!waveQueue || !current || current.songId || waveSeed?.kind === 'playlist') return
    prepared.current.delete(current)
    // Таймаут запуска говорит о задержке, а не о недоступности записи.
    if (slowStart) { traceStage('slow-skip'); return }
    const now = Date.now()
    for (const [key, until] of unavailable.current) if (until <= now) unavailable.current.delete(key)
    unavailable.current.set(unplayableKeyOf(current.artist, current.title), now + 24 * 3600 * 1000)
    void hubMarkWaveUnplayable(current.artist, current.title)
  }
  const scopeStartItem = useRef<Item | undefined>(undefined)
  const startRef = useRef<{ key: string; at: number }>({ key: '', at: 0 })
  const retryRef = useRef<{ key: string; n: number }>({ key: '', n: 0 })
  /** Сейчас играет 30-секундное превью, а не полный трек. */
  const previewRef = useRef(false)
  /** Ключ трека, который играет файлом из кэша: стрим для него — запасной путь. */
  const streamFallbackRef = useRef<string>('')
  /** Ключ трека, у которого Яндекс вернул no-rights (снята запись, а не мёртвый токен). */
  const ymUnavailableKey = useRef('')
  const ymNotifiedExpiredRef = useRef(false)
  const [reloadTick, setReloadTick] = useState(0)
  const stallRef = useRef<number | undefined>(undefined)
  const buffering = useRef(false)
  const searchReqRef = useRef(0)
  const current = queue[idx]
  // Пауза не завершает поток: при возобновлении нужны и позиция, и очередь.
  useLayoutEffect(() => { activeStream.current = !!current && !current.songId }, [current])
  const idxRef = useRef(idx)
  idxRef.current = idx
  useLayoutEffect(() => { ytLaunch.current = null; manualRetry.current = ''; historyStartRef.current = '' }, [current?.key])

  // Пишем трек в историю только после фактического движения позиции. Выбор
  // карточки сам по себе не является прослушиванием: нерабочие записи волны
  // раньше попадали в «Недавно слушали» и искажали последующие рекомендации.
  function recordHistory(item: Item | undefined) {
    if (!item?.title || previewRef.current) return
    const entry = { artist: item.artist || '', title: item.title, cover: item.cover, songId: item.songId, ymId: item.ymId, source: item.source, scUrl: item.scUrl, ytId: videoOf(item), duration: item.duration, preview: item.preview }
    // Локальная копия — на случай, когда хаб недоступен.
    try {
      const k = (x: HistRow) => x.ytId ? historyKey(x) : historyKey(x).toLowerCase()
      const next = [entry, ...localHist().filter((x) => k(x) !== k(entry))].slice(0, 20)
      localStorage.setItem('mango.hist', JSON.stringify(next))
      setHist((h) => (h.length ? h : next))
    } catch { /* нет хранилища — не беда */ }
    hubHistoryAdd(entry)
      .then(() => hubHistory(20).then(setHist).catch(() => {}))
      .catch(() => {})
  }

  // «похоже по звуку» — локальные векторы из hub (/local/similar)
  useEffect(() => {
    const c = current
    if (!c?.songId || !c.title) { setSim([]); return }
    let alive = true
    hubLocalSimilar(c.artist || '', c.title, 10).then((list) => { if (alive) setSim(list) }).catch(() => {})
    return () => { alive = false }
  }, [current?.songId, current?.title, current?.artist])
  const queueRef = useRef(queue)
  queueRef.current = queue
  // Флаги догрузки волны: один запрос в полёте, признак «каталог кончился» и
  // отложенный next(), который ждёт порцию, потому что очередь уже доиграла.
  const topUpRef = useRef<symbol | null>(null)
  const waveDeadRef = useRef(false)
  const pendingNextRef = useRef(false)
  const pendingNextTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => clearTimeout(pendingNextTimer.current), [])
  // Соль волны: своя на каждый запуск. Догрузка идёт с той же солью, чтобы
  // порция продолжала ту же волну, а «Обновить» начинает новую.
  const waveSaltRef = useRef(0)
  const newSalt = () => Date.now() % 2147483647
  // Действия плеера в ref: медиа-клавиши и горячие клавиши регистрируются
  // один раз, поэтому им нужны свежие next/prev/seek, а не замыкание
  // первого рендера. Обновляется в конце тела компонента.
  const playerActionsRef = useRef({
    next: (_fromUser?: boolean) => {},
    prev: (_fromUser?: boolean) => {},
    playNext: (_it: PickItem) => {},
    setPlaying: (_v: boolean) => {},
    seekBy: (_sec: number) => {},
    seekTo: (_sec: number) => {},
  })

  useEffect(() => {
    if (!note) return
    // Окончательные ошибки держим до нажатия «Играть» или начала звука, а не 6 с.
    if (note.startsWith('Не удалось') || note.startsWith('Трек временно недоступен') || note.startsWith('Потоки недоступны') || note.startsWith('Пять треков подряд')) return
    const t = setTimeout(() => setNote(''), 6000)
    return () => clearTimeout(t)
  }, [note])
  useEffect(() => { try { localStorage.setItem('mango.eq', JSON.stringify(eq)) } catch { /* ignore */ } }, [eq])
  useEffect(() => { try { localStorage.setItem('mango.pre', String(pre)) } catch { /* ignore */ } }, [pre])
  useEffect(() => { try { localStorage.setItem('mango.recent', JSON.stringify(recent.slice(-80))) } catch { /* ignore */ } }, [recent])
  useEffect(() => { if (current?.key) setRecent((r) => [...r.filter((x) => x !== current.key), current.key]) }, [current?.key])
  // Медиа-клавиши: клавиатура, наушники, панель ОС, экран блокировки.
  // Раньше выставлялись только метаданные, а обработчиков не было — кнопки
  // play/next на клавиатуре и в наушниках не работали вообще. Обработчики
  // читают playerActionsRef, поэтому не пересоздаются на каждый рендер и не
  // держат устаревшую очередь.
  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    const ms = navigator.mediaSession
    if (current) {
      try {
        ms.metadata = new MediaMetadata({ title: current.title, artist: current.artist, artwork: current.cover ? [{ src: current.cover, sizes: '512x512', type: 'image/jpeg' }] : [] })
      } catch { /* ignore */ }
    }
    const act = (fn: () => void) => { try { fn() } catch { /* ignore */ } }
    const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
      ['play', () => act(() => playerActionsRef.current.setPlaying(true))],
      ['pause', () => act(() => playerActionsRef.current.setPlaying(false))],
      ['stop', () => act(() => playerActionsRef.current.setPlaying(false))],
      ['previoustrack', () => act(() => playerActionsRef.current.prev(true))],
      ['nexttrack', () => act(() => playerActionsRef.current.next(true))],
      ['seekbackward', (d) => act(() => playerActionsRef.current.seekBy(-((d && d.seekOffset) || 10)))],
      ['seekforward', (d) => act(() => playerActionsRef.current.seekBy((d && d.seekOffset) || 10))],
      ['seekto', (d) => act(() => playerActionsRef.current.seekTo((d && d.seekTime) || 0))],
    ]
    for (const [name, fn] of handlers) {
      try { ms.setActionHandler(name, fn) } catch { /* действие не поддерживается */ }
    }
    return () => {
      for (const [name] of handlers) {
        try { ms.setActionHandler(name, null) } catch { /* ignore */ }
      }
    }
  }, [current?.key])

  // Состояние для панели ОС: иначе кнопка на экране блокировки врёт.
  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    try { navigator.mediaSession.playbackState = playing ? 'playing' : 'paused' } catch { /* ignore */ }
  }, [playing])

  const [discordEnabled,setDiscordEnabled] = useState(()=> '__TAURI_INTERNALS__' in window && localStorage.getItem('mango.discordEnabled') === '1')
  useDiscord(audio,current,playing,discordEnabled)

  // --- bootstrap ---
  const mountedRef = useRef(true)
  // StrictMode монтирует эффект дважды: без повторного true после cleanup
  // флаг оставался false и setOnline не срабатывал никогда.
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false } }, [])
  /** Библиотека грузится отдельно от остального: её нужно уметь перезапросить. */
  async function loadLibrary(check = ping) {
    if (libraryLoadingRef.current) return null
    libraryLoadingRef.current = true
    try {
      const okPing = await check()
      if (!mountedRef.current) return null
      setLoginRequired(okPing === 'auth')
      setOnline(okPing === true)
      if (okPing !== true) return null
      // Без .catch(() => []): сбой не должен выглядеть как пустая библиотека.
      // Раньше reject превращался в fulfilled [] → setLib([]) стирал список
      // молча, и ни ошибки, ни «Повторить» не появлялось (баг 2026-12-10).
      const res = await Promise.allSettled([albumList('random', 18), playlists(), getAllSongs(), getStarred()])
      if (!mountedRef.current) return null
      const [a, p, songs, st] = res
      let loaded: Song[] | null = null
      if (a.status === 'fulfilled') setAlbums(a.value)
      if (p.status === 'fulfilled') setPls(p.value)
      if (songs.status === 'fulfilled') {
        loaded = songs.value
        setLib(songs.value)
        setLibError('')
      } else {
        // Прежний список оставляем: показать «0 треков» при живом сервере — хуже ошибки.
        setLibError('Библиотека не загрузилась: ' + (String((songs.reason && songs.reason.message) || songs.reason || 'сеть')))
      }
      if (st.status === 'fulfilled') {
        const starList = st.value
        if(!pendingLikes.current.size) setLikedList(starList)
      }
      if (res.every((x) => x.status === 'rejected')) setNote('Navidrome не отдал библиотеку')
      return loaded
    } catch (e) { setNote(String(e)); return null }
    finally { libraryLoadingRef.current = false }
  }
  async function retryLibrary() {
    if (connecting) return
    setConnecting(true)
    setLoginError('')
    setLibError('')
    try { await loadLibrary(refreshLibraryConnection) }
    finally { setConnecting(false) }
  }
  async function retryEmbedder() {
    if (embedderRetrying) return
    setEmbedderRetrying(true)
    try {
      const tauri = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args: object) => Promise<unknown> } }).__TAURI_INTERNALS__
      await tauri.invoke('retry_embedder_model', {})
      setEmbedderRetryable(false)
      setServiceProblem('модель рекомендаций: проверка и подготовка файлов…')
    } catch (e) {
      setServiceProblem(`эмбеддер: не удалось запустить повтор — ${String(e)}`)
    } finally {
      setEmbedderRetrying(false)
    }
  }
  useEffect(() => { loadLibrary() }, [])
  // При открытии «Библиотеки» подтягиваем свежий список: скан после скачивания
  // мог закончиться уже после опроса, и без этого «0 треков» висело до перезапуска.
  const libTabSeen = useRef(false)
  useEffect(() => {
    if (tab !== 'library') { libTabSeen.current = false; return }
    if (libTabSeen.current) return
    libTabSeen.current = true
    if (!offlineRef.current) { void loadLibrary().catch(() => {}) }
  }, [tab])

  // При первом запуске сервисы Tauri стартуют параллельно с WebView. Если
  // Navidrome ещё не ответил на первый ping, повторяем загрузку после готовности
  // Hub, иначе человек видит пустую библиотеку до ручного нажатия «Повторить».
  useEffect(() => {
    if (offline || hubOk !== true || online === true) return
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const retry = async () => {
      await loadLibrary()
      if (alive && onlineRef.current !== true) timer = setTimeout(retry, 3000)
    }
    void retry()
    return () => { alive = false; if (timer) clearTimeout(timer) }
  }, [hubOk, offline, online])

  useEffect(() => {
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = async () => {
      if (!alive) return
      const started = Date.now()
      const ok = await hubHealth()
      if (!alive) return
      setHubOk(ok)
      const sc = await hubSchema()
      if (alive) setSchemaError(sc.error)
      // Сервис мог не подняться: тогда библиотека пустая не потому, что пустая.
      const sv = await hubServices()
      if (alive) { setServiceProblem(describeServiceProblem(sv)); setEmbedderRetryable(canRetryEmbedder(sv)) }
      // Отсчёт от начала запроса, а не от конца: серия медленных /health
      // иначе отодвигала бы следующий опрос на собственное время ожидания.
      if (alive) timer = setTimeout(tick, Math.max(0, 12000 - (Date.now() - started)))
    }
    tick()
    return () => { alive = false; if (timer) clearTimeout(timer) }
  }, [])

  useEffect(() => {
    if (offline) return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    async function check() {
      const st = await ymStatus()
      if (!active) return
      const connected = st.authed && st.state !== 'expired'
      // При недоступном Hub нет ни состояния, ни кода. Не сбрасываем вход.
      if (st.state || st.authed || st.code) {
        if (st.state === 'expired' && !ymNotifiedExpiredRef.current) {
          ymNotifiedExpiredRef.current = true
          setNote('Сессия Яндекса истекла — войди заново на вкладке «Импорт»')
        } else if (st.state !== 'expired') ymNotifiedExpiredRef.current = false
        setYmAuthed(!!st.authed)
        setYmState(st.state || (st.authed ? 'ok' : 'none'))
        setYmCode(connected ? '' : st.code || '')
        setYmUrl(!connected && st.code ? st.url || '' : '')
        if (ymCode && connected) setNote('Яндекс подключён')
        if (ymCode && !connected && !st.code) setNote('Вход не завершён. Получи новый код.')
      }
      if (ymCode && !connected && (st.code || !st.state)) timer = setTimeout(check, 2000)
      else timer = setTimeout(check, 180000)
    }
    if (ymCode) timer = setTimeout(check, 2000)
    else void check()
    return () => { active = false; clearTimeout(timer) }
  }, [offline, hubOk, onbDone, ymCode])

  useEffect(() => {
    if (!hubOk || offline || inTray || tab !== 'wave' || songOpen) return
    let alive = true
    let timer: ReturnType<typeof setTimeout>
    async function refreshStations() {
      const rows = await hubStations()
      if (!alive) return
      if (rows) setStations(rows)
      timer = setTimeout(refreshStations, 12000)
    }
    void refreshStations()
    return () => { alive = false; clearTimeout(timer) }
  }, [hubOk, offline, inTray, tab, songOpen])

  // --- suggestions ---
  const searchValue = suggOpen ? query : tab === 'search' ? submitted : ''
  function mergeSearches(rows: string[]) {
    const seen = new Set<string>()
    return rows.filter(value => {
      const key = value.trim().toLowerCase().replace(/\s+/g, ' ')
      if (!key || seen.has(key)) return false
      seen.add(key)
      return true
    }).slice(0, 20)
  }
  const searchWrites = useRef(Promise.resolve())
  function rememberSearch(value: string) {
    const q = value.trim()
    if (!q || sHist[0] === q) return
    setSHist(prev => mergeSearches([q, ...prev]))
    searchWrites.current = searchWrites.current.then(async () => { await hubSearchAdd(q) }).catch(() => {})
  }
  function visitSearchArtist(name: string, value: string) {
    rememberSearch(value)
    closeSuggestions()
    artistFromSearch.current = true
    setBig(true)
    setArtistPage(name)
  }
  function closeSuggestions() {
    setSuggOpen(false)
    setSearchFocus(false)
    setSugg([])
  }
  useEffect(() => {
    if (!searchFocus && !suggOpen) return
    function outside(e: Event) {
      const t = e.target as Node
      if (!searchBox.current?.contains(t) && !ctxMenuRef.current?.contains(t) && !pickRef.current?.contains(t)) closeSuggestions()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [searchFocus, suggOpen])
  useEffect(() => {
    if (offline) { setSugg([]); return }
    const q = query.trim()
    if (!suggOpen || q.length < 2) return
    let active = true
    const t = setTimeout(async () => {
      const r = await hubSuggest(q).catch(() => [])
      if (!active) return
      setSugg(rankSearch(q, r).slice(0, 10))
      // Если каталог не дал трек со всеми словами запроса (например, «face
      // лиза» есть только официальным роликом на YouTube), добираем YouTube.
      const words = normWords(q).split(' ').filter(Boolean)
      const hasMatch = r.some(row => {
        const hay = normWords((row.artist || '') + ' ' + (row.title || ''))
        return words.every(w => hay.includes(w))
      })
      if (hasMatch) return
      const yt = await hubSearchYT(q).catch(() => [])
      if (active) setSugg(rankSearch(q, [...r, ...yt]).slice(0, 10))
    }, 160)
    return () => { active = false; clearTimeout(t) }
  }, [query, suggOpen, offline])

  // --- audio graph / eq ---
  function ensureGraph() {
    if (!audio.current || ctxRef.current) return
    try {
      const ctx = new AudioContext()
      const src = ctx.createMediaElementSource(audio.current)
      const filters = EQ_BANDS.map((f, i) => {
        const node = ctx.createBiquadFilter()
        node.type = i === 0 ? 'lowshelf' : i === EQ_BANDS.length - 1 ? 'highshelf' : 'peaking'
        node.frequency.value = f
        node.Q.value = 1
        return node
      })
      const gain = ctx.createGain()
      gain.gain.value = pre * normRef.current
      const comp = ctx.createDynamicsCompressor()
      comp.threshold.value = -3
      comp.ratio.value = 12
      comp.attack.value = 0.003
      comp.release.value = 0.25
      src.connect(filters[0])
      for (let i = 0; i < filters.length - 1; i++) filters[i].connect(filters[i + 1])
      filters[filters.length - 1].connect(gain)
      gain.connect(comp)
      comp.connect(ctx.destination)
      gainRef.current = gain
      ctxRef.current = ctx
      filtersRef.current = filters
      // Independent meter tap: keep the existing playback chain intact.
      const meter = ctx.createAnalyser()
      meter.fftSize = 512
      meter.smoothingTimeConstant = .78
      comp.connect(meter)
      waveMeter.current = meter
    } catch { /* без эквалайзера */ }
  }
  useEffect(() => {
    if (eqOn) ensureGraph()
    filtersRef.current.forEach((f, i) => { f.gain.value = eqOn ? eq[i] : 0 })
    if (gainRef.current) gainRef.current.gain.value = pre * normRef.current
  }, [eq, eqOn, pre])

  // настройки в localStorage + тема на корне
  useEffect(() => { try { localStorage.setItem('mango.crossfade', String(crossfade)) } catch { /* ignore */ } }, [crossfade])
  useEffect(() => { try { localStorage.setItem('mango.quality', quality) } catch { /* ignore */ } }, [quality])
  useEffect(() => { document.documentElement.dataset.theme = theme; try { localStorage.setItem('mango.theme', theme) } catch { /* ignore */ } }, [theme])
  // акцент: пишем в localStorage и красим корень — переживает перезапуск
  useEffect(() => {
    try { localStorage.setItem('mango.accent', accent) } catch { /* ignore */ }
    const root = document.documentElement
    root.style.setProperty('--accent', accent)
    const [r, g, b] = [1, 3, 5].map(i => {
      const c = parseInt(accent.slice(i, i + 2), 16) / 255
      return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4
    })
    const lightness = .2126 * r + .7152 * g + .0722 * b
    root.style.setProperty('--accent-ink', lightness < .194 ? '#fff' : '#141317')
    root.style.setProperty('--mango', accent)
    root.style.setProperty('--grad', 'linear-gradient(100deg, color-mix(in srgb, ' + accent + ' 72%, #fff) 0%, ' + accent + ' 100%)')
    root.style.setProperty('--grad-soft', 'linear-gradient(150deg, color-mix(in srgb, ' + accent + ' 14%, transparent), color-mix(in srgb, ' + accent + ' 6%, transparent))')
  }, [accent])
  // Старые дизлайки и ограничения по артистам и языкам сохраняются.
  useEffect(() => {
    hubDislikes().then((list) => {
      const bans: string[] = []
      const langs: string[] = []
      for (const x of list) {
        if (x.scope === 'artist') { bans.push(primaryArtist(String(x.artist || '')).toLowerCase()); continue }
        if (x.scope === 'lang') { langs.push(String(x.lang || '').toLowerCase()); continue }
      }
      setArtistBans(bans)
      setLangBans(langs)
    }).catch(() => {})
  }, [])

  // --- playback core ---
  const retryTimer = useRef<number | undefined>(undefined)
  const attempt = useRef(0)
  const playbackIntent = useRef({ playing, volume })
  useEffect(() => { playbackIntent.current = { playing, volume } }, [playing, volume])
  const startTimer = useRef<number | undefined>(undefined)
  const lastProgress = useRef(0)
  const lastBuffered = useRef(0)
  const stallCountRef = useRef<{ key: string; n: number }>({ key: '', n: 0 })
  const okStartRef = useRef('')
  const failLatest = useRef(failAudio)
  useLayoutEffect(() => { failLatest.current = failAudio })
  async function resumeLocalCopy(a: HTMLAudioElement, item: Item): Promise<'switched' | 'miss' | 'stale'> {
    const at = a.currentTime
    if (!startConfirmed.current || at <= 0 || offlineRef.current || previewRef.current || item.songId || item.scUrl || item.ymId || videoOf(item) ||
        new URL(a.src, location.href).searchParams.has('localOnly')) return 'miss'
    const ticket = ++attempt.current
    const src = a.src
    const file = tracedFile(item)
    const ready = await fetch(file + '&prepare=local', { cache: 'no-store', signal: AbortSignal.timeout(250) })
      .then(r => r.status === 204).catch(() => false)
    if (ticket !== attempt.current || audio.current !== a || a.src !== src || srcKeyRef.current !== item.key ||
        !playbackIntent.current.playing || pendingNextRef.current) return 'stale'
    if (a.currentTime > at + 0.05 && !a.error) { watchProgress(); return 'stale' }
    if (!ready) return 'miss'
    resumeAfterError.current = at
    stallRef.current = undefined
    a.src = file + '&localOnly=1'
    void a.play().catch(() => {})
    return 'switched'
  }

  function watchProgress() {
    clearTimeout(stallRef.current)
    const request = attempt.current
    const buffered = audio.current?.buffered
    lastBuffered.current = buffered?.length ? buffered.end(buffered.length - 1) : 0
    stallRef.current = window.setTimeout(async () => {
      const a = audio.current
      if (!a || request !== attempt.current || !playbackIntent.current.playing || pendingNextRef.current || a.ended) return
      if (a.currentTime > lastProgress.current) {
        lastProgress.current = a.currentTime
        watchProgress()
        return
      }
      // Медленный, но живой поток: пока растёт буфер, стрим не рвём.
      const bufEnd = a.buffered && a.buffered.length ? a.buffered.end(a.buffered.length - 1) : 0
      if (bufEnd > lastBuffered.current) {
        lastBuffered.current = bufEnd
        watchProgress()
        return
      }
      if (current && await resumeLocalCopy(a, current) !== 'miss') return
      attempt.current++
      failLatest.current('Поток завис')
    }, 12000)
  }
  // После playing таймер уже снят. При смене источника запускаем его заново.
  const noStartTimer = useRef<number | undefined>(undefined)
  const stallSkipSent = useRef<Set<string>>(new Set())
  // После playing таймер уже снят. При смене источника запускаем его заново.
  function watchAudioStart() {
    clearTimeout(stallRef.current)
    stallRef.current = undefined
    lastProgress.current = 0
    lastBuffered.current = 0
    clearTimeout(startTimer.current)
    clearTimeout(noStartTimer.current)
    noStartTimer.current = window.setTimeout(async () => {
      // При зависшем старте локальной записи оставляем её выбранной для повтора.
      if (startConfirmed.current || pendingNextRef.current || !playbackIntent.current.playing || recovering.current || previewRef.current) return
      if (lastProgress.current > 0 || (audio.current?.currentTime || 0) > 0 || srcKeyRef.current !== current.key) return
      if (current.songId && !offlineRef.current) { failLatest.current('Не удалось открыть скачанный файл'); return }
      // Ручной выбор онлайна и повтор трека не заменяем готовым соседом.
      if (waitingForSelection() || explicitPick.current === current.key || repeat === 'one') {
        const a = audio.current
        if (!a?.src || current.songId || current.scUrl || current.ymId || videoOf(current)) return
        const request = attempt.current
        const src = a.src
        const file = tracedFile(current)
        const ready = await fetch(file + '&prepare=local', {
          cache: 'no-store', signal: AbortSignal.timeout(250),
        }).then(r => r.status === 204).catch(() => false)
        if (!ready || request !== attempt.current || audio.current !== a || a.src !== src || startConfirmed.current ||
            a.currentTime > 0 || pendingNextRef.current || !playbackIntent.current.playing || srcKeyRef.current !== current.key) return
        a.src = file + '&localOnly=1'
        void a.play().catch(() => {})
        return
      }
      if (readyIndex() < 0 && !queue[idx + 1]?.songId) return
      clearTimeout(startTimer.current)
      clearTimeout(stallRef.current)
      if (!stallSkipSent.current.has(current.key)) {
        stallSkipSent.current.add(current.key)
        if (stallSkipSent.current.size > 200) stallSkipSent.current.delete(stallSkipSent.current.values().next().value as string)
        void listen(current, 'skip', 0, dur || current.duration, true)
      }
      traceStage('slow-skip')
      next(false)
    }, 12000)
    startTimer.current = window.setTimeout(() => {
      if (pendingNextRef.current || !playbackIntent.current.playing) return
      attempt.current++
      failLatest.current(current?.source === 'deezer' || current?.source === 'itunes'
        ? 'Полная версия не найдена в доступных источниках'
        : 'Трек не запустился', true)
    }, waveDeadline.current ? Math.min(15000, Math.max(0, waveDeadline.current - Date.now())) : 15000)
  }
  const [slowStart, setSlowStart] = useState(false)
  useEffect(() => {
    setSlowStart(false)
    if (current && playing) watchAudioStart()
    const indicator = current && playing ? window.setTimeout(() => {
      if (lastProgress.current === 0) setSlowStart(true)
    }, 1500) : undefined
    return () => {
      attempt.current++
      clearTimeout(indicator)
      clearTimeout(startTimer.current)
      clearTimeout(noStartTimer.current)
      clearTimeout(retryTimer.current)
      recovering.current = false
      clearTimeout(stallRef.current)
    }
  }, [current?.key, reloadTick, playing])

  const [waitSec, setWaitSec] = useState(0)
  useEffect(() => {
    if (!slowStart) { setWaitSec(0); return }
    setWaitSec(2)
    const t = window.setInterval(() => setWaitSec(s => s + 1), 1000)
    return () => window.clearInterval(t)
  }, [slowStart])

  // Прогрев одного следующего файла: только после 10 с реального прослушивания.
  // Быстрое перелистывание сбрасывает pos до 10, поэтому закачки за пролистанными не идут.
  const warmedPairs = useRef<Set<string>>(new Set())
  useEffect(() => {
    if (!playing || offline || !current || !posPassed10 || shuffleOn || repeat === 'one') return
    if (current.songId || current.scUrl || current.ymId) return
    const next = queue[idx + 1]
    if (!next || next.songId || next.scUrl || next.ymId) return
    const tag = current.key + '>' + next.key
    if (warmedPairs.current.has(tag)) return
    warmedPairs.current.add(tag)
    hubWarm(next.artist, next.title, videoOf(next), quality).catch(() => {})
  }, [posPassed10, playing, offline, current, idx, queue, shuffleOn, repeat, quality])

  const blockedSource = offline && !!current && !current.songId
  useLayoutEffect(() => {
    if (!offline) return
    beginQueueRequest()
    attempt.current++
    clearTimeout(retryTimer.current)
    recovering.current = false
    preparing.current?.stop.abort()
    pendingNextRef.current = false
    searchReqRef.current++
    setSearchBusy(false)
    setResults(rows => rows.filter(row => !!row.songId))
    setTab(t => t === 'wave' || t === 'charts' || t === 'import' ? 'library' : t)
    setArtistPage('')
    setSongOpen(null)
  }, [offline])
  useLayoutEffect(() => {
    if (!offline || !queue.some(item => !item.songId)) return
    const local = localQueue(queue, idx)
    setQueue(local.queue)
    setIdx(Math.max(0, Math.min(local.idx, local.queue.length - 1)))
    if (!blockedSource) return
    const a = audio.current
    srcKeyRef.current = ''
    if (a) {
      a.pause()
      a.removeAttribute('src')
      a.load()
    }
    const nextLocal = local.queue[local.idx]
    if (nextLocal) selectTrack(nextLocal)
    else {
      setPlaying(false)
      setNote('В очереди больше нет скачанных треков')
    }
  }, [offline, queue, idx, blockedSource])

  useEffect(() => {
    if (!current || blockedSource) return
    let cancel = false
    // Остановить старый источник до ожидания громкости и адреса следующего.
    if (audio.current && !audio.current.paused) audio.current.pause()
    posSecRef.current = -1
    posRef.current = 0
    setHasProgress(false)
    setPosPassed10(false)
    setDur(0)
    srcKeyRef.current = ''
    previewRef.current = false
    ymUnavailableKey.current = ''
    buffering.current = false
    if (retryRef.current.key !== current.key) retryRef.current = { key: current.key, n: 0 }
    ;(async () => {
      try {
        let url = ''
        let ymMiss: string | undefined
        // Поправка громкости: спрашиваем ДО старта, а не после. Ответ локальный
        // и дешёвый (паспорт файла), зато громкость не прыгнет через полсекунды
        // после начала — прыжок слышен хуже, чем 20 мс ожидания.
        let nextNorm = 1
        if (!current.songId && current.artist && current.title) {
          const g = await Promise.race([
            hubGain(current.artist, current.title, videoOf(current)).catch(() => null),
            new Promise<null>(resolve => window.setTimeout(() => resolve(null), 300)),
          ])
          if (cancel) return
          if (g && Number.isFinite(g.factor) && g.factor > 0) {
            nextNorm = g.factor
          }
        }
        if (current.songId) {
          // Build the stream URL only after the shared Navidrome configuration resolves.
          await loadConfig()
          if (cancel) return
          url = streamUrl(current.songId)
        } else if (current.scUrl) {
          // SoundCloud: полный трек, а не 30-секундное превью.
          url = hubScStreamUrl(current.scUrl)
        } else if (current.ymId) {
          // у Яндекса сначала прямой поток, yt-audio — только фолбэк
          try { url = await hubStreamUrl(current.ymId) } catch (e: any) {
            url = ''
            ymUnavailableKey.current = e?.unavailable || e?.code === 'YM_TRACK_UNAVAILABLE' ? current.key : ''
            if (e?.code === 'YM_TOKEN_EXPIRED') {
              void ymStatus().then(st => { if (st.state) { setYmState(st.state); setYmAuthed(!!st.authed) } }).catch(() => {})
            }
          }
          if (cancel) return
        }
        // An automatic wave transition can use the exact file already verified by preparation.
        else if ((current.source === 'catalog' || /^cat:\d+$/.test(current.key)) &&
          !(waveQueue && !waitingForSelection() && explicitPick.current !== current.key && cachedQuality.current.get(current) === quality)) {
          // Каталожный cat:NNN — внутренний id строки каталога, не ID Яндекса.
          // Берём у хаба только полный поток Яндекса. Если его нет (preview/CAT_NO_SOURCE),
          // уходим ниже в полную копию YouTube (/yt-audio с проверкой длительности),
          // а 30-секундное превью не ставим источником: мёртвая ссылка превью раньше
          // вешала плеер на 0:00 («Превью не открылось»), не пробуя YouTube.
          try {
            const file = tracedFile(current)
            const ready = !videoOf(current) && await fetch(file + '&prepare=local', {
              cache: 'no-store', signal: AbortSignal.timeout(250),
            }).then(r => r.status === 204).catch(() => false)
            if (cancel) return
            if (ready) url = file
            else {
            // Быстрый переход к запасному источнику — только для первого автозапуска нового режима.
            const quickStart = scopeStartItem.current === current
            if (quickStart) scopeStartItem.current = undefined
            let catTimer: number | undefined
            const resolved = await Promise.race([
              hubStreamResolve(current.key.startsWith('cat:') ? current.key : 'cat:lookup', { artist: current.artist, title: current.title, exactRecording: current.exactRecording }),
              new Promise<never>((_, rej) => { catTimer = window.setTimeout(() => rej(new Error('cat-stream-timeout')), quickStart ? 4000 : 9000) }),
            ]).finally(() => { window.clearTimeout(catTimer) })
            if (cancel) return
            if (resolved.url && !resolved.preview) url = resolved.url
            else {
              ymMiss = resolved.ymMiss
              if (!current.exactRecording) setNote('Ищу полную версию на YouTube…')
            }
            }
          } catch (error) {
            if (cancel) return
            if (error instanceof Error && 'ymMiss' in error && typeof error.ymMiss === 'string') ymMiss = error.ymMiss
          }
        }
        // Файл из дискового кэша — раньше прямого стрима.
        // Замер 2026-12-05: googlevideo отдаёт 29 КБ/с (режет провайдер), а yt-dlp
        // качает тот же трек на 180 КБ/с. Стрим на 29 КБ/с не набирает буфер,
        // зависает и падает на 30-секундное превью. Файл качается один раз и
        // потом играет с диска мгновенно, а /yt-warm готовит следующие треки.
        if (!url && (current.artist || videoOf(current)) && current.title) {
          const retry = manualRetry.current === current.key
          manualRetry.current = ''
          if (!ytLaunch.current || retry) {
            const trace = Array.from(crypto.getRandomValues(new Uint8Array(12)), n => n.toString(16).padStart(2, '0')).join('')
            ytLaunch.current = { key: current.key, trace, sent: new Set(), failed: false }
          }
          ytLaunch.current.ymMiss = retry ? undefined : ymMiss
          url = tracedFile(current) + (retry ? '&retry=1' : '')
          if (ymUnavailableKey.current === current.key) setNote('Запись снята на Яндексе — ищу точную копию на YouTube…')
          // Дальше — прямой стрим только как запасной путь: он быстрее отдаёт
          // первые байты, но на медленном канале обрывается.
          streamFallbackRef.current = current.key
        }
        if (!url && !cancel && !audio.current?.error) {
          stopFailedStart('Не нашлось полной версии трека в источниках')
          return
        }
        if (cancel || !url || !audio.current) return
        // Плавное начало не нужно внутри одного альбома: треки задуманы
        // звучать слитно, и подъём громкости на каждом рвёт замысел. Сравниваем
        // альбом и артиста предыдущего запуска, а не только соседство в очереди.
        const prevTrack = prevTrackRef.current
        const normAlbum = (s?: string) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ')
        const sameAlbum = Boolean(prevTrack && prevTrack.key !== current.key && prevTrack.album && current.album
          && normAlbum(prevTrack.album) === normAlbum(current.album)
          && normAlbum(prevTrack.artist) === normAlbum(current.artist))
        prevTrackRef.current = { key: current.key, album: current.album, artist: current.artist }
        srcKeyRef.current = current.key
        // внешние потоки идём через хаб: без CORS Web Audio (эквалайзер) глушит звук
        const hubOrigin = 'http://127.0.0.1:4540'
        // Bundled Navidrome serves Range with CORS; don't queue local files behind Hub traffic.
        const local = current.songId && url.startsWith('http://127.0.0.1:4533/rest/stream?')
        const localHubAudio = /^http:\/\/127\.0\.0\.1:\d+\/audio\?u=/.test(url)
        audio.current.src = local || url.startsWith(hubOrigin + '/') || localHubAudio ? url : hubOrigin + '/audio?u=' + encodeURIComponent(url)
        normRef.current = nextNorm
        if (gainRef.current) gainRef.current.gain.value = pre * nextNorm
        const { playing: shouldPlay, volume: target } = playbackIntent.current
        audio.current.volume = target
        if (shouldPlay) {
          ensureGraph()
          ctxRef.current?.resume()
          const a = audio.current
          if (crossfade > 0 && !sameAlbum) {
            a.volume = 0
            const t0 = performance.now()
            const ramp = () => {
              if (cancel || !playbackIntent.current.playing || playbackIntent.current.volume !== target) return
              const k = Math.min(1, (performance.now() - t0) / (crossfade * 1000))
              a.volume = Math.max(0, Math.min(1, target * k))
              if (k < 1) requestAnimationFrame(ramp)
            }
            requestAnimationFrame(ramp)
          }
          a.play().catch((e) => { if (!cancel && !a.error && e?.name !== 'AbortError') setPlaying(false) })
        }
      } catch (e) { setNote('Не удалось включить: ' + String(e).slice(0, 90)) }
    })()
    return () => { cancel = true }
  }, [current?.key, reloadTick, blockedSource])

  useEffect(() => { if (!audio.current) return; audio.current.volume = volume }, [volume])
  useEffect(() => {
    if (!audio.current) return
    if (playing) {
      if (srcKeyRef.current !== current?.key) return
      // После ошибки play() на старом элементе отклоняется без нового error.
      if (audio.current.error || audio.current.readyState === 0) {
        setReloadTick(t => t + 1)
        return
      }
      ctxRef.current?.resume()
      const a = audio.current
      // Элемент общий: отказ старого play() может прийти уже на следующей песне.
      const request = attempt.current
      a.play().catch((e) => {
        if (request !== attempt.current || !playbackIntent.current.playing) return
        if (!a.error && e?.name !== 'AbortError') setPlaying(false)
      })
    }
    else audio.current.pause()
  }, [playing, current?.key])

  useEffect(() => { if (!big) setArtistPage('') }, [big])
  // Источник волны: свой контур или свой + фонд. Выбор переживает перезапуск.
  const [waveScope, setWaveScope] = useState<'all' | 'own' | 'new'>(() => {
    const v = localStorage.getItem('mango.waveScope')
    return v === 'own' || v === 'new' ? v : 'all'
  })
  useEffect(() => { localStorage.setItem('mango.waveScope', waveScope) }, [waveScope])
  const [novelty, setNovelty] = useState(() => parseNovelty(localStorage.getItem('mango.novelty')))
  useEffect(() => { try { localStorage.setItem('mango.novelty', String(novelty)) } catch { /* нет хранилища — не беда */ } }, [novelty])
  // Затравка волны: трек, от которого играет волна. null — обычная волна по вкусу.
  // Затравка волны. kind нужен, чтобы отличать «волна по треку» от «по плейлисту»:
  // у плейлиста нет артиста, а подпись и кикер у них разные.
  const [waveSeed, setWaveSeed] = useState<{ kind: 'track' | 'playlist' | 'station'; artist: string; title: string; cover?: string; scUrl?: string; playlistId?: string; stationId?: string } | null>(() => {
    // Очередь живёт только в памяти: заход в приложение её обнуляет. Затравку
    // помним, чтобы новая волна продолжилась от того же трека или плейлиста.
    try {
      const v = JSON.parse(localStorage.getItem('mango.waveSeed') || 'null')
      return v && (v.kind === 'track' || v.kind === 'playlist' || v.kind === 'station') && v.title ? v : null
    } catch { return null }
  })
  // Актуальная затравка для listen(): это обычная функция в замыкании, и
  // waveSeed из состояния в ней устаревает. Тот же приём, что у recentRef.
  const waveSeedRef = useRef<{ kind: string; stationId?: string } | null>(null)
  waveSeedRef.current = waveSeed
  // Полки «Новинки твоих артистов» и «Забытое» подгружаем один раз при первом
  // открытии волны: хаб сам кэширует ответ на 6 часов, а волна не должна ждать.
  useEffect(() => {
    if (tab !== 'wave' || offline || hubOk !== true || shelvesAsked.current) return
    shelvesAsked.current = true
    void hubShelves(8).then((r) => {
      setShelves({ releaseRadar: r.releaseRadar ?? [], forgotten: r.forgotten ?? [] })
    }).catch(() => setShelves({ releaseRadar: [], forgotten: [] }))
  }, [tab, offline, hubOk])
  // Волна — это очередь, которую можно продолжать. Флаг нужен, чтобы догрузка
  // не подмешивала /wave в плейлист или в результаты поиска.
  const [queueSource, setQueueSource] = useState<{label:string; history?:boolean} | null>(null)
  const returningFromHistory = useRef(false)
  const advanceOnWave = useRef(false)
  const [waveQueue, setWaveQueue] = useState(false)
  // Повтор и резервный поток делят один срок до первого playing.
  const waveDeadline = useRef(0)
  const resumeAfterError = useRef(0)
  useLayoutEffect(() => { resumeAfterError.current = 0 }, [current?.key])
  useLayoutEffect(() => {
    waveDeadline.current = playing && (waveQueue || waitingForSelection()) && current && !current.songId && !current.scUrl && !current.ymId
      ? Date.now() + 20000 : 0
  }, [current?.key, playing, waveQueue])
  // Проверяем файл после прогрева: queued ещё не означает, что есть звук.
  const prepared = useRef(new WeakMap<Item, string>())
  const cachedQuality = useRef(new WeakMap<Item, string>())
  const stationItems = useRef(new WeakSet<Item>())
  const registerInitialBatch = useRef(false)
  useLayoutEffect(() => {
    if (!registerInitialBatch.current || !waveQueue) return
    queue.forEach(item => stationItems.current.add(item))
    registerInitialBatch.current = false
  }, [queue, waveQueue])
  type Preparation = { stop: AbortController; items: Item[]; active: Map<Item, AbortController>; pump?: () => void }
  const preparing = useRef<Preparation | null>(null)
  // Проверка может завершиться как до, так и после допустимого ожидания старта.
  const startConfirmed = useRef(false)
  const replaceSlow = useRef<(() => void) | null>(null)
  useLayoutEffect(() => {
    startConfirmed.current = false
    if (waitingForSelection() || explicitPick.current === current?.key || !playing || !waveQueue || !current || current.songId || current.scUrl || current.ymId ||
        !stationItems.current.has(current)) return
    const timer = window.setTimeout(() => {
      const check = () => {
        if (startConfirmed.current || !playbackIntent.current.playing || pendingNextRef.current ||
            explicitPick.current === current.key || readyIndex() < 0) return
        // Пока адрес первого потока ищется, время на audio может относиться к прошлому треку.
        if (srcKeyRef.current === current.key && (audio.current?.currentTime || 0) > 0) return
        replaceSlow.current = null
        failLatest.current('Медленный старт — включаю готовый трек', true)
      }
      replaceSlow.current = check
      check()
    }, 14000)
    // Без готовой замены ждём watchAudioStart: Hub может готовить ответ до 14 с.
    return () => { clearTimeout(timer); replaceSlow.current = null }
  }, [current, idx, playing, waveQueue, quality, shuffleOn, repeat, waveSeed, reloadTick, queue])
  useEffect(() => () => {
    preparing.current?.stop.abort()
    preparing.current = null
  }, [waveQueue, playing, quality, shuffleOn, repeat, waveSeed, offline])
  useEffect(() => {
    if (offline) return
    if (!waveQueue || !playing || shuffleOn || repeat !== 'off' || waveSeed?.kind === 'playlist') return
    const candidates: Item[] = []
    for (const item of queue.slice(idx + 1, idx + 10)) {
      if (!stationItems.current.has(item)) break
      // Готовим каталог и за локальным треком, но readyIndex сохраняет порядок перехода.
      if (item.songId || item.scUrl || item.ymId || !item.artist || !item.title) continue
      if (!coolingDown(item)) candidates.push(item)
    }
    // Сдвиг окна не отменяет запрос, пока проверяемая песня нужна впереди.
    const previous = preparing.current
    if (previous) {
      if (candidates.length) {
        previous.items = candidates
        for (const [item, timer] of previous.active) if (!candidates.includes(item)) timer.abort()
        previous.pump?.()
        return
      }
      previous.stop.abort()
      preparing.current = null
    }
    if (!candidates.length) return
    const stop = new AbortController()
    const job: Preparation = { stop, items: candidates, active: new Map() }
    preparing.current = job
    const tried = new WeakSet<Item>()
    const busy = new WeakMap<Item, number>()
    const delays = [700, 1400, 2800]
    let retry: number | undefined
    stop.signal.addEventListener('abort', () => clearTimeout(retry), { once: true })
    const attempts = new WeakMap<Item, number>()
    function pump() {
      if (stop.signal.aborted) return
      const ready = job.items.filter(x => prepared.current.get(x) === quality).length
      const hasRoom = () => job.active.size < 2 && ready + job.active.size < 5
      while (hasRoom()) {
        const available = (x: Item) => prepared.current.get(x) !== quality && !tried.has(x)
        const item = job.items.find(x => cached.has(x) && available(x)) ?? job.items.find(available)
        if (!item) break
        tried.add(item)
        busy.delete(item)
        const timer = new AbortController()
        job.active.set(item, timer)
        void prepare(item, timer).finally(() => { job.active.delete(item); pump() })
      }
      if (preparing.current !== job) return
      const pending = job.items.filter(x => busy.has(x))
      if (hasRoom() && pending.length) {
        if (retry === undefined) {
          const delay = Math.min(...pending.map(x => busy.get(x)!)) - Date.now()
          retry = window.setTimeout(() => {
            retry = undefined
            for (const x of job.items) if ((busy.get(x) ?? Infinity) <= Date.now()) tried.delete(x)
            pump()
          }, Math.max(0, delay))
        }
        return
      }
      clearTimeout(retry)
      retry = undefined
      if (!job.active.size) preparing.current = null
    }
    async function prepare(item: Item, timer: AbortController) {
        const started = Date.now()
        const timeout = window.setTimeout(() => {
          if (!stop.signal.aborted && !timer.signal.aborted) playbackIssue(item, 'preload', 'timeout', started)
          timer.abort()
        }, 18000)
        const probe = document.createElement('audio')
        try {
          const url = recordingFile(item)
          // Range может прийти до завершения записи. canplay подтверждает только старт.
          const signal = AbortSignal.any([stop.signal, timer.signal])
          const response = await fetch(url + '&prepare=1', { headers: { Range: 'bytes=0-4095' }, signal }).catch(error => {
            if (!signal.aborted) playbackIssue(item, 'preload', 'network', started)
            throw error
          })
          if (response.status === 424 && !signal.aborted && !videoOf(item)) {
            prepared.current.delete(item)
            cachedQuality.current.delete(item)
            unavailable.current.set(aiKeyOf(item.artist, item.title), Date.now() + 30000)
          }
          // Не занимаем слот ожиданием: сначала проверяем остальные записи из кэша.
          if (response.status === 503 && !signal.aborted) {
            const count = attempts.get(item) ?? 0
            if (count < delays.length) {
              busy.set(item, Date.now() + delays[count])
              attempts.set(item, count + 1)
            }
          }
          // WebView не видит Content-Range, если Hub не открыл его через CORS.
          const range = response.headers.get('content-range')
          const totalBytes = range === null ? null : Number(range.split('/')[1])
          if (response.status !== 206 || !/^audio\//i.test(response.headers.get('content-type') || '') ||
              (range !== null && !/^bytes 0-4095\/\d+$/i.test(range)) ||
              (totalBytes !== null && (!Number.isSafeInteger(totalBytes) || totalBytes < 4096))) {
            if (!signal.aborted) playbackIssue(item, 'preload', response.status === 206 ? 'invalid_range' : `http_${response.status}`, started)
            await response.body?.cancel()
            return
          }
          const length = await response.arrayBuffer().then(data => data.byteLength, () => 0)
          if (signal.aborted) return
          if (length !== 4096) {
            playbackIssue(item, 'preload', 'short_read', started)
            return
          }
          const valid = await new Promise<boolean>(resolve => {
            probe.preload = 'auto'
            probe.muted = true
            probe.oncanplay = () => resolve(matchesPreparedDuration(probe.duration, item.duration))
            probe.onerror = () => resolve(false)
            signal.addEventListener('abort', () => resolve(false), { once: true })
            // Edge не должен продолжать старый префикс после замены файла в Hub.
            probe.src = url + '&probe=1'
          })
          if (!valid && !signal.aborted) playbackIssue(item, 'preload', probe.error ? `media_${probe.error.code}` : 'duration_mismatch', started)
          if (valid && !signal.aborted) {
            const complete = response.headers.get('X-Mango-Complete')
            if (complete === '1') cachedQuality.current.set(item, quality)
            else cachedQuality.current.delete(item)
            prepared.current.set(item, quality)
            if (complete === '0') {
              const batch = prepared.current
              // Не задерживаем canplay и не занимаем слот подготовки ожиданием записи.
              async function confirmCache() {
                // Один ответ 202 — до 14 с ожидания уже запущенной записи в Hub.
                for (let attempt = 0; attempt < 3; attempt++) {
                  const result = await fetch(url + '&prepare=complete', { signal, cache: 'no-store' })
                  if (signal.aborted || prepared.current !== batch || batch.get(item) !== quality) return
                  if (result.status === 202) continue
                  if (result.status === 204) {
                    cachedQuality.current.set(item, quality)
                    replaceSlow.current?.()
                  }
                  return
                }
              }
              void confirmCache().catch(() => { if (!signal.aborted) playbackIssue(item, 'cache', 'network', started) })
            }
            replaceSlow.current?.()
            const keys = recentReady.current
            const key = quality + ':' + item.key
            keys.delete(key)
            keys.add(key)
            if (keys.size > 24) keys.delete(keys.values().next().value!)
          }
        } catch { /* Следующий кандидат из той же подборки. */ }
        finally {
          clearTimeout(timeout)
          probe.oncanplay = probe.onerror = null
          if (probe.hasAttribute('src')) { probe.removeAttribute('src'); probe.load() }
        }
    }
    // До запуска двух загрузок ищем готовые файлы. 204 даёт только приоритет:
    // диапазон, декодирование и длительность всё равно проверяет prepare.
    const cached = new Set<Item>()
    const scan = new AbortController()
    const signal = AbortSignal.any([stop.signal, scan.signal])
    const checkCache = window.setTimeout(() => {
      if (job.items.length <= 2) return
      const remaining = job.items.values()
      async function check() {
        for (const item of remaining) {
          if (signal.aborted) return
          const url = recordingFile(item)
          try {
            const result = await fetch(url + '&prepare=complete', {
              cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(90)]),
            })
            if (!signal.aborted && result.status === 204) cached.add(item)
          } catch { /* Занятый Hub не задерживает обычную подготовку. */ }
        }
      }
      for (let i = 0; i < 3; i++) void check()
    }, 50)
    stop.signal.addEventListener('abort', () => clearTimeout(checkCache), { once: true })
    const start = window.setTimeout(() => {
      scan.abort()
      job.pump = pump
      pump()
    }, 350)
    stop.signal.addEventListener('abort', () => clearTimeout(start), { once: true })
  }, [queue, idx, waveQueue, playing, quality, shuffleOn, repeat, waveSeed, offline])

  function readyIndex() {
    if (!waveQueue || shuffleOn || repeat !== 'off' || waveSeed?.kind === 'playlist') return -1
    let playable = -1
    for (let i = idx + 1; i < Math.min(queue.length, idx + 10); i++) {
      const item = queue[i]
      if (!stationItems.current.has(item) || item.songId || item.scUrl || item.ymId) break
      if (coolingDown(item) || prepared.current.get(item) !== quality) continue
      if (cachedQuality.current.get(item) === quality) return i
      if (playable < 0) playable = i
    }
    return playable
  }
  // Ставим ref синхронно вместе с состоянием. Через useEffect нельзя: эффект
  // воспроизведения объявлен РАНЬШЕ и на первом треке станции успел бы
  // отработать со старым значением — превью на первом треке проскочило бы.
  const setStationMode = (v: boolean) => {
    setQueueSource(null)
    returningFromHistory.current = false
    advanceOnWave.current = false
    selectedStart.current = null
    failCountRef.current = 0
    if (!v) {
      setWaveSeed(null)
      setWaveError('')
      setWaveDegraded(null)
    }
    stationStart.current?.abort()
    topUpRef.current = null
    pendingNextRef.current = false
    waveDeadRef.current = false
    prepared.current = new WeakMap()
    stationItems.current = new WeakSet()
    registerInitialBatch.current = v
    stationModeRef.current = v
    setWaveQueue(v)
  }

  useEffect(() => {
    try {
      if (waveSeed) localStorage.setItem('mango.waveSeed', JSON.stringify(waveSeed))
      else localStorage.removeItem('mango.waveSeed')
    } catch { /* нет хранилища — не беда */ }
  }, [waveSeed])

  // --- wave ---
  const firstWave = useRef<{ salt: ReturnType<typeof newSalt>; until: number; onboarding?: boolean; result: ReturnType<typeof hubWaveDetail>; ready?: Set<string>; stop?: AbortController; quality?: typeof quality } | null>(null)
  const [wavePreview, setWavePreview] = useState<Item | null>(null)
  useEffect(() => () => firstWave.current?.stop?.abort(), [quality, waveScope, offline, inTray, tab])

  async function probeFirstRecording(item: Item, signal: AbortSignal) {
    if (!item.artist || !item.title || item.songId || item.scUrl || item.ymId || coolingDown(item)) return false
    const url = recordingFile(item)
    const response = await fetch(url + '&prepare=1', { headers: { Range: 'bytes=0-4095' }, signal })
    if (response.status !== 206 || !/^audio\//i.test(response.headers.get('content-type') || '')) {
      await response.body?.cancel()
      return false
    }
    if ((await response.arrayBuffer()).byteLength !== 4096 || signal.aborted) return false
    const probe = document.createElement('audio')
    probe.muted = true
    probe.preload = 'auto'
    try {
      return await new Promise<boolean>(resolve => {
        probe.oncanplay = () => resolve(matchesPreparedDuration(probe.duration, item.duration))
        probe.onerror = () => resolve(false)
        signal.addEventListener('abort', () => resolve(false), { once: true })
        probe.src = url + '&probe=1'
      })
    } finally {
      probe.oncanplay = probe.onerror = null
      probe.removeAttribute('src')
      probe.load()
    }
  }
  useEffect(() => {
    if (offline) return
    if (inTray || !hubOk || current || playing || waveSeed || tab !== 'wave' || !onbDone) return
    if (canStartPreparedWave(firstWave.current)) return
    const controller = new AbortController()
    let owned: typeof firstWave.current = null
    const timer = window.setTimeout(() => {
      const salt = newSalt()
      const result = hubWaveDetail(24, undefined, waveScope, novelty, undefined, salt, undefined, false, quality)
      const entry = { salt, until: Date.now() + 60000, result }
      firstWave.current = owned = entry
      void result.then(async rep => {
        if (firstWave.current !== entry || controller.signal.aborted) return
        if (!rep.results.length) { firstWave.current = null; return }
        const item = waveItems(rep.results.map(hubToItem), recentRef.current)[0]
        setWavePreview(item)
        if (!item?.artist || !item.title || item.songId || item.scUrl || item.ymId || coolingDown(item)) return
        const response = await fetch(hubAudioUrl(item.artist, item.title, quality, videoOf(item)) + '&prepare=1', {
          headers: { Range: 'bytes=0-4095' }, signal: controller.signal,
        })
        await response.body?.cancel()
      }).catch(() => { if (firstWave.current === entry) firstWave.current = null })
    }, 0)
    return () => { clearTimeout(timer); controller.abort(); if (firstWave.current === owned) firstWave.current = null }
  }, [inTray, hubOk, current, playing, waveSeed, tab, waveScope, novelty, quality, onbDone, offline])

  async function startWave(seed?: string, scopeArg?: 'all' | 'own' | 'new') {
    if (!requireNetwork()) return
    const request = beginQueueRequest()
    if (scopeArg && scopeArg !== 'all' && waveScope !== scopeArg && stationModeRef.current) {
      // Не продолжаем старую волну, даже если строгий режим не дал треков.
      topUpRef.current = null
      pendingNextRef.current = false
      advanceOnWave.current = false
      clearTimeout(pendingNextTimer.current)
      sourcePool.current = []
      setStationMode(false)
      setPlaying(false)
      setQueue([])
      setIdx(0)
    }
    const cached = firstWave.current
    cached?.stop?.abort()
    firstWave.current = null
    setWavePreview(null)
    const initial = !seed && (!scopeArg || scopeArg === waveScope) && canStartPreparedWave(cached) ? cached : null
    waveSaltRef.current = initial?.salt ?? newSalt()
    setWaveLoading(true)
    try {
      const fromStartup = await initial?.result.catch(() => null)
      if (request !== stationRequest.current) return
      const rep = fromStartup?.results.length ? fromStartup : await hubWaveDetail(24, seed, scopeArg || waveScope, novelty, undefined, waveSaltRef.current, undefined, false, quality)
      if (request !== stationRequest.current) return
      // Шаг деградации показываем только когда он был: обычная волна молчит.
      setWaveDegraded(rep.degraded)
      const items = rep.results.map(h => ({ ...hubToItem(h), exactRecording: Boolean(initial?.onboarding && rep === fromStartup) })).filter(item => item.songId || !coolingDown(item))
      if (!items.length) {
        // Сбой и пустота — разные вещи: при сбое волна не «закончилась», её надо повторить.
        setWaveError(rep.error || '')
        // Хаб сам скажет, что делать, если пусто по-настоящему (каталог и библиотека пусты).
        setNote(rep.error ? '' : (rep.results.length ? 'В этой подборке нет доступных треков. Попробуйте снова' : scopeArg === 'new' || waveScope === 'new' ? 'Новых треков не осталось — всё уже слушал' : 'Волна пуста — нет треков с векторами'))
        return
      }
      setWaveSeed(null)
      const nextItems = waveItems(items, recentRef.current)
      if (initial?.ready && initial.quality === quality && rep === fromStartup) {
        const ready = nextItems.slice(0, 2).findIndex(item => item.songId || initial.ready!.has(item.key))
        if (ready > 0) nextItems.unshift(...nextItems.splice(ready, 1))
      }
      scopeStartItem.current = scopeArg && scopeArg !== waveScope ? nextItems[0] : undefined
      sourcePool.current = nextItems.slice(-240)
      setQueue(nextItems)
      waveDeadRef.current = false
      setWaveError('')
      setStationMode(true)
      setIdx(0); setPlaying(true); setTab('wave')
    } finally { if (request === stationRequest.current) setWaveLoading(false) }
  }

  /** «Моя волна по треку»: похожее на конкретный трек, даже если его нет на диске. */
  async function startWaveByTrack(artist: string, title: string, cover?: string, scUrl?: string) {
    if (!requireNetwork()) return
    if (!title) return
    const request = beginQueueRequest()
    waveSaltRef.current = newSalt()
    setWaveLoading(true)
    setNote('Собираю волну по треку…')
    try {
      // scUrl — только для треков SoundCloud: у них нет каталожного вектора,
      // хаб считает его по самому файлу. Для остальных параметр пустой.
      const r = await hubWaveSeed(artist, title, 24, waveScope, novelty, scUrl, undefined, waveSaltRef.current)
      if (request !== stationRequest.current) return
      if (!r.length) { setNote('Не нашёл похожих на этот трек'); return }
      setWaveSeed({ kind: 'track', artist, title, cover, scUrl })
      // Волна по треку идёт своим путём — старая пометка деградации к ней не относится.
      setWaveDegraded(null)
      waveDeadRef.current = false
      setStationMode(true)
      setQueue(r.map(hubToItem)); setIdx(0); setPlaying(true); setTab('wave')
      setNote('')
    } catch { if (request === stationRequest.current) setNote('Не получилось собрать волну по треку') } finally { if (request === stationRequest.current) setWaveLoading(false) }
  }


  // Популярное: список стран берём один раз, чарт — при открытии вкладки и смене страны.
  // Хабу отдаём кэш на час, поэтому переключение туда-обратно не дёргает источник.
  useEffect(() => {
    if (offline) return
    hubChartCountries().then((list) => { if (list.length) setChartCountries(list) }).catch(() => {})
  }, [offline])

  useEffect(() => {
    if (offline || tab !== 'charts') return
    let alive = true
    setChartLoading(true)
    hubCharts(chartCountry, 50, chartSource)
      .then((r) => { if (alive) setChart(r) })
      .catch(() => { if (alive) setChart({ country: chartCountry, countryName: '', results: [], error: 'чарт недоступен' }) })
      .finally(() => { if (alive) setChartLoading(false) })
    return () => { alive = false }
  }, [tab, chartCountry, chartSource])

  /**
   * Догрузка волны: тот же источник, что собрал очередь, плюс всё уже сыгранное
   * в exclude. Хаб ранжирует детерминированно, поэтому без exclude следующая
   * порция была бы теми же 24 треками.
   */
  const retryCount = useRef(0)
  const [retryTick,setRetryTick] = useState(0)
  const retryAt = useRef(0)
  useLayoutEffect(()=>{
    topUpRef.current=null
    pendingNextRef.current=advanceOnWave.current
    advanceOnWave.current=false
    retryCount.current=0
    retryAt.current=0
    waveDeadRef.current=false
  },[waveSeed,stationModeRef.current])
  const tailEpoch = useRef(0)
  const lastEarly = useRef<{ at: number; key: string; saved: Promise<boolean> } | null>(null)
  const pendingRefresh = useRef<Promise<boolean> | null>(null)
  useLayoutEffect(() => {
    const epoch = ++tailEpoch.current
    const refresh = pendingRefresh.current
    if (!refresh) return
    pendingRefresh.current = null
    if (!waveQueue || !playing || shuffleOn || repeat !== 'off' || topUpRef.current ||
      !canRefresh(queue, idx, stationItems.current, waveScope, !!waveSeed)) return
    const generation = stationRequest.current
    void refresh.then(saved => {
      if (saved && epoch === tailEpoch.current && generation === stationRequest.current && !topUpRef.current) {
        void topUpWave({ epoch, generation, index: idx })
      }
    })
  }, [idx, queue, waveScope, waveSeed, playing, shuffleOn, repeat, waveQueue, novelty, hideAi])
  async function topUpWave(refreshTail?: { epoch: number; generation: number; index: number }) {
    if (offlineRef.current) return
    if(Date.now()<retryAt.current)return
    if (!stationModeRef.current || topUpRef.current || waveDeadRef.current) return
    const request = Symbol()
    if (!refreshTail) topUpRef.current = request
    const before = queueRef.current
    const onboarding = !waveSeed && waveScope === 'all' && before.some(item => item.exactRecording && stationItems.current.has(item))
    const exclude = before.slice(-200).map((x) => (x.artist || '') + '|' + (x.title || ''))
    try {
      // Общая волна идёт через detail: у неё есть error, и сбой больше не
      // выглядит как «треков больше нет». Станция и плейлист дают только список,
      // поэтому для них пустоту проверяем живостью хаба ниже.
      let r: HubMedia[] = []
      let fail = ''
      if (waveSeed?.kind === 'station' && waveSeed.stationId) r = await hubStation(waveSeed.stationId, 24, exclude)
      else if (waveSeed?.kind === 'playlist' && waveSeed.playlistId) r = await hubWavePlaylist(waveSeed.playlistId, 24, exclude)
      else if (waveSeed?.kind === 'track') r = await hubWaveSeed(waveSeed.artist, waveSeed.title, 24, waveScope, novelty, waveSeed.scUrl, exclude, waveSaltRef.current)
      else {
        const last = before[refreshTail ? refreshTail.index : before.length - 1]
        const previous = last ? JSON.stringify([last.artist || '', last.title || '']) : undefined
        const rep = await hubWaveDetail(24, undefined, waveScope, novelty, exclude, refreshTail ? newSalt() : waveSaltRef.current, previous, onboarding, quality)
        r = rep.results
        fail = rep.error || ''
      }
      if (offlineRef.current) return
      if (refreshTail) {
        if (fail || topUpRef.current || refreshTail.epoch !== tailEpoch.current || refreshTail.generation !== stationRequest.current || queueRef.current !== before) return
      } else if (request !== topUpRef.current) return
      // /mix и /wave используют разные ключи для одной и той же записи.
      const latest = queueRef.current
      const seen = new Set(latest.slice(-200).map(x => x.key))
      const names = new Set(latest.slice(-200).map(x => aiKeyOf(x.artist, x.title)))
      const add: Item[] = r.map(h => ({ ...hubToItem(h), exactRecording: onboarding })).filter(x => {
        const name = aiKeyOf(x.artist, x.title)
        if (waveSeed?.kind !== 'playlist' && coolingDown(x)) return false
        if (seen.has(x.key) || names.has(name) || (hideAi && isAiItem(x))) return false
        seen.add(x.key)
        names.add(name)
        return true
      })
      if (refreshTail) {
        if (add.length < 3) return
        add.forEach(x => stationItems.current.add(x))
        setQueue(q => replaceTail(q, before, refreshTail.index, add))
        return
      }
      if (!add.length) {
        // Сбой не убивает волну: флаг ставим только когда хаб жив и правда пуст.
        if (!fail) fail = (await hubHealth()) ? '' : 'Хаб не отвечает'
        if (request !== topUpRef.current) return
        if (fail) throw new Error(fail)
        if (!waveSeed && waveScope === 'new') throw new Error('Нет подходящих новых треков.')
        // Only recycle tracks served by this source, never manual queue additions.
        const pool = sourcePool.current
        const newest = new Set(latest.slice(-Math.min(40,Math.max(0,pool.length-1))).map(x=>x.key))
        if(pool.length===1)newest.clear()
        const allowed = pool.filter(x=>!newest.has(x.key) && !(hideAi && isAiItem(x)) && !coolingDown(x))
        if(!allowed.length)throw new Error('Ждём следующую подборку')
        add.push(...allowed.slice(0,24))
      }
      retryAt.current=0
      retryCount.current=0
      sourcePool.current=[...new Map([...sourcePool.current,...add].map(x=>[x.key,x])).values()].slice(-240)
      setWaveError('')
      const appended = add.map(x => ({ ...x }))
      appended.forEach(x => stationItems.current.add(x))
      setQueue(q => [...q, ...appended])
    } catch (error) {
      if (request !== topUpRef.current) return
      setWaveError(error instanceof Error ? error.message : 'Хаб не отвечает')
      retryAt.current=Date.now()+Math.min(30000,1500*2**Math.min(5,retryCount.current++))
      setRetryTick(n=>n+1)
    } finally { if (request === topUpRef.current) topUpRef.current = null }
  }

  // Переходим по фактической очереди: вручную добавленный трек имеет приоритет.
  useEffect(() => {
    if (!pendingNextRef.current) return
    if (!playing || !waveQueue) { pendingNextRef.current = false; clearTimeout(pendingNextTimer.current); return }
    if (idx + 1 < queue.length) {
      pendingNextRef.current = false
      clearTimeout(pendingNextTimer.current)
      setIdx(idx + 1)
    }
  }, [playing, waveQueue, idx, queue.length])

  // За 3 трека до конца: холодный /wave идёт около 2 с, на стыке это была бы пауза.
  useEffect(() => {
    if (!playing || !waveQueue || waveDeadRef.current || !queue.length) return
    if (queue.length - idx > 3) return
    const delay=retryAt.current-Date.now()
    if(delay>0){const timer=window.setTimeout(()=>setRetryTick(n=>n+1),delay+5);return ()=>window.clearTimeout(timer)}
    void topUpWave()
  }, [idx, queue.length, waveQueue,playing,retryTick,waveSeed,offline])

  /** Событие в /listen: одна попытка, ошибки глотаем — старый хаб не должен мешать. */
  const explicitPick = useRef<string | null>(null)
  function listen(it: Item | undefined, type: 'start' | 'finish' | 'skip' | 'like' | 'dislike', at?: number, total?: number, technical = false) {
    if (!it) return
    // Станция едет вместе с событием: по ней станция запоминает, что на ней
    // слушают, и в следующий раз начинает с этого. Обычная волна — без id.
    return hubListen({
      type, key: it.key, songId: it.songId, ymId: it.ymId, artist: it.artist, title: it.title, pos: at, dur: total,
      selected: type === 'start' && explicitPick.current === it.key || undefined,
      technical: technical || undefined,
      ...(type === 'start' && waveQueue && !waveSeedRef.current && waveScope === 'all' && !previewRef.current && explicitPick.current !== it.key ? { personalWave: true } : {}),
      station: waveSeedRef.current?.kind === 'station' ? waveSeedRef.current.stationId : undefined,
      // Превью не участвует во вкусе: 30 с дают ratio 1.0, и finish получал
      // полный вес, как за дослушанный трек целиком.
      preview: previewRef.current || undefined,
    })
  }
  /** start — один раз на включение: первый timeupdate>0 или onPlaying. */
  /** Показать позицию, но не чаще раза в секунду: см. posSecRef. */
  function showPos(t: number, force = false) {
    const sec = Math.floor(Number(t) || 0)
    if (!force && sec === posSecRef.current) return
    posSecRef.current = sec
    const value = Math.max(0, Number(t) || 0)
    posRef.current = value
    paintPos(value)
    if (sec > 0 && !hasProgress) setHasProgress(true)
    if (sec >= 10 && !posPassed10) setPosPassed10(true)
  }

  /** Обновить видимую позицию в DOM без setState корня. */
  function paintPos(t: number) {
    const total = dur || current?.duration || 0
    if (waveTimeRef.current) waveTimeRef.current.textContent = current ? fmt(t) : fmt(0)
    if (waveSeekRef.current) {
      waveSeekRef.current.setAttribute('aria-valuenow', String(current && total ? Math.min(t, total) : 0))
      const fill = waveSeekRef.current.querySelector('i') as HTMLElement | null
      if (fill) fill.style.width = `${current && total ? Math.min(100, (t / total) * 100) : 0}%`
    }
    if (playerTimeRef.current) playerTimeRef.current.textContent = current ? fmt(t) : ''
    if (playerBarRef.current) {
      const p = total ? (t / total) * 100 : 0
      playerBarRef.current.style.setProperty('--p', p + '%')
      playerBarRef.current.setAttribute('aria-valuenow', String(Math.min(Math.round(t), Math.max(1, Math.round(total)))))
      playerBarRef.current.setAttribute('aria-valuetext', fmt(t) + ' из ' + fmt(total))
      const fill = playerBarRef.current.querySelector('i') as HTMLElement | null
      if (fill) fill.style.width = total ? p + '%' : '0%'
    }
  }

  function markStart(at: number) {
    if (!current || srcKeyRef.current !== current.key) return
    // playing может прийти без единой секунды звука. До движения позиции бережём ручной выбор.
    if (at > 0) selectedStart.current = null
    // Явный выбор пользователя защищён, пока трек реально не проигрался (а не просто дал 0.5 с буфера).
    if (at >= 15) explicitPick.current = null
    const now = Date.now()
    if (!waitingForSelection()) waveDeadline.current = 0
    const firstSignal = startRef.current.key !== current.key
    if (firstSignal) {
      startRef.current = { key: current.key, at: now }
      // playing на нулевой позиции нужен плееру для переходов, но это ещё не
      // прослушивание. Техническое событие не должно влиять на рекомендации.
      listen(current, 'start', at, dur || current.duration, at <= 0)
    }
    if (at > 0 && historyStartRef.current !== current.key) {
      historyStartRef.current = current.key
      recordHistory(current)
      // После реального движения позиции технический старт сменяем обычным.
      if (!firstSignal) listen(current, 'start', at, dur || current.duration, false)
    }
  }
  /** Ручное переключение до середины; без длительности — до 30 с. */
  function skipEarly(it: Item | undefined, advance = false) {
    const prior = lastEarly.current
    lastEarly.current = null
    const a = audio.current
    if (!it || !a || buffering.current || startRef.current.key !== it.key) return
    if (a.ended || a.error || a.seeking || recovering.current || resumeAfterError.current > 0 || srcKeyRef.current !== it.key) return
    const total = [a.duration, it.duration].find(n => Number.isFinite(n) && Number(n) > 0)
    const t = heardSeconds(a)
    if (!shouldRecordSkip(t, total, previewRef.current)) {
      if (!previewRef.current && total && t >= total / 2) listen(it, 'finish', t, total)
      return
    }
    const saved = listen(it, 'skip', t, total, stallCountRef.current.key === it.key && stallCountRef.current.n >= 3)
    if (!saved || !advance || !playing || !waveQueue || shuffleOn || repeat !== 'off' ||
      !canRefresh(queue, idx, stationItems.current, waveScope, !!waveSeed)) return
    const at = Date.now()
    if (prior && prior.key !== it.key && at - prior.at <= 60000) {
      pendingRefresh.current = Promise.all([prior.saved, saved]).then(([a,b]) => a && b)
    } else lastEarly.current = { at, key: it.key, saved }
  }

  // До фактического старта ручной выбор важнее любой готовой рекомендации.
  const selectedStart = useRef<string | null>(null)
  function waitingForSelection() {
    return selectedStart.current !== null && selectedStart.current === current?.key
  }
  function selectTrack(item: Item, direct = false) {
    explicitPick.current = direct ? item.key : null
    pendingNextRef.current = false
    clearTimeout(retryTimer.current)
    recovering.current = false
    failCountRef.current = 0
    retryRef.current = { key: item.key, n: 0 }
    selectedStart.current = item.key
    if (item.key === current?.key) {
      if (playing && startConfirmed.current && audio.current && audio.current.currentTime > 0 && !audio.current.error) selectedStart.current = null
      else {
        if (ytLaunch.current?.failed) manualRetry.current = item.key
        else ytLaunch.current = null
        setReloadTick(t => t + 1)
      }
    }
  }

  function playTrackWithWave(it: Item) {
    if (offline) { playItem([it], 0); return }
    beginQueueRequest()
    if (current && current.key !== it.key) skipEarly(current)
    waveSaltRef.current = newSalt()
    setStationMode(true)
    selectTrack(it, true)
    setWaveSeed({ kind: 'track', title: it.title, artist: it.artist || '', cover: it.cover, scUrl: it.scUrl })
    setWaveError('')
    setWaveDegraded(null)
    setQueue([it]); setIdx(0); setPlaying(true)
  }

  function playOrdered(list: Item[], i: number, label?:string) {
    setShuffleOn(false)
    if (repeat === 'one') setRepeat('off')
    playItem(list, i, label ? {label} : undefined)
  }

  function playItem(list: Item[], i: number, source?: {label:string; history?:boolean}) {
    if (!list[i]) return
    const selected = offlineRef.current ? localQueue(list, i) : {queue: list, idx: i}
    const track = selected.queue[selected.idx]
    if (!track) { setNote('Нет скачанных треков для воспроизведения'); return }
    beginQueueRequest()
    if (current && track.key !== current.key) skipEarly(current)
    setQueue(selected.queue); setIdx(selected.idx); setPlaying(true)
    if (list === queue) { selectTrack(track, true); return }
    setStationMode(false)
    setQueueSource(source ?? {label: list === libItems ? "Библиотека" : list === plItems || list === plShown ? "Плейлист · " + (plOpen?.name || "") : list === chartItems ? "Популярное" : "Очередь"})
    selectTrack(track, true)
  }
  // Меняем только хвост очереди. Сохраняем объект, индекс, позицию и паузу текущей записи.
  function returnToWave(advance: boolean) {
    if (!requireNetwork()) return
    if (!current) return
    beginQueueRequest()
    setStationMode(true)
    setWaveSeed(null)
    setWaveError("")
    setWaveDegraded(null)
    waveSaltRef.current = newSalt()
    setQueue(queue.slice(0, idx + 1))
    returningFromHistory.current = true
    registerInitialBatch.current = false
    advanceOnWave.current = advance
    if (advance) setPlaying(true)
  }
  function moveLocal(direction: 1 | -1) {
    const candidates = queue.map((item, i) => item.songId && i !== idx ? i : -1).filter(i => i >= 0)
    // Очередь уже перемешана. Идём по ней, сохраняя «Назад» и «Играть следующим».
    const target = direction === 1 ? candidates.find(i => i > idx) ?? (repeat === 'all' ? candidates[0] : undefined)
      : candidates.reverse().find(i => i < idx) ?? (shuffleOn ? undefined : candidates[0])
    if (shuffleOn && direction === -1 && target == null) return
    if (shuffleOn && direction === 1 && repeat === 'all' && current?.songId && (target == null || target < idx)) {
      const remaining = candidates.map(i => queue[i]).filter(item => item.songId !== current.songId)
      if (!remaining.length) {
        const player = audio.current
        if (player && !player.error && player.ended) {
          player.currentTime = 0
          player.play().catch(() => setPlaying(false))
          return
        }
      } else {
        shuffleLocalCycle(remaining)
        // Прошлый последний трек не должен открывать новый круг.
        const slot = 1 + Math.floor(Math.random() * remaining.length)
        remaining.splice(slot, 0, current)
        selectTrack(remaining[0])
        setQueue(remaining)
        setIdx(0)
        setPlaying(true)
        return
      }
    }
    if (target == null) {
      setPlaying(false)
      setNote('В очереди больше нет скачанных треков')
      return
    }
    selectTrack(queue[target])
    setIdx(target)
    setPlaying(true)
  }
  function next(fromUser = false) {
    if (!fromUser) lastEarly.current = null
    if (!queue.length) return
    if (fromUser) {
      selectedStart.current = null
      explicitPick.current = null
    }
    pendingNextRef.current = false
    if (inTray) return
    if (repeat === 'one') { if (audio.current) { audio.current.currentTime = 0; audio.current.play().catch(() => {}) } return }
    if (fromUser === true) skipEarly(current, true)
    if (offline) return moveLocal(1)
    let ready = readyIndex()
    if (ready < 0 && waveQueue && repeat === 'off' && !shuffleOn && waveSeed?.kind !== 'playlist') {
      ready = queue.findIndex((item, i) => i > idx && !coolingDown(item))
    }
    if (ready > idx + 1) {
      if (fromUser === true) selectTrack(queue[ready])
      // Убираем неготовые позиции из будущей очереди, а не из истории прослушиваний.
      setQueue(q => [...q.slice(0, idx + 1), ...q.slice(ready)])
      setIdx(idx + 1)
      setPlaying(true)
      return
    }
    if (!shuffleOn && repeat === 'off' && idx === queue.length - 1) {
      if (queueSource?.history) { returnToWave(true); return }
      // Волна не кончается: догружаем следующую порцию и идём дальше.
      // Обычная очередь (плейлист, поиск) по-прежнему встаёт на последнем треке.
      if (waveQueue && !waveDeadRef.current) {
        pendingNextRef.current = true
        if (fromUser) {
          attempt.current++
          audio.current?.pause()
        }
        clearTimeout(pendingNextTimer.current)
        const keyAtWait = current?.key
        pendingNextTimer.current = window.setTimeout(() => {
          if (!pendingNextRef.current) return
          pendingNextRef.current = false
          if (!playbackIntent.current.playing || srcKeyRef.current !== keyAtWait) return
          // Хвост очереди так и не догрузился: снимаем флаг ожидания и честно
          // останавливаемся с кнопкой «Играть», а не сидим на 0:00 с иконкой паузы.
          attempt.current++
          clearTimeout(startTimer.current)
          clearTimeout(retryTimer.current)
          setPlaying(false)
          setNote('Не удалось догрузить волну. Нажмите «Играть», чтобы повторить')
        }, 10000)
        setPlaying(true)
        void topUpWave()
        return
      }
      setPlaying(false); return
    }
    if (fromUser === true && !shuffleOn && queue.length > 1 && ready < 0) selectTrack(queue[(idx+1)%queue.length])
    setIdx((i) => {
      if (!shuffleOn) {
        if (!waveQueue) return (i + 1) % queue.length
        for (let k = 1; k < queue.length; k++) {
          const j = (i + k) % queue.length
          if (!coolingDown(queue[j])) return j
        }
        return i
      }
      if (queue.length < 2) return i
      let j = i
      while (j === i) j = Math.floor(Math.random() * queue.length)
      return j
    })
    setPlaying(true)
  }

  function prev(fromUser = false) {
    selectedStart.current = null
    if (!queue.length) return
    pendingNextRef.current = false
    if (audio.current && audio.current.currentTime > 4) { audio.current.currentTime = 0; return }
    if (fromUser === true) skipEarly(current)
    if (offline) return moveLocal(-1)
    if (fromUser === true && queue.length > 1) selectTrack(queue[(idx-1+queue.length)%queue.length])
    setIdx((i) => (i - 1 + queue.length) % queue.length); setPlaying(true)
  }

  /**
   * «Играть следующим» — та кнопка, которой нет у Spotify и на отсутствие
   * которой жалуются чаще всего. Ставит трек СРАЗУ ПОСЛЕ текущего, а не в
   * конец очереди. Если трек уже есть в очереди — переносит его, не дублируя.
   */
  function playNext(it: PickItem) {
    if (!it.songId && !requireNetwork()) return
    const key = String(it.key || ((it.artist || '') + '|' + (it.title || '')))
    const curKey = queue[idx]?.key
    if (curKey && key === curKey) { setNote('Этот трек уже играет'); return }
    const asItem: Item = {
      key,
      title: it.title || '',
      artist: it.artist || '',
      cover: it.cover,
      songId: it.songId,
      duration: it.duration,
      preview: it.preview,
      source: (it as { source?: string }).source,
    }
    const result = insertNext(queue, idx, [asItem])
    setQueue(result.queue)
    setIdx(result.idx)
    setNote('Следующим: ' + (it.title || 'трек'))
  }

  // Обновляем ref после объявления функций (они хойстятся, но ссылки на
  // state нужны свежие — поэтому присваивание идёт на каждом рендере).
  playerActionsRef.current = {
    next: (u?: boolean) => next(u),
    prev: (u?: boolean) => prev(u),
    playNext,
    setPlaying: (v: boolean) => { if (v !== playing) togglePlayOrStart() },
    seekBy: (sec: number) => {
      const a = audio.current
      if (!a || !Number.isFinite(a.duration)) return
      a.currentTime = Math.max(0, Math.min(a.duration - 0.25, (a.currentTime || 0) + sec))
    },
    seekTo: (sec: number) => {
      const a = audio.current
      if (!a || !Number.isFinite(a.duration)) return
      a.currentTime = Math.max(0, Math.min(a.duration - 0.25, sec))
    },
  }

  function shuffleLocalCycle(items: Item[]) {
    for (let i = items.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      const item = items[i]; items[i] = items[j]; items[j] = item
    }
  }
  /** Перемешать: перетасовываем хвост очереди после текущего трека. */
  function toggleShuffle() {
    const on = !shuffleOn
    setShuffleOn(on)
    if (!on) { setNote('Перемешивание выключено'); return }
    const tail = queue.slice(idx + 1)
    for (let i = tail.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      const t = tail[i]; tail[i] = tail[j]; tail[j] = t
    }
    setQueue([...queue.slice(0, idx + 1), ...tail])
    setNote('Перемешано: ' + tail.length + ' ' + plural(tail.length, 'трек', 'трека', 'треков'))
  }

  function startOfflineWave() {
    const liked = new Set(likedList.map(s => searchKey(s.artist || '', s.title || '')))
    const recent = [...localHist(), ...hist].filter(h => typeof h?.artist === 'string' && typeof h.title === 'string')
    const heard = new Set(recent.map(h => searchKey(h.artist, h.title)))
    const familiar = new Set([...likedList, ...recent].map(s => canonical(s.artist || '')).filter(Boolean))
    const ids = new Set<string>()
    const tracks = new Set<string>()
    const ranked = []
    for (const item of libItems) {
      if (!item.songId || ids.has(item.songId)) continue
      const key = searchKey(item.artist, item.title)
      if (item.title && tracks.has(key)) continue
      ids.add(item.songId)
      tracks.add(key)
      const artist = canonical(item.artist)
      const score = (stars[item.songId] || liked.has(key) ? 3 : 0) + (familiar.has(artist) ? 1 : 0)
        - (heard.has(key) ? 2 : 0) + Math.random()
      ranked.push({ item, artist, score })
    }
    if (!ranked.length) { setNote('Нет скачанных треков для воспроизведения'); return }
    ranked.sort((a, b) => b.score - a.score)
    // Откладываем треки того же артиста до следующего другого исполнителя.
    const list: Item[] = []
    const pending: Item[] = []
    let last = ''
    for (const { item, artist } of ranked) {
      if (artist && artist === last) { pending.push(item); continue }
      list.push(item)
      if (pending.length) list.push(pending.pop()!)
      else last = artist
    }
    playOrdered(list.concat(pending), 0, 'Моя волна · Скачанное')
  }

  /** «Перемешать всё»: тасуем библиотеку и запускаем очередь с нуля. */
  function shuffleAll() {
    if (!libItems.length) return
    const arr = offlineRef.current ? libItems.filter(item => !!item.songId) : [...libItems]
    if (!arr.length) return
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      const t = arr[i]; arr[i] = arr[j]; arr[j] = t
    }
    setShuffleOn(true)
    setStationMode(false)
    setQueueSource({label:'Библиотека'})
    setQueue(arr); setIdx(0); setPlaying(true); setTab('library')
    setNote('Перемешано всё: ' + arr.length + ' ' + plural(arr.length, 'трек', 'трека', 'треков'))
  }
  function seek(e: React.MouseEvent<HTMLDivElement>) {
    const r = e.currentTarget.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width))
    if (audio.current && dur) audio.current.currentTime = ratio * dur
  }
  /** Клавиатура сик-бара: ←/→ ±5 с, Home/End. */
  function seekKey(e: React.KeyboardEvent<HTMLDivElement>) {
    const total = dur || current?.duration || 0
    const el = audio.current
    if (!el || !total) return
    let t = el.currentTime
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') t += 5
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') t -= 5
    else if (e.key === 'Home') t = 0
    else if (e.key === 'End') t = total
    else return
    e.preventDefault()
    el.currentTime = Math.max(0, Math.min(total, t))
    showPos(el.currentTime, true)
  }
  /** Поток умер или завис: сбрасываем play, объясняем причину и идём дальше. */
  /** Пустая очередь + play = запустить волну: иначе кнопка только щёлкает флагом и молчит. */
  function togglePlayOrStart() {
    if (!current) {
      // Волна заново — но от сохранённой затравки, если она была.
      if (waveSeed?.kind === 'station' && waveSeed.stationId) void playStation({ id: waveSeed.stationId, name: waveSeed.title })
      else if (waveSeed?.kind === 'playlist' && waveSeed.playlistId) void waveByPlaylist({ id: waveSeed.playlistId, name: waveSeed.title } as Playlist)
      else if (waveSeed?.kind === 'track') void startWaveByTrack(waveSeed.artist, waveSeed.title, waveSeed.cover, waveSeed.scUrl)
      else void startWave()
      return
    }
    if (!playing && ytLaunch.current?.failed && (waitingForSelection() || audio.current?.error ||
        audio.current?.readyState === 0 || (waveQueue && failCountRef.current > 0 && coolingDown(current)))) {
      manualRetry.current = current.key
      // Повтор кнопкой «Играть» — выбор именно этой записи, даже в автоматической волне.
      if (!coolingDown(current)) {
        selectedStart.current = current.key
        failCountRef.current = 0
      }
    }
    if (!playing && waitingForSelection()) {
      retryRef.current = { key: '', n: 0 }
      setNote('')
      setReloadTick(t => t + 1)
    } else if (!playing && waveQueue && failCountRef.current > 0) {
      failCountRef.current = 0
      retryRef.current = { key: '', n: 0 }
      retryAt.current = 0
      setNote('')
      if (coolingDown(current) && repeat === 'off' && idx + 1 < queue.length) { next(); return }
      if (coolingDown(current)) setReloadTick(t => t + 1)
    }
    setPlaying((p) => !p)
  }

  function stopFailedStart(msg: string, suggestRetry = true) {
    clearTimeout(startTimer.current)
    clearTimeout(stallRef.current)
    clearTimeout(retryTimer.current)
    attempt.current++
    failCountRef.current = 0
    selectedStart.current = current?.key || ''
    setPlaying(false)
    setNote(suggestRetry ? `${msg}. Нажмите «Играть», чтобы повторить` : msg)
  }

  function failAudio(msg: string, slowStart = false) {
    const manualPick = waitingForSelection() || (!!current && explicitPick.current === current.key)
    if (current?.exactRecording && waveQueue && !offlineRef.current) {
      if (manualPick) {
        stopFailedStart(`Не удалось открыть выбранную запись. ${msg}`)
        return
      }
      if (++failCountRef.current >= 3) {
        stopFailedStart('Три записи подряд не запустились')
        return
      }
      clearTimeout(startTimer.current)
      clearTimeout(stallRef.current)
      clearTimeout(retryTimer.current)
      attempt.current++
      if (idx + 1 < queue.length) {
        setNote('Запись недоступна — включаю следующий трек')
        setIdx(idx + 1)
      } else stopFailedStart('В этой подборке больше нет доступных записей', false)
      return
    }
    if (current && !recovering.current) playbackIssue(current, 'play', audio.current?.error ? `media_${audio.current.error.code}` : 'start_failed')
    if (offlineRef.current) {
      if (current?.songId && playbackIntent.current.playing) moveLocal(1)
      return
    }
    if (recovering.current) return
    if (current?.songId) { stopFailedStart('Не удалось открыть скачанный файл'); return }
    buffering.current = true
    if (!slowStart || manualPick || !waveQueue) traceStage('error')
    // A failed start is not evidence that every later entry is unavailable.
    // WebView can emit playing while the clock stays at zero. Don't skip another entry.
    if (waveQueue && failCountRef.current > 0 && lastProgress.current <= 0) {
      // Поток ни разу не открылся (не ложное playing) — пропускаем мёртвый трек волны, а не встаём на нём.
      if (!manualPick && !startConfirmed.current) {
        failedTrack(slowStart)
        failCountRef.current++
        clearTimeout(startTimer.current)
        clearTimeout(stallRef.current)
        clearTimeout(retryTimer.current)
        attempt.current++
        setNote('Трек не запускается — включаю следующий')
        next()
        return
      }
      stopFailedStart(msg)
      return
    }
    if (waveQueue && failCountRef.current >= 4) {
      failedTrack(slowStart)
      clearTimeout(startTimer.current)
      clearTimeout(stallRef.current)
      clearTimeout(retryTimer.current)
      attempt.current++
      setPlaying(false)
      setNote('Пять треков подряд не запустились — проверьте подключение и нажмите Play')
      return
    }
    if (!manualPick && waveQueue && failCountRef.current === 2 && readyIndex() < 0 && repeat === 'off') {
      failedTrack(slowStart)
      failCountRef.current++
      recovering.current = true
      clearTimeout(startTimer.current)
      clearTimeout(stallRef.current)
      clearTimeout(retryTimer.current)
      setNote('Три трека не загрузились. Продолжу через 3 секунды…')
      retryTimer.current = window.setTimeout(() => {
        recovering.current = false
        if (!playbackIntent.current.playing) return
        setNote('')
        playerActionsRef.current.next()
      }, 3000)
      return
    }
    if (!manualPick && readyIndex() >= 0 && failCountRef.current < 5) {
      attempt.current++
      failedTrack(slowStart)
      failCountRef.current++
      clearTimeout(startTimer.current)
      clearTimeout(stallRef.current)
      clearTimeout(retryTimer.current)
      next()
      return
    }
    clearTimeout(startTimer.current)
    if (stallRef.current) clearTimeout(stallRef.current)
    const key = current?.key || ''
    // поток каталога/волны может ещё готовиться на хабе (503 busy): до 3 переподключений
    // В станции — одно: там 3 попытки дали бы 12 с тишины перед пропуском,
    // а следующий трек уже готов. Превью мы убрали, значит ждать нечего.
    const maxRetries = previewRef.current ? 0 : stationModeRef.current ? (failCountRef.current === 0 ? 1 : 0) : 3
    if (key && !current?.songId) {
      if (retryRef.current.key !== key) retryRef.current = { key, n: 0 }
        const retryDelay = stationModeRef.current ? 750 : 4000
      if (retryRef.current.n < maxRetries && (!waveDeadline.current || Date.now() + retryDelay < waveDeadline.current)) {
        retryRef.current.n++
        setNote(msg + ' — переподключаюсь')
        setPlaying(true)
        clearTimeout(retryTimer.current)
        recordPlaybackStat('retry')
        retryTimer.current = window.setTimeout(() => setReloadTick((t) => t + 1), retryDelay)
        return
      }
    }
    setPlaying(false)
    if (manualPick) {
      selectedStart.current = current?.key || selectedStart.current
      clearTimeout(retryTimer.current)
      setNote(`Не удалось загрузить выбранный трек. ${msg}. Нажмите «Играть», чтобы повторить`)
      return
    }
    setNote(msg)
    failedTrack(slowStart)
    // не уходим в вечный скип, если вся очередь мертва
    if (++failCountRef.current > Math.max(1, waveQueue ? Math.min(24, queue.length) : queue.length)) { setNote('Потоки недоступны — стоп'); return }
    next()
  }

  /**
   * Дизлайк артиста целиком.
   *
   * Трековый дизлайк требует выщёлкать каждый трек отдельно, а человек обычно
   * имеет в виду «этого артиста не надо». Кнопка переключает состояние: второй
   * клик возвращает артиста в волну.
   */
  async function toggleArtistBan(artist: string) {
    const name = primaryArtist(artist)
    if (!name) return
    const key = name.toLowerCase()
    const on = artistBans.includes(key)
    if (on) {
      await hubUndislike({ artist: name, scope: 'artist' })
      setArtistBans((list) => list.filter((x) => x !== key))
      setNote('Артист снова в волне')
    } else {
      await hubDislike({ artist: name, scope: 'artist' })
      setArtistBans((list) => [...list, key])
      setNote(name + ' больше не появится в волне')
    }
  }

  /** То же для языка: он не пропадает, а опускается в выдаче. */
  async function toggleLangBan(lang: string, label: string) {
    const code = String(lang || '').trim().toLowerCase()
    if (!code) return
    const on = langBans.includes(code)
    if (on) {
      await hubUndislike({ lang: code, scope: 'lang' })
      setLangBans((list) => list.filter((x) => x !== code))
      setNote(label + ' снова в волне')
    } else {
      await hubDislike({ lang: code, scope: 'lang' })
      setLangBans((list) => [...list, code])
      setNote(label + ' реже в волне')
    }
  }

  /** «Не сейчас»: скрыть трек (или всего артиста) из волны на 30 дней. */
  async function snoozeItem(item: PickItem, artistScope = false) {
    const artist = String(item.artist || '').trim()
    const title = String(item.title || '').trim()
    if (!artist || (!artistScope && !title)) return
    const ok = await hubSnooze(artistScope ? { artist, artistScope: true } : { artist, title })
    if (!ok) { setNote('Не удалось скрыть — хаб не отвечает'); return }
    const sameArtist = artistScope && current && artistNames(current.artist || '').some((n) => n.toLowerCase() === artist.toLowerCase())
    if ((!artistScope && current && aiKeyOf(current.artist, current.title) === aiKeyOf(artist, title)) || sameArtist) next()
    setNote(artistScope ? artist + ' скрыт из волны на 30 дней' : '«' + title + '» не появится в волне 30 дней')
  }

  /** «Реже / чаще этот артист»: мягкая настройка волны, обратимая в один клик. */
  async function tuneArtist(artist: string, action: 'less' | 'more' | 'clear') {
    const name = String(artist || '').trim()
    if (!name) return
    const ok = await hubSetArtistTuning(name, action)
    if (!ok) { setNote('Не удалось сохранить настройку — хаб не отвечает'); return }
    setNote(action === 'less' ? name + ' будет реже в волне' : action === 'more' ? name + ' будет чаще в волне' : 'Настройка для ' + name + ' сброшена')
  }

  async function loadSkips() {
    if (skipsBusy) return
    setSkipsBusy(true)
    try { setSkips(await hubSkipReport(12, 2)) } finally { setSkipsBusy(false) }
  }

  async function skipAction(row: SkipReportRow, action: 'snooze' | 'snooze-artist' | 'less' | 'dislike') {
    try {
      if (action === 'snooze' || action === 'snooze-artist') {
        const artistScope = action === 'snooze-artist'
        const ok = await hubSnooze(artistScope ? { artist: row.artist, artistScope: true } : { artist: row.artist, title: row.title })
        if (!ok) { setNote('Не удалось сохранить — хаб не отвечает'); return }
        if (current && (artistScope
          ? artistNames(current.artist || '').some((n) => n.toLowerCase() === row.artist.toLowerCase())
          : aiKeyOf(current.artist, current.title) === aiKeyOf(row.artist, row.title))) next()
        setNote(artistScope ? row.artist + ' скрыт из волны на 30 дней' : '«' + row.title + '» не появится в волне 30 дней')
      } else if (action === 'less') {
        const ok = await hubSetArtistTuning(row.artist, 'less')
        if (!ok) { setNote('Не удалось сохранить — хаб не отвечает'); return }
        setNote(row.artist + ' будет реже в волне')
      } else {
        await hubDislike({ artist: row.artist, title: row.title })
        if (current && aiKeyOf(current.artist, current.title) === aiKeyOf(row.artist, row.title)) next()
        setNote('«' + row.title + '» больше не будем предлагать')
      }
      setSkips((prev) => prev ? prev.filter((x) => x.key !== row.key) : prev)
    } catch (e) { setNote(String((e as any)?.message || e)) }
  }

  async function loadExternal() {
    const s = await hubExternalSources()
    setExtState(s)
    setExtUser(s.listenbrainzUser || '')
    setExtLbToken('')
    setExtLastfm('')
  }

  async function saveExternal() {
    if (extBusy) return
    setExtBusy(true)
    try {
      const patch: { listenbrainzUser?: string; listenbrainzToken?: string; lastfmApiKey?: string } = { listenbrainzUser: extUser.trim() }
      if (extLbToken.trim()) patch.listenbrainzToken = extLbToken.trim()
      if (extLastfm.trim()) patch.lastfmApiKey = extLastfm.trim()
      const s = await hubSaveExternalSources(patch)
      setExtState(s)
      setExtLbToken('')
      setExtLastfm('')
      setNote('Источники рекомендаций сохранены')
    } catch (e) { setNote('Не удалось сохранить: ' + String((e as any)?.message || e)) } finally { setExtBusy(false) }
  }

  async function clearExternalKeys() {
    if (extBusy) return
    setExtBusy(true)
    try {
      const s = await hubSaveExternalSources({ listenbrainzToken: '', lastfmApiKey: '' })
      setExtState(s)
      setExtLbToken('')
      setExtLastfm('')
      setNote('Ключи внешних источников удалены')
    } catch (e) { setNote(String((e as any)?.message || e)) } finally { setExtBusy(false) }
  }


  // --- search ---
  async function runSearch(value = searchValue) {
    const q = value.trim()
    if (!q) return
    rememberSearch(q)
    const rid = ++searchReqRef.current
    closeSuggestions(); setSubmitted(q); setResults([]); setSongOpen(null); setTab('search'); setNote('ищу…')
    // Три состояния вместо одного: ищем / пусто / сбой. Раньше сбой
    // выглядел как «ничего не найдено» — и человек считал, что не так назвал трек.
    setSearchBusy(true); setSearchErr(''); setSearched(true)
    const themed = offline ? undefined : thematicSongs(q,nativeCatalog)
    let popular:HubMedia[]=[]
    let ordinary:HubMedia[]=[]
    const publish=(rows:HubMedia[])=>{
      ordinary=rows
      setResults(songsOnly([...popular,...rows], q))
    }
    void themed?.then(rows=>{
      if(rid!==searchReqRef.current)return
      popular=rows.filter(r=>!hideAi || !isAiItem(hubToItem(r)))
      publish(ordinary)
    })
    try {
      // Локальную библиотеку и каталог спрашиваем параллельно и показываем сразу,
      // не дожидаясь перебора альтернатив и медленного поиска по YouTube.
      const localP = searchSongsDeep(q).catch(() => [])
      const catalogP = hubSearch(q, (rows) => {
        if (rid !== searchReqRef.current) return
        // Префиксный результат показываем сразу, пока полный поиск ещё идёт.
        setResults(songsOnly([...popular, ...rows], q))
        setNote('Найдено треков: ' + rows.length)
      })
      void catalogP.catch(() => {})
      const local = await localP
      if (rid !== searchReqRef.current) return
      const localItems = local.map((s) => ({
        id: 's:' + s.id,
        title: s.title || '',
        artist: s.artist || '',
        duration: s.duration,
        songId: s.id,
        cover: s.coverArt ? coverUrl(s.coverArt) : '',
        source: 'local',
      }))
      if (localItems.length || offlineRef.current) publish(rankSearch(q, localItems))
      if (offlineRef.current) {
        setNote('В библиотеке: ' + localItems.length)
        setSearchBusy(false)
        return
      }
      if (localItems.length) setNote('в библиотеке: ' + localItems.length + ' — подтягиваю каталог…')
      let fast = await catalogP
      if (rid !== searchReqRef.current) return
      // Локальное не затираем: каталожные записи того же трека без songId только
      // мешают — человек кликнет «не в библиотеке» вместо своего файла.
      const mergeCatalog = (rows: HubMedia[]) => {
        const compatible = localItems.filter(x => {
          const matches = rows.filter(y=>y.duration && searchKey(y.artist,y.title)===searchKey(x.artist,x.title))
          return !matches.length || matches.some(y=>sameLength(x.duration,y.duration))
        })
        const localKeys = new Set(compatible.map(x => searchKey(x.artist, x.title)))
        const fastClean = rows.filter(x => !localKeys.has(searchKey(x.artist, x.title)))
        const meta = new Map(rows.map(row => [searchKey(row.artist, row.title), row]))
        const library = compatible.map(row => {
          const info = meta.get(searchKey(row.artist, row.title))
          return { ...row, popularity: info?.popularity, artistPhoto: info?.artistPhoto }
        })
        return { merged: rankSearch(q, [...library, ...fastClean]), localKeys, fastClean }
      }
      let m = mergeCatalog(fast)
      publish(m.merged)
      setNote('Найдено треков: ' + m.merged.length)
      setSearchBusy(false)
      if (![...localItems, ...fast].some(row => matchesQuery(q, row))) {
        const extra = await Promise.all(alternatives(q).map(async v => {
          const rows = await hubSuggest(v).catch(() => [])
          return rows.filter(row => matchesQuery(v, row))
        }))
        if (rid !== searchReqRef.current) return
        if (extra.some(list => list.length)) {
          fast = [...new Map([...extra.flat(), ...fast].map(row => [row.id, row])).values()]
          m = mergeCatalog(fast)
          publish(m.merged)
        }
      }
      if (themed) { await themed; if (rid === searchReqRef.current) setNote(''); return }
      // YouTube нужен только когда каталог не дал точного названия (проверка по тексту
      // песни через phraseResults) или мало результатов. Идёт фоном и не держит индикатор.
      const base = m.merged
      const needExact = !base.slice(0, 3).some(row => normWords(row.title) === normWords(q) && !row.id.startsWith('yt:'))
      const slow = await hubSearchYT(q).catch(()=>[])
      if (rid !== searchReqRef.current) return
      const videos = slow.filter(x => !m.localKeys.has(searchKey(x.artist, x.title)) && !m.fastClean.some(y => y.id === x.id))
      // Сортируем каталог, YouTube и SoundCloud вместе: полный источник
      // побеждает дубль из каталога с тем же исполнителем и названием.
      const ranked = rankSearch(q, [...base, ...videos])
      setResults(ranked)
      setNote('Найдено треков: ' + ranked.length)
      const active = () => rid === searchReqRef.current
      if (needExact) {
        void phraseResults(q, ranked, videos, async (artist, title) => {
          if ('__TAURI_INTERNALS__' in window) return nativeCatalog({ name: artist, section: 'lyrics', title, artist: null, offset: 0 })
          const params = new URLSearchParams({ artist_name: artist, track_name: title })
          const response = await fetch('https://lrclib.net/api/search?' + params, { signal: AbortSignal.timeout(6000) })
          return response.json()
        }, active).then(found => {
          if (!active() || !found.length) return
          // Подтверждённая по тексту песня не должна запускать исходный ролик.
          const first = found.map(row => row.id.startsWith('yt:')
            ? {id:'lyrics:'+row.id.slice(3),artist:row.artist,title:row.title,lyricMatch:true}
            : { ...row, lyricMatch: true })
          setResults(songsOnly([...first, ...ranked.filter(row => !found.some(hit => hit.id === row.id))], q))
        })
      }
    } catch (e: any) {
      if (rid !== searchReqRef.current) return
      const msg = String((e && e.message) || e)
      setSearchErr(msg)
      setNote(msg)
    } finally { if (rid === searchReqRef.current) setSearchBusy(false) }
  }

  function askDeleteDownloaded(sid: string, title: string) {
    setCtxMenu(null)
    setAsk({
      text: 'Удалить «' + (title || 'этот трек') + '» с диска?',
      hint: 'Файл пропадёт из библиотеки. Отменить это будет нельзя.',
      ok: 'Удалить',
      run: async () => {
        const gone = await deleteLocalFile(sid)
        if (!gone) { setNote('Не удалось удалить'); return }
        setLib(prev => prev.filter(s => s.id !== sid))
        setNote('Файл удалён')
        // Navidrome сканирует папку асинхронно: ждём, пока запись реально исчезнет,
        // иначе следующий getAllSongs вернёт удалённый трек и метку «Скачано».
        let all = await getAllSongs().catch(() => null)
        if (all) setLib(all)
        for (let i = 0; i < 6 && (!all || all.some(s => s.id === sid)); i++) {
          await new Promise(r => window.setTimeout(r, 700))
          all = await getAllSongs().catch(() => null)
          if (all) setLib(all)
        }
      },
    })
  }


  async function download(h: HubMedia) {
    if (!requireNetwork()) return
    const already = downloadedForItem(lib, { title: h.title || '', artist: h.artist || '', key: String(h.id || ''), mediaId: String(h.id || ''), songId: h.songId })
    if (already) { setNote('«' + (h.title || '') + '» уже в библиотеке — скачано'); return }
    const id = String(h.id)
    const beforeIds = new Set(lib.map(s => s.id))
    setDl((d) => [...d.filter((x) => x.id !== id), { id, title: h.title || '', artist: h.artist || '', pct: 0, status: 'running', item: h }])
    setDlOpen(true)
    try {
      const jobId = await hubDownload(h)
      // Пропуски считаем: хаб выкидывает задачи через 10 минут (JOB_TTL), и без
      // счётчика опрос крутился до конца сессии каждые 1.2 с.
      let miss = 0
      const timer = setInterval(async () => {
        const j = (await hubJobs()).find((x) => x.id === jobId)
        if (!j) { miss += 1; if (miss >= 5) clearInterval(timer); return }
        miss = 0
        setDl((d) => d.map((x) => (x.id === id ? { ...x, pct: j.progress ?? (j.status === 'done' ? 100 : x.pct), status: j.status, error: j.status === 'error' ? (j.log || 'не удалось скачать') : undefined } : x)))
        if (j.status === 'done' || j.status === 'error') {
          clearInterval(timer)
          if (j.status === 'done') {
            setNote('Скачано: ' + h.artist + ' — ' + h.title + ' · обновляю библиотеку…')
            // Хаб уже дождался скана, но на медленном диске индекс мог обновиться
            // позже. Повторяем загрузку библиотеки И альбомов, пока трек не появится.
            let found = false
            for (let i = 0; i < 25; i++) {
              const all = await loadLibrary().catch(() => null)
              if (all && (downloadedForItem(all, { title: h.title || '', artist: h.artist || '', key: id, mediaId: id }) || all.some(s => !beforeIds.has(s.id)))) { found = true; break }
              if (i < 24) await new Promise(r => window.setTimeout(r, 900))
            }
            setNote(found ? 'Скачано и добавлено в библиотеку: ' + h.artist + ' — ' + h.title : 'Скачано: ' + h.artist + ' — ' + h.title + ' · библиотека обновится при следующем открытии')
          }
          else setNote(j.log)
        }
      }, 1200)
    } catch (e) {
      const msg = String((e as Error)?.message || e)
      setDl((d) => d.map((x) => (x.id === id ? { ...x, status: 'error', error: msg } : x)))
      setNote(String(e))
    }
  }
  const dlActive = dl.filter((x) => x.status === 'running').length

  // --- playlists ---
  async function openPlaylist(p: Playlist) {
    setPlOpen(p); setTab('playlists'); setPlQuery(''); setSongOpen(null)
    // Старый список чистим до запроса: иначе при открытии нового плейлиста
    // секунду висят треки предыдущего.
    setPlSongs([])
    try { setPlSongs(await playlistSongs(p.id)) } catch (e) { setNote(String(e)) }
  }
  function newPlaylist(item?: PickItem) {
    const target = item && typeof item.title === 'string' ? item : undefined
    setAskInput({
      title: 'Новый плейлист',
      value: '',
      placeholder: 'Например, «Ночная дорога»',
      ok: 'Создать',
      run: async (v) => {
        const name = v.trim()
        if (!name) return
        try {
          const res: any = await createPlaylist(name)
          const list = await playlists()
          setPls(list)
          setNote('Плейлист «' + name + '» создан')
          const createdId = res?.playlist?.id || res?.id
          const created = list.find((p) => (createdId && p.id === createdId) || p.name === name)
          if (target && created) await addToChosen(created, target)
        } catch (e) { setNote(String(e)) }
      },
    })
  }

  /** Переименование своим полем: window.prompt выбивался из темы. */
  function renamePlaylistAsk(p: Playlist) {
    setAskInput({
      title: 'Название плейлиста',
      hint: 'Enter — сохранить, Esc — отмена',
      value: p.name,
      ok: 'Сохранить',
      run: async (v) => {
        const name = v.trim()
        if (!name || name === p.name) return
        try {
          await renamePlaylist(p.id, name)
          setPls(await playlists())
          setPlOpen((cur) => (cur && cur.id === p.id ? { ...cur, name } : cur))
          setNote('Плейлист переименован')
        } catch (e) { setNote(String(e)) }
      },
    })
  }

  /** Своя обложка плейлиста — тем же полем, без системного prompt. */
  function playlistCoverAsk(p: Playlist) {
    setAskInput({
      title: 'Своя обложка',
      hint: 'Ссылка на картинку. Пусто — вернуть автоматическую (последний трек)',
      value: '',
      placeholder: 'https://…',
      ok: 'Сохранить',
      run: async (v) => {
        try {
          await setPlaylistCover(p.id, v.trim())
          setCoverVer((x) => x + 1)
          setNote(v.trim() ? 'Обложка обновлена' : 'Вернул автоматическую обложку')
        } catch (e) { setNote(String(e)) }
      },
    })
  }

  /** Играть плейлист прямо с карточки, не открывая его. */
  async function playPlaylist(p: Playlist) {
    const request = beginQueueRequest()
    try {
      const items = (await playlistSongs(p.id)).map(playlistItem)
      if (request !== stationRequest.current) return
      if (!items.length) { setNote('В плейлисте пока нет треков'); return }
      playItem(items, 0, {label:"Плейлист · " + p.name})
    } catch (e) { if (request === stationRequest.current) setNote(String(e)) }
  }

  /**
   * Умное перемешивание открытого плейлиста: свои треки тасуются, а между
   * ними встают рекомендации по звучанию плейлиста (хаб — /wave-playlist).
   */
  async function smartShufflePlaylist() {
    if (!plOpen || smartBusy) return
    if (!plItems.length) { setNote('В плейлисте пока нет треков'); return }
    setSmartBusy(true)
    try {
      const recs = await hubWavePlaylist(plOpen.id, 24)
      const recItems = recs.map((h) => hubToItem(h))
      const { queue: mixed, added } = smartShuffleQueue(plItems, recItems, { every: 2, maxRecs: 12 })
      playItem(mixed, 0, { label: 'Плейлист · ' + plOpen.name + (added ? ' · умное перемешивание' : '') })
      setNote(added
        ? 'Умное перемешивание: ' + added + ' ' + plural(added, 'совет', 'совета', 'советов') + ' между твоими треками'
        : 'Похожих треков не нашлось — просто перемешал плейлист')
    } catch (e) { setNote(String((e as any)?.message || e)) } finally { setSmartBusy(false) }
  }

  async function playAlbum(id: string, shuffle = false, albumName?:string) {
    const request = beginQueueRequest()
    try {
      const items = (await albumTracks(id)).map(songToItem)
      if (request !== stationRequest.current) return
      if (shuffle) {
        for (let k = items.length - 1; k > 0; k--) {
          const j = Math.floor(Math.random() * (k + 1))
          ;[items[k], items[j]] = [items[j], items[k]]
        }
      }
      playItem(items, 0, {label:"Альбом · " + (albumName || id)})
    } catch (e) { if (request === stationRequest.current) setNote(String(e)) }
  }


  async function openSong(artist: string, title: string, cover?: string, songId?: string) {
    if (!title) return
    const request = ++versionRequest.current
    setSongOpen({ artist, title, cover, songId })
    setVerFilter('all')
    setVersions([])
    setVerBusy(true)
    try { contentRef.current?.scrollTo({ top: 0 }) } catch { /* ignore */ }
    const base = baseTitle(title) || title
    const want = normWords(base)
    const seen = new Map<string, Item>()
    const put = (it: Item) => {
      if (!it.title || seen.has(it.key)) return
      const t = normWords(baseTitle(it.title))
      if (!t) return
      const short = t.length <= want.length ? t : want
      const long = t.length <= want.length ? want : t
      const covers = long.includes(short) && short.length >= long.length * 0.6
      if (t !== want && !covers) return
      seen.set(it.key, it)
    }
    try {
      for (const s of lib) put(songToItem(s))
      if (!offlineRef.current) try {
        const [cat, yt] = await Promise.all([hubSearch((base + ' ' + (artist || '')).trim()).catch(() => []), hubSearchYT(base).catch(() => [])])
        for (const h of [...cat, ...yt]) put(hubToItem(h))
      } catch { /* источники не ответили — покажем хотя бы библиотеку */ }
      const rows = [...seen.values()]
      if (request === versionRequest.current) setVersions(rows)
    } finally {
      if (request === versionRequest.current) setVerBusy(false)
    }
  }

  /** Весь плейлист сразу после текущего трека или в конец очереди.
   *  Треки тянем по id: меню плейлиста открывается и с карточки в списке,
   *  где plItems относится к другому (или вовсе не открытому) плейлисту. */
  async function enqueuePlaylist(mode: 'next' | 'end', pl?: Playlist) {
    const rows = pl
      ? (await playlistSongs(pl.id).catch(() => [] as Song[])).map(playlistItem)
      : plItems.slice()
    const items = offlineRef.current ? rows.filter(item => !!item.songId) : rows
    if (!items.length) { setNote(rows.length ? 'В плейлисте нет скачанных треков' : 'В плейлисте пока нет треков'); return }
    if (mode === 'end') {
      setQueue((q) => [...q, ...items])
      setNote(items.length + ' ' + plural(items.length, 'трек', 'трека', 'треков') + ' в конце очереди')
      return
    }
    const result = insertNext(queueRef.current, idxRef.current, items)
    setQueue(result.queue)
    setIdx(result.idx)
    setNote('Плейлист играет следующим')
  }

  /** Скопировать треки одного плейлиста в другой (не перенос, копия). */
  async function copyPlaylistTo(from: Playlist, to: Playlist) {
    const songs = await playlistSongs(from.id).catch(() => [] as Song[])
    if (!songs.length) { setNote('Копировать нечего'); return }
    setNote('Копирую ' + songs.length + ' ' + plural(songs.length, 'трек', 'трека', 'треков') + ' в «' + to.name + '»…')
    const target = (await playlistSongs(to.id).catch(() => [] as Song[])).slice()
    let ok = 0, skipped = 0, failed = 0
    for (const s of songs) {
      // Уже лежащее в целевом плейлисте не добавляем повторно.
      if (findExistingTrack(target, { id: s.id, artist: s.artist, title: s.title })) { skipped++; continue }
      try {
        if (String(s.id || '').startsWith('cat:')) {
          await addCatalogToPlaylist(to.id, {
            id: String(s.id).slice(4), artist: s.artist, title: s.title, album: s.album,
            cover: s.cover, preview: s.preview, duration: s.duration,
            ...(s.scUrl ? { scUrl: s.scUrl } : {}),
            ...(s.ymId ? { ymId: s.ymId } : {}),
            ...(s.source ? { source: s.source } : {}),
          }, to.name)
        } else {
          const r = await addToPlaylist(to.id, s.id)
          if ((r as { duplicate?: boolean } | undefined)?.duplicate) { skipped++; target.push(s); continue }
        }
        ok++
        target.push(s)
      } catch { failed++ /* один трек не влез — остальные всё равно копируем */ }
    }
    setPls(await playlists().catch(() => pls))
    setNote('Скопировано ' + ok + ' из ' + songs.length + (skipped ? ', уже было ' + skipped : '') + (failed ? ', не удалось ' + failed : '') + ' в «' + to.name + '»')
  }

  /** «Моя волна по плейлисту»: хаб усредняет векторы треков. */
  async function waveByPlaylist(p: Playlist) {
    if (!requireNetwork()) return
    setWaveLoading(true)
    setNote('Собираю волну по плейлисту…')
    try {
      const request = ++stationRequest.current
      stationStart.current?.abort()
      const r = await hubWavePlaylist(p.id, 24)
      if (request !== stationRequest.current) return
      if (!r.length) { setNote('Не хватило данных: у треков плейлиста нет векторов'); return }
      // Затравка нужна и здесь: иначе снять волну по плейлисту можно было только
      // полной пересборкой, а откуда она взялась — нигде не видно.
      setWaveDegraded(null)
      setWaveSeed({
        kind: 'playlist',
        artist: '',
        title: p.name,
        cover: 'http://127.0.0.1:4540/playlist-cover?id=' + encodeURIComponent(p.id),
        playlistId: p.id,
      })
      waveDeadRef.current = false
      setStationMode(true)
      setQueue(r.map(hubToItem)); setIdx(0); setPlaying(true); setTab('wave'); setSongOpen(null)
      // Тост не нужен: источник волны уже виден в кикере и в затравке рядом с кнопкой.
      setNote('')
    } catch { setNote('Не получилось собрать волну по плейлисту') } finally { setWaveLoading(false) }
  }

  /** Перестановка треков: порядок хранит хаб, Subsonic так не умеет. */
  function reorderPl(fromKey: string, toKey: string) {
    if (!plOpen || fromKey === toKey) return
    const items = plItems.slice()
    const from = items.findIndex((x) => x.key === fromKey)
    const to = items.findIndex((x) => x.key === toKey)
    if (from < 0 || to < 0) return
    const [moved] = items.splice(from, 1)
    items.splice(to, 0, moved)
    const byKey = new Map(plSongs.map((s) => [songToItem(s).key, s]))
    const next = items.map((x) => byKey.get(x.key)).filter((s): s is Song => Boolean(s))
    // Скрытые ИИ-треки не теряем — они уезжают в хвост.
    const shown = new Set(items.map((x) => x.key))
    for (const s of plSongs) if (!shown.has(songToItem(s).key)) next.push(s)
    setPlSongs(next)
    setCoverVer(v => v + 1)
    // Локальные треки Navidrome адресуются в порядке как «s:<id>», каталожные — как есть.
    const order = next.map((s) => { const id = String(s.id); return id.startsWith('cat:') ? id : 's:' + id })
    void setPlaylistOrder(plOpen.id, order, plOpen.name).catch((e) => setNote(String(e)))
  }
  const plAddLocks = useRef(new Set<string>())
  async function addTo(p: Playlist, song: Song) {
    const pairKey = song.artist?.trim() && song.title?.trim() ? plTrackKey(song.artist, song.title) : ''
    const lock = p.id + '\u0002' + (pairKey || String(song.id))
    if (plAddLocks.current.has(lock)) return
    plAddLocks.current.add(lock)
    try {
      const existing = await playlistSongs(p.id).catch(() => null as Song[] | null)
      if (existing && findExistingTrack(existing, { id: song.id, artist: song.artist, title: song.title })) {
        setNote('«' + (song.title || 'Трек') + '» уже есть в «' + p.name + '»')
        return
      }
      // Чисто каталожный плейлист сам кладёт новый трек в начало (хаб).
      // В плейлистах Navidrome порядок задаём оверлеем — иначе новый трек
      // окажется после всех остальных.
      const useOrderOverlay = p.source !== 'catalog'
      if (String(song.id || '').startsWith('cat:')) {
        // Каталожный трек: сохраняем ссылку, ничего не качаем.
        await addCatalogToPlaylist(p.id, {
          id: String(song.id).slice(4),
          artist: song.artist,
          title: song.title,
          album: song.album,
          cover: song.cover,
          preview: song.preview,
          duration: song.duration,
          ...(song.scUrl ? { scUrl: song.scUrl } : {}),
          ...(song.ymId ? { ymId: song.ymId } : {}),
          ...(song.source ? { source: song.source } : {}),
        }, p.name)
      } else {
        // Локальный трек (из библиотеки Navidrome) в каталожном плейлисте хранится
        // ссылкой local:<songId>: такого плейлиста в Navidrome нет, updatePlaylist
        // отвечал «data not found». Пишем туда же, где живут остальные треки.
        const addLocalRef = () => addCatalogToPlaylist(p.id, {
          id: 'local:' + String(song.id),
          artist: song.artist,
          title: song.title,
          album: song.album,
          cover: song.cover,
          preview: song.preview,
          duration: song.duration,
          source: 'local',
        }, p.name)
        if (p.source === 'catalog') {
          await addLocalRef()
        } else {
          try {
            const r = await addToPlaylist(p.id, song.id)
            if ((r as { duplicate?: boolean } | undefined)?.duplicate) {
              setNote('«' + (song.title || 'Трек') + '» уже есть в «' + p.name + '»')
              return
            }
          } catch (e) {
            if (!/data not found/i.test(String(e))) throw e
            await addLocalRef()
          }
        }
      }
      // Проверяем, что трек действительно появился: при сбое хаба/поиска
      // раньше показывался успех, хотя в плейлисте ничего не было.
      const fresh = await playlistSongs(p.id).catch(() => [] as Song[])
      const added = findExistingTrack(fresh, { id: song.id, artist: song.artist, title: song.title })
      if (!added) {
        setNote('Не удалось добавить «' + (song.title || 'трек') + '» в «' + p.name + '»')
        return
      }
      // Локальный плейлист Navidrome сам дописывает трек в конец — задаём
      // порядок оверлеем: добавленный первым, остальные как были.
      let shown = fresh
      if (useOrderOverlay) {
        const orderKey = (s: Song) => {
          const id = String(s.id)
          return id.startsWith('cat:') ? id : 's:' + id
        }
        const rest = fresh.filter((s) => s !== added)
        await setPlaylistOrder(p.id, [orderKey(added), ...rest.map(orderKey)], p.name).catch(() => {})
        shown = [added, ...rest]
      }
      setCoverVer(v => v + 1)
      if (plOpen?.id === p.id) setPlSongs(shown)
      setNote('«' + (song.title || 'трек') + '» → ' + p.name)
    } catch (e) { setNote(String(e)) } finally { plAddLocks.current.delete(lock) }
  }

  /** Добавить в плейлист: локальный — сразу, онлайн/каталожный — ссылкой, без скачивания. */
  async function addToChosen(p: Playlist, item: PickItem) {
    setPlPick(null)
    if (item.songId) {
      await addTo(p, { id: item.songId, title: item.title, artist: item.artist, album: item.album, cover: item.cover, preview: item.preview, duration: item.duration } as Song)
      return
    }
    let key = String(item.key || item.mediaId || '')
    if (!key) { setNote('Нельзя добавить в плейлист: нет ссылки на трек'); return }
    if (key.startsWith('online:') && item.ymId) key = 'ym:' + item.ymId
    // Любой онлайн-трек (YouTube, SoundCloud, Яндекс, Deezer/iTunes) кладём
    // ссылкой в каталожную часть плейлиста. Скачивание — только отдельной
    // кнопкой «Скачать в библиотеку».
    const refKey = key.startsWith('cat:') ? key : 'cat:' + key
    await addTo(p, {
      id: refKey,
      artist: item.artist,
      title: item.title,
      album: item.album,
      cover: item.cover,
      preview: item.preview,
      duration: item.duration,
      ...(item.scUrl || item.url ? { scUrl: item.scUrl || item.url } : {}),
      ...(item.ymId ? { ymId: item.ymId } : {}),
      ...(item.source ? { source: item.source } : {}),
    } as Song)
  }

  async function removeExistingFromPlaylist(p: Playlist, existing: Song) {
    const id = String(existing.id || '')
    if (id.startsWith('cat:')) {
      await removeCatalogFromPlaylist(p.id, id.slice(4))
      return
    }
    try {
      await removeSongFromPlaylist(p.id, id)
    } catch (e) {
      // Плейлиста нет в Navidrome: локальная ссылка могла быть записана в каталог.
      await removeCatalogFromPlaylist(p.id, 'local:' + id).catch(() => { throw e })
    }
  }

  /** Повторный клик по плейлисту, где трек уже есть, убирает его оттуда. */
  async function toggleInPlaylist(p: Playlist, item: PickItem) {
    setPlPick(null)
    const seq = ++plPickSeq.current
    const candidate = { id: item.songId || item.key || item.mediaId || '', artist: item.artist, title: item.title }
    try {
      const songs = await playlistSongs(p.id)
      const existing = findExistingTrack(songs, candidate)
      if (!existing) { await addToChosen(p, item); return }
      await removeExistingFromPlaylist(p, existing)
      setCoverVer(v => v + 1)
      if (plOpen?.id === p.id) setPlSongs(await playlistSongs(p.id).catch(() => [] as Song[]))
      setNote('«' + (item.title || 'Трек') + '» убран из «' + p.name + '»')
      void playlists().then(setPls).catch(() => {})
    } catch (e) {
      if (plPickSeq.current === seq) setNote(String(e))
    }
  }

  function openPick(item: PickItem, x: number, y: number) {
    setCtxMenu(null)
    setPlPickAt({ x, y })
    setPlPick(item)
    const seq = ++plPickSeq.current
    setPlPickIn(new Set())
    const candidate = { id: item.songId || item.key || item.mediaId || '', artist: item.artist, title: item.title }
    void Promise.all(pls.map(async (p) => {
      try { return findExistingTrack(await playlistSongs(p.id), candidate) ? p.id : '' } catch { return '' }
    })).then((ids) => {
      if (plPickSeq.current === seq) setPlPickIn(new Set(ids.filter(Boolean) as string[]))
    })
  }

  function openCtx(e: React.MouseEvent, item: PickItem, extra: Partial<CtxState> = {}) {
    e.preventDefault()
    e.stopPropagation()
    setPlPick(null)
    const trigger = e.currentTarget as HTMLElement
    if (trigger.tabIndex < 0 && !trigger.hasAttribute('tabindex')) trigger.tabIndex = -1
    setCtxMenu({ x: e.clientX, y: e.clientY, item, kind: 'track', trigger, ...extra })
  }
  /** Меню от кнопки «⋯»: позиция считается от её прямоугольника, а не от курсора. */
  function openCtxAt(el: HTMLElement | null, item: PickItem, extra: Partial<CtxState> = {}) {
    setPlPick(null)
    const r = el ? el.getBoundingClientRect() : null
    setCtxMenu({
      x: r ? r.right : 0,
      y: r ? r.top : 0,
      up: r ? r.top - 6 : 0,
      anchor: 'button',
      trigger: el ?? undefined,
      item,
      kind: 'track',
      ...extra,
    })
  }
  function likedItem(s:Song):Item {
    return s.id.startsWith('online:')
      ? { key: s.ytId ? 'yt:' + s.ytId : s.id, artist: s.artist || '', title: s.title, duration: s.duration,
          cover: coverMap[coverKeyOf(s.artist || '', s.title || '')] || likedCover(s), source: s.source, ymId: s.ymId, scUrl: s.scUrl }
      : { ...songToItem(s), cover: coverMap[coverKeyOf(s.artist || '', s.title || '')] || likedCover(s) }
  }
  function saveOnline(rows:Song[]){
    localStorage.setItem('mango.onlineLikes.v1',JSON.stringify(rows))
    setOnlineLikes(rows)
  }
  // Старые онлайн-лайки сохранялись без обложки. Один раз ищем её по паре
  // артист+название через хаб и записываем обратно, чтобы не искать каждый раз.
  const likedCoverTried = useRef(new Set<string>())
  useEffect(() => {
    // Ищем только тем, у кого нет обложки. ymId у новых лайков уже сохранён,
    // а YouTube/каталожным лайкам он не нужен — иначе каждый запуск слал бы
    // лишние поисковые запросы ради идентификатора, которого у них не бывает.
    const missing = onlineLikes.filter(s => !s.cover && !likedCoverTried.current.has(s.id))
    if (!missing.length) return
    const patch = (id: string, cover: string, ymId: string) => {
      if (!cover && !ymId) return
      setOnlineLikes(list => {
        const cur = list.find(x => x.id === id)
        if (!cur || (cur.cover || !cover) && (cur.ymId || !ymId)) return list
        const next = list.map(x => x.id === id
          ? { ...x, ...(x.cover || !cover ? {} : { cover }), ...(x.ymId || !ymId ? {} : { ymId }) }
          : x)
        try { localStorage.setItem('mango.onlineLikes.v1', JSON.stringify(next)) } catch { /* нет хранилища — не беда */ }
        return next
      })
    }
    const exact = (h: { artist?: string; title?: string }, nArtist: string, nTitle: string) =>
      normWords(h.artist || '') === nArtist && normWords(h.title || '') === nTitle
    // Сначала история: в ней уже есть и обложка, и ymId прослушанного трека —
    // это работает даже без сети. Поиск через хаб нужен только для старых
    // записей, которых в локальной истории не осталось.
    for (const s of missing) {
      const nArtist = normWords(s.artist || ''), nTitle = normWords(s.title)
      const h = hist.find(x => x.cover && exact(x, nArtist, nTitle))
      if (!h) continue
      likedCoverTried.current.add(s.id)
      patch(s.id, artUrl(h.cover), String(h.ymId || '').match(/^\d{1,20}/)?.[0] || '')
    }
    const needSearch = missing.filter(s => !likedCoverTried.current.has(s.id))
    if (hubOk !== true || !needSearch.length) return
    let active = true
    void (async () => {
      for (const s of needSearch.slice(0, 5)) {
        likedCoverTried.current.add(s.id)
        try {
          const rows = await hubSearch([s.artist, s.title].filter(Boolean).join(' '))
          if (!active) return
          const nArtist = normWords(s.artist || ''), nTitle = normWords(s.title)
          const matches = (h: HubMedia) => normWords(h.artist) === nArtist && normWords(h.title) === nTitle
          // Предпочитаем Яндекс: его id позволяет играть лайкнутый трек напрямую.
          const hit = rows.find(h => /^(?:cat:)?ym:/.test(String(h.id || '')) && matches(h)) || rows.find(matches)
          const cover = hit?.cover ? artUrl(hit.cover) : ''
          const ymId = String(hit?.id || '').match(/^(?:cat:)?ym:(\d+)/)?.[1]
          patch(s.id, cover, ymId || '')
        } catch { /* офлайн или хаб не ответил — попробуем в следующий раз */ }
      }
    })()
    return () => { active = false }
  }, [hist, hubOk, onlineLikes])
  const likeSentRef = useRef(new Map<string, number>())
  const likeProbe = useRef<Item | null>(null)
  const likeProbePending = useRef(false)
  async function suggestAfterLike(s: Song, saved: Promise<boolean>) {
    const before = queueRef.current
    const source = before[idx]
    if (!source || !waveQueue || offlineRef.current || shuffleOn || repeat !== 'off' || topUpRef.current ||
      aiKeyOf(s.artist, s.title) !== aiKeyOf(source.artist, source.title) ||
      !canRefresh(before, idx, stationItems.current, waveScope, !!waveSeed) || before.length <= idx + 2 ||
      likeProbePending.current || (likeProbe.current && before.indexOf(likeProbe.current) >= idx)) return
    const generation = stationRequest.current
    const epoch = tailEpoch.current
    const stillCurrent = () => generation === stationRequest.current && epoch === tailEpoch.current &&
      queueRef.current === before && !offlineRef.current && !topUpRef.current
    likeProbePending.current = true
    try {
      if (!await saved || !stillCurrent()) return
      const exclude = before.slice(-200).map(x => (x.artist || '') + '|' + (x.title || ''))
      const rows = await hubWaveSeed(source.artist || '', source.title || '', 6, 'all', novelty, source.scUrl, exclude, waveSaltRef.current)
      if (!stillCurrent()) return
      const probe = rows.map(hubToItem).find(x => !coolingDown(x) && !(hideAi && isAiItem(x)) &&
        !before.some(y => y.key === x.key || aiKeyOf(y.artist, y.title) === aiKeyOf(x.artist, x.title)))
      if (!probe) return
      likeProbe.current = probe
      stationItems.current.add(probe)
      setQueue(q => q === before ? [...q.slice(0, idx + 3), probe, ...q.slice(idx + 3)] : q)
    } finally { likeProbePending.current = false }
  }
  function notifyTasteLike(s: Song, v: boolean) {
    if (!v) return
    const k = ((s.artist || '') + '|' + (s.title || '')).trim().toLowerCase()
    const now = Date.now()
    const last = likeSentRef.current.get(k) || 0
    if (now - last < 10 * 60 * 1000) return
    likeSentRef.current.set(k, now)
    const saved = hubListen({
      type: 'like',
      ...tasteLikePayload(s),
      artist: s.artist || '',
      title: s.title,
      pos: 0,
      dur: s.duration || 0,
    }).catch(() => false)
    void suggestAfterLike(s, saved).catch(() => {})
  }
  async function toggleStar(s: Song) {
    const v = !stars[s.id]
    const key = onlineId(s)
    if(pendingLikes.current.has(key))return
    if(s.id.startsWith('online:')) {
      try { saveOnline(v ? [s,...onlineLikes.filter(x=>x.id!==key)] : onlineLikes.filter(x=>x.id!==key)); notifyTasteLike(s, v) }
      catch {setNote('Не удалось сохранить избранное на устройстве')}
      return
    }
    pendingLikes.current.add(key)
    // «Мне нравится» держит свой список: без синхронной правки лайкнутый трек
    // появлялся там только после перезагрузки библиотеки, а снятый — не исчезал.
    setLikedList((list) => (v
      ? (list.some((x) => x.id === s.id) ? list : [s, ...list])
      : list.filter((x) => x.id !== s.id)))
    try { await setStar(s.id, v); notifyTasteLike(s, v) } catch {
      setNote('Navidrome не сохранил изменение избранного')
      setLikedList((list) => (v
        ? list.filter((x) => x.id !== s.id)
        : (list.some((x) => x.id === s.id) ? list : [s, ...list])))
    } finally {pendingLikes.current.delete(key)}
  }

  // --- import ---
  const plOpenIdRef = useRef<string | undefined>(undefined)
  plOpenIdRef.current = plOpen?.id
  const refreshYmNow = useCallback((pid?: string) => {
    setCoverVer(v => v + 1)
    playlists().then(setPls).catch(() => setNote('Не удалось обновить плейлисты'))
    getAllSongs().then(s => { if (s.length) setLib(s) }).catch(() => setNote('Не удалось обновить библиотеку'))
    if (pid) playlistSongs(pid).then(rows => { if (plOpenIdRef.current === pid) setPlSongs(rows) }).catch(() => {})
  }, [])
  const refreshYm = useCallback(() => {
    const pid = plOpenIdRef.current
    refreshYmNow(pid)
    // Navidrome сканирует скачанные файлы асинхронно: перечитываем библиотеку и открытый плейлист ещё дважды.
    if (pid) {
      for (const ms of [2500, 7000]) {
        setTimeout(() => { if (plOpenIdRef.current === pid) refreshYmNow(pid) }, ms)
      }
    }
  }, [refreshYmNow])
  async function importFiles(files: FileList) {
    const AUDIO = /\.(mp3|flac|m4a|aac|ogg|opus|wav)$/i
    const ok = Array.from(files).filter((f) => /^audio\//.test(f.type) || AUDIO.test(f.name))
    if (!ok.length) { setNote('Это не аудио'); return }
    setNote('загружаю ' + ok.length + ' файлов…')
    for (const f of ok) {
      const dataUrl = await new Promise<string>((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsDataURL(f) })
      try { await saveAudioFile(f.name, dataUrl) } catch { /* skip */ }
    }
    await new Promise((r) => setTimeout(r, 2500))

    const target = pendingPl.current
    pendingPl.current = null
    const want = ok.map((f) => normName(f.name)).filter(Boolean)

    // Библиотека наполняется асинхронно: до ~8 с ждём, пока новые треки появятся в getAllSongs.
    let all: Song[] = []
    let found: Song[] = []
    for (let i = 0; i < 5; i++) {
      all = await getAllSongs().catch(() => [] as Song[])
      found = all.filter((s) => want.includes(normName(s.title || '')))
      if (found.length || !target) break
      if (i < 4) await new Promise((r) => setTimeout(r, 1500))
    }
    if (all.length) setLib(all)
    if (!target) { setNote('готово'); return }
    if (!found.length) { setNote('Файлы загружены в библиотеку, но совпадений по имени не нашлось — треки можно добавить в плейлист вручную'); return }
    let added = 0
    for (const s of found) {
      try { await addToPlaylist(target, s.id); added++ } catch { /* skip */ }
    }
    setCoverVer(v => v + 1)
    try { setPlSongs(await playlistSongs(target)) } catch { /* skip */ }
    try { setPls(await playlists()) } catch { /* skip */ }
    setNote(added ? 'В плейлист добавлено: ' + added + ' из ' + ok.length : 'Не удалось добавить файлы в плейлист')
  }

  // --- stations ---
  const {moods,genres,acts} = useMemo(() => {
    // Hub uses mood:N for audio clusters labelled by their dominant genres.
    const profiles = stations.filter(s=>s.kind==='activity')
    const moods = profiles.filter(s=>/^(Спокойное|Тяжёлое|Мечтательное|Лёгкая грусть|Романтика|Радость|Ностальгия|Вдохновение)$/i.test(s.name))
      .map(s=>({...s,name:s.name==='Спокойное'?'Умиротворение':s.name==='Тяжёлое'?'Мощь и драйв':s.name}))
    const genres = stations.filter(s=>s.kind==='genre')
    for(const s of profiles.filter(s=>s.name==='Рэп'))if(!genres.some(g=>/rap|рэп/i.test(g.name)))genres.push(s)
    const acts = profiles.filter(s=>!moods.some(m=>m.id===s.id) && s.name!=='Рэп')
    const named = stations.filter(s=>s.kind==='mood' && !/^(mood:\d+|local:)/.test(s.id))
    return {moods:[...moods,...named],genres,acts}
  },[stations])
  // Языковые станции: отдельная полка, потому что это не жанр и не настроение.
  const langs = useMemo(() => stations.filter((s) => s.kind === 'lang').slice(0, 6), [stations])
  // Эпохи: полка по десятилетиям выпуска. Хаб отдаёт только те десятилетия,
  // где год известен у достаточного числа треков — пустой «90-х» не бывает.
  const eras = useMemo(() => stations.filter((s) => s.kind === 'era').slice(0, 8), [stations])
  const stationRequest = useRef(0)
  const sourcePool=useRef<Item[]>([])
  useLayoutEffect(()=>{
    // История остаётся доступна для «Назад», но не для повтора при пустой выдаче волны.
    sourcePool.current=stationModeRef.current && !returningFromHistory.current ? queueRef.current.slice(-240) : []
    returningFromHistory.current=false
  },[waveSeed,stationModeRef.current])
  // Храним только ключи недавно подготовленных треков. Файлы остаются в кэше Hub.
  const recentReady = useRef(new Set<string>())
  const stationStart = useRef<AbortController | null>(null)
  useLayoutEffect(() => () => { stationStart.current?.abort() }, [playing, quality])

  async function firstReady(items: Item[], signal: AbortSignal) {
    const candidates = items.slice(0, 2)
    if (candidates.some(x => x.songId || x.scUrl || x.ymId || !x.artist || !x.title)) return
    const cached = items.slice(2, 8).find(x => !x.songId && !x.scUrl && !x.ymId && recentReady.current.has(quality + ':' + x.key))
    if (cached) candidates[1] = cached
    const rejected = new Set<Item>()
    const probes: HTMLAudioElement[] = []
    let timer: number | undefined
    try {
      const winner = await new Promise<Item | undefined>(resolve => {
        let pending = candidates.length
        signal.addEventListener('abort', () => resolve(undefined), { once: true })
        timer = window.setTimeout(() => resolve(undefined), playing ? 6500 : 2500)
        for (const item of candidates) {
          const probe = document.createElement('audio')
          probes.push(probe)
          probe.muted = true
          probe.preload = 'auto'
          const finish = (valid: boolean) => {
            probe.oncanplay = probe.onerror = null
            if (valid) resolve(item)
            else {
              rejected.add(item)
              if (--pending === 0) resolve(undefined)
            }
          }
          probe.oncanplay = () => finish(Number.isFinite(probe.duration) && probe.duration >= 40 &&
            (!item.duration || Math.abs(probe.duration - item.duration) <= Math.max(12, item.duration * 0.1)))
          probe.onerror = () => finish(false)
          probe.src = hubAudioUrl(item.artist, item.title, quality, videoOf(item)) + '&probe=1'
        }
      })
      if (signal.aborted) return
      // Не отдаём плееру уже отклонённые записи. Таймаут сам по себе не отказ.
      for (const item of rejected) items.splice(items.indexOf(item), 1)
      if (winner && winner !== items[0]) items.unshift(...items.splice(items.indexOf(winner), 1))
    } finally {
      clearTimeout(timer)
      for (const probe of probes) {
        probe.oncanplay = probe.onerror = null
        probe.removeAttribute('src')
        probe.load()
      }
    }
  }

  function beginQueueRequest() {
    pendingRefresh.current = null
    lastEarly.current = null
    tailEpoch.current++
    stationStart.current?.abort()
    stationStart.current = null
    setWaveLoading(false)
    setNote('')
    return ++stationRequest.current
  }

  useLayoutEffect(() => {
    function pauseForTray() {
      playbackIntent.current.playing = false
      audio.current?.pause()
      attempt.current++
      beginQueueRequest()
      pendingNextRef.current = false
      advanceOnWave.current = false
      setPlaying(false)
      setInTray(true)
    }
    function showFromTray() {
      setPlaying(false)
      setInTray(false)
    }
    window.addEventListener('mango:tray-pause', pauseForTray)
    window.addEventListener('mango:tray-show', showFromTray)
    return () => {
      window.removeEventListener('mango:tray-pause', pauseForTray)
      window.removeEventListener('mango:tray-show', showFromTray)
    }
  }, [])

  async function playStation(st: { id: string; name: string }) {
    if (!requireNetwork()) return
    const request = beginQueueRequest()
    const start = new AbortController()
    stationStart.current = start
    topUpRef.current=null
    pendingNextRef.current=false
    setNote('станция «' + st.name + '»…')
    const r = await hubStation(st.id, 24)
    if (start.signal.aborted || request !== stationRequest.current) return
    if(!r.length && st.id==='activity:Для сна') {
      setNote('Для сна не нашлось достаточно спокойных записей')
      return
    }
    if (!r.length) { setNote('Станция пуста'); return }
    const items = r.map(hubToItem)
    const fresh = items.filter((x) => !recentRef.current.includes(x.key))
    const nextItems = fresh.length >= 8 ? fresh : items
    await firstReady(nextItems, start.signal)
    if (start.signal.aborted || request !== stationRequest.current) return
    stationStart.current = null
    if (!nextItems.length) { setNote('Нет доступных записей станции'); return }
    setTab('wave')
    setWaveError('')
    setQueue(nextItems)
    sourcePool.current=items
    // Станция — такая же продолжаемая очередь, как волна: догружаем тем же id.
    setWaveDegraded(null)
    setWaveSeed({ kind: 'station', artist: '', title: st.name, stationId: st.id })
    waveDeadRef.current = false
    setStationMode(true)
    setIdx(0); setPlaying(true)
    setNote('')
  }

  /** Строка трека — не кнопка, но с клавиатуры должна работать как кнопка. */
  const rowKeys = (fn: () => void) => ({
    role: 'button' as const,
    tabIndex: 0,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); fn() }
    },
  })

  // --- shortcuts ---
  // Space — пауза; ←/→ — перемотка 5 с, Shift+←/→ — 30 с; N/P — следующий/
  // предыдущий; ↑/↓ — громкость; M — выключить/включить звук.
  // Раньше работали только Space и Escape.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) return
      // Кнопки исключать нельзя: Chromium фокусирует их на mousedown, и после
      // любого клика Space/←/→/N/P/M переставали работать, а Space заново
      // нажимал последнюю кнопку вместо паузы.
      if (el && el.closest && el.closest('input,textarea,[contenteditable],[role="menu"],[role="textbox"]')) return
      const step = e.shiftKey ? 30 : 5
      switch (e.code) {
        case 'Space':
          // Нативный клик по сфокусированной кнопке важнее: иначе Space делал два дела сразу.
          if (el && el.closest && el.closest('button,summary,[role="button"]')) return
          e.preventDefault(); playerActionsRef.current.setPlaying(!playbackIntent.current.playing); return
        case 'Escape': setVisualizer(false); setBig(false); setEqOpen(false); setDlOpen(false); return
        case 'KeyV': if (!e.repeat && !e.ctrlKey && !e.altKey && !e.metaKey) setVisualizer(open => !open); return
        case 'ArrowRight': e.preventDefault(); playerActionsRef.current.seekBy(step); return
        case 'ArrowLeft': e.preventDefault(); playerActionsRef.current.seekBy(-step); return
        case 'ArrowUp': e.preventDefault(); setVolume((v) => Math.min(1, Math.round((v + 0.05) * 100) / 100)); return
        case 'ArrowDown': e.preventDefault(); setVolume((v) => Math.max(0, Math.round((v - 0.05) * 100) / 100)); return
        case 'KeyN': playerActionsRef.current.next(true); return
        case 'KeyP': playerActionsRef.current.prev(true); return
        case 'KeyM': setVolume((v) => (v > 0 ? 0 : 0.8)); return
        default: return
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Библиотека — единственный список с тегами файла, поэтому фильтр ИИ живёт здесь.
  useEffect(() => {
    setNoAi(hideAi)
    void hubAiMarks().then((keys) => setAiKeys(new Set(keys)))
  }, [hideAi])

  /**
   * Тумблер включили, пока играет помеченный ИИ-трек: уходим на следующий.
   *
   * Очередь индексируется по idx, поэтому вырезать элементы на ходу нельзя —
   * иначе сдвинутся указатели и текущий трек поедет. Пропускаем по одному.
   * Если в очереди вообще нет не-ИИ треков, не дёргаемся: иначе бесконечный цикл.
   */
  // Решение вынесено в rebuildQueueForAi (tools/ai-marks.mjs) и покрыто тестами:
  // в headless-браузере audio.play() падает, playing остаётся false, и проверить
  // скип «вживую» нельзя — а логику проверить нужно.
  useEffect(() => {
    if (!hideAi || !queue.length) return
    const r = rebuildQueueForAi(queue, idx, isAiItem)
    if (!r.skipped) return
    setQueue(r.queue)
    setIdx(r.idx)
    setPlaying(true)
  }, [hideAi, queue, idx, isAiItem])

  /** Пометка/снятие пометки ИИ: пишем в хаб, состояние берём из ответа. */
  async function toggleAiMark(it: { artist?: string; title?: string }) {
    if (!it.title) return
    const on = aiKeys.has(aiKeyOf(it.artist, it.title))
    try {
      const keys = on ? await hubAiMarkRemove(it) : await hubAiMarkAdd(it)
      setAiKeys(new Set(keys))
    } catch (e) { setNote(String(e)) }
  }

  const libItems = useMemo(() => lib.map((s) => {
    const it = songToItem(s)
    const own = coverMap[coverKeyOf(it.artist, it.title)]
    return own ? { ...it, cover: own } : it
  }).filter((it) => !(hideAi && isAiItem(it))), [lib, coverMap, hideAi, isAiItem])
  // Для «Похоже по звуку» ищем трек по названию через индекс, а не двумя
  // findIndex по всей библиотеке на каждую строку при каждом рендере.
  const simIndex = useMemo(() => {
    const byTitle = new Map<string, number[]>()
    libItems.forEach((it, i) => {
      const key = normWords(it.title)
      if (!key) return
      const found = byTitle.get(key)
      if (found) found.push(i)
      else byTitle.set(key, [i])
    })
    return byTitle
  }, [libItems])
  const searchLibrary = useMemo(() => new Map(libItems.filter(it => it.songId).map(it => [searchKey(it.artist, it.title), it])), [libItems])
  function sameLength(a?:number,b?:number) {
    return !a || !b || Math.abs(a-b)<=Math.max(5,Math.min(a,b)*0.08)
  }
  function searchItem(h: HubMedia) {
    const local = !h.songId && !h.id.startsWith('yt:') && searchLibrary.get(searchKey(h.artist || '', h.title || ''))
    if (local && sameLength(local.duration,h.duration)) return { ...local, ai: local.ai || isAiTagged({ genres: (h as any).genres ?? (h as any).genre, comment: (h as any).comment, moods: (h as any).moods }) || undefined }
    const it = hubToItem(h)
    if (h.source === 'local') it.cover = h.cover || ''
    return { ...it, mediaId: it.songId ? undefined : String(h.id) }
  }
  const mixItems = useMemo<(Item & { reason?: string })[]>(
    () => (mix?.results ?? []).filter((m) => !(hideAi && isAiItem({ artist: m.artist, title: m.title, genres: (m as any).genres ?? (m as any).genre, comment: (m as any).comment, moods: (m as any).moods }))).map((m) => ({
      key: m.id?.startsWith('yt:') && !m.songId ? m.id : 'mx:' + (m.songId || (m.artist || '') + '|' + (m.title || '')),
      duration: m.duration,
      title: m.title || '',
      artist: m.artist || '',
      songId: m.songId,
      // Без обложки карточка рисует монограмму — хаб её уже отдаёт, терялась здесь.
      cover: artUrl(m.cover),
      reason: m.reason,
      why: m.why,
    })),
    [mix, hideAi, isAiItem],
  )
  const visibleSearchResults = hideAi ? results.filter(h => !isAiItem(searchItem(h))) : results
  const plItems = useMemo(() => plSongs.map(playlistItem).filter((it) => !(hideAi && isAiItem(it))), [plSongs, lib, hideAi, isAiItem, localYm])
  // Библиотека уже загружена при старте и обновляется после скачивания/удаления.
  // Повторный getAllSongs() на каждое открытие плейлиста загружал тысячи песен
  // из Navidrome заново и задерживал интерфейс.
  // Поиск внутри плейлиста: слова ищутся по «название + исполнитель», все сразу.
  const plShown = useMemo(() => {
    const q = normWords(plQuery)
    if (!q) return plItems
    const words = q.split(' ').filter(Boolean)
    return plItems.filter((it) => {
      const hay = normWords((it.title || '') + ' ' + (it.artist || ''))
      return words.every((w) => hay.includes(w))
    })
  }, [plItems, plQuery])
  const plRowKeys = useMemo(() => {
    const seen = new Map<string, number>()
    return plShown.map((it, i) => {
      const n = seen.get(it.key) || 0
      seen.set(it.key, n + 1)
      return n === 0 ? it.key : it.key + '#dup' + i
    })
  }, [plShown])
  // Закреплённые показываем только те, что реально существуют: плейлист могли удалить.
  const pinnedList = useMemo(() => pinned.map((id) => pls.find((p) => p.id === id)).filter((p): p is Playlist => Boolean(p)), [pinned, pls])
  // Версии трека: фильтр по типу + порядок «оригинал, slowed, speed up, …».
  const songVersions = useMemo(() => {
    const rank = (it: Item) => VERSION_ORDER.indexOf(versionKind(it.title)) * 10 + (it.songId ? 0 : 2)
    return versions.filter((v) => verFilter === 'all' || versionTags(v.title).includes(verFilter)).slice().sort((a, b) => rank(a) - rank(b))
  }, [versions, verFilter])
  const playlistDownloadIds = useMemo(() => [...new Set(plSongs
    .filter(s => s.id.startsWith('cat:') && !playlistItem(s).songId)
    .map(s => s.id.slice(4)))], [plSongs, localYm, lib])
  const plTotal = useMemo(() => plSongs.reduce((sum, s) => sum + (Number(s.duration) || 0), 0), [plSongs])
  // Чарт в элементы плеера. songId нет: треки не из библиотеки, играем через yt-dlp
  // (механизм тот же, что у волны). Обложка есть сразу — фид её отдаёт.
  const chartItems = useMemo<Item[]>(
    () => (chart?.results ?? []).map((t) => ({
      key: t.id || 'chart:' + (t.artist || '') + '|' + (t.title || ''),
      title: t.title || '',
      artist: t.artist || '',
      cover: t.cover || '',
      source: 'charts',
      reason: t.rank ? '№' + t.rank + ' в ' + (chart?.countryName || 'топе') : undefined,
    })),
    [chart],
  )
  function starSong(item?: PickItem): Song | undefined {
    if (!item?.title) return undefined
    const id=onlineId(item)
    const saved=likedList.find(s=>onlineId(s)===id)
    if(saved)return saved
    const local=item.songId || (!videoOf(item) && searchLibrary.get(searchKey(item.artist || '',item.title))?.songId)
    if(local)return lib.find(s=>s.id===local) || {id:local,artist:item.artist || '',title:item.title}
    return onlineLikedSong(item)
  }
  const currentStar = starSong(current ?? undefined)
  const liked = !!currentStar && !!stars[currentStar.id]

  const waveHome = tab === 'wave' && !songOpen && !offline
  const featured = current || (!waveSeed && !offline ? wavePreview : null)
  const shelfRadar = (shelves?.releaseRadar ?? []).map(hubToItem)
  const shelfForgotten = (shelves?.forgotten ?? []).map(hubToItem)
  const tone = waveTones[Math.max(0, idx) % waveTones.length]
  const SourceIcon = queueSource || waveSeed?.kind === 'playlist' ? ListMusic : waveSeed?.kind === 'station' ? Radio : waveSeed ? Music : Waves
  const sourceTitle = queueSource ? `${queueSource.label} · ${idx + 1} из ${queue.length}`
    : !waveSeed ? 'Персональный поток'
    : waveSeed.kind === 'playlist' ? `Волна по плейлисту · ${waveSeed.title}`
    : waveSeed.kind === 'station' ? `Станция · ${waveSeed.title}`
    : `Волна по треку · ${waveSeed.artist ? waveSeed.artist + ' — ' : ''}${waveSeed.title}`

  return (
    <div className={waveHome ? 'shell wave-home' : 'shell'} style={{ '--wave-glow': 'color-mix(in srgb, var(--accent) 40%, transparent)' } as React.CSSProperties}>
      {visualizer && <section aria-label="Визуализатор" style={{position:'fixed', inset:0, zIndex:10000, background:'#101019', overflow:'hidden'}}>
        <WaveLandscape playing={playing} tone={tone} audio={audio} meter={waveMeter} />
        <button className="btn" autoFocus onClick={()=>setVisualizer(false)} style={{position:'absolute', top:20, right:20}}>Закрыть · Esc</button>
        {current && <div style={{position:'absolute', bottom:24, left:24, right:24, color:'#fff', overflowWrap:'anywhere'}}><strong>{current.title}</strong> · {current.artist}</div>}
      </section>}
      {(setup === 'first' || setup === 'manual') && (
        <Onboarding firstRun={setup === 'first'}
          refresh={refreshYm}
          prepare={async () => {
            if (setup === 'manual' && waveScope !== 'all') {
              firstWave.current = null
              setWavePreview(null)
              return true
            }
            // Hub локальный: волну по каталогу он собирает и при недоступном WAN.
            // Не блокируем первый подбор внешним флагом сети — сбой Hub вернёт
            // response.error ниже, а ложный таймаут проверки больше не мешает.
            const salt = newSalt()
            const result = hubWaveDetail(24, undefined, 'all', novelty, undefined, salt, undefined, true)
            const response = await result
            if (response.catalogProgress) return response.catalogProgress
            if (!response.results.length) return response.error || false
            const entry = { salt, result, until: Date.now() + 60000, onboarding: true, ready: new Set<string>(), stop: new AbortController(), quality }
            firstWave.current?.stop?.abort()
            firstWave.current = entry
            if (setup === 'first') setWaveScope('all')
            const candidates = waveItems(response.results.map(h => ({ ...hubToItem(h), exactRecording: true })), recentRef.current)
            setWavePreview(candidates[0])
            if (setup === 'first' && waveScope === 'all') {
              const signal = AbortSignal.any([entry.stop.signal, AbortSignal.timeout(5000)])
              for (const item of candidates.slice(0, 2)) {
                void probeFirstRecording(item, signal).then(ready => {
                  if (ready && firstWave.current === entry && !signal.aborted) entry.ready.add(item.key)
                }).catch(() => {})
              }
            }
            return true
          }}
          onDone={(c: OnboardingChoice | null) => {
            try {
              if (c) { localStorage.setItem('onb-choice', JSON.stringify(c)); localStorage.removeItem('mango.onb.skip') }
              else localStorage.setItem('mango.onb.skip','1')
              localStorage.removeItem('mango.onb.pending')
            } catch { /* ignore */ }
            setSetup('done')
            if (c) {
              void hubTaste().then(setTaste)
              setTab('wave'); setNote(setup === 'manual' && waveScope !== 'all' ? 'Профиль сохранён' : 'Профиль сохранён · подборка собрана')
            }
          }}
        />
      )}
      <StartupSplash settled={hubOk !== null || playing} />
      <aside className="side">
        <div className="brand">
          <div className="brand-orb">🥭</div>
          <div>
            <div className="brand-name">MANGO</div>
            <div className="brand-sub">music</div>
          </div>
        </div>
        <nav className="nav" aria-label="Разделы">
          {NAV.map((n) => (
            <button key={n.id} aria-disabled={offline && ['charts','import'].includes(n.id)} title={offline && ['charts','import'].includes(n.id) ? 'Нужно подключение к интернету' : undefined} aria-label={n.label} aria-current={tab === n.id ? 'page' : undefined} className={'nav-btn' + (tab === n.id ? ' on' : '')} onClick={() => { if (offline && ['charts','import'].includes(n.id)) return; setTab(n.id); closeSuggestions(); setSongOpen(null) }}>
              <n.icon size={18} strokeWidth={STROKE} /> <span>{n.label}</span>
            </button>
          ))}
          <button className="settings-btn" aria-label="Настройки" onClick={() => setSettingsOpen(true)}><Settings size={16} strokeWidth={STROKE} /><span>Настройки</span></button>
        </nav>
        {pinnedList.length > 0 && (
          <>
            <div className="nav-label">Закреплённые</div>
            <div className="side-pins">
              {pinnedList.map((p) => (
                <div key={p.id} className={'side-pin' + (plOpen?.id === p.id ? ' on' : '')}>
                  <button className="side-pin-main" onClick={() => { void openPlaylist(p) }} data-tip={p.name} aria-label={'Открыть плейлист «' + p.name + '»'}>
                    <span className="side-pin-art"><Cover src={'http://127.0.0.1:4540/playlist-cover?id=' + encodeURIComponent(p.id) + '&v=' + coverVer} fallback={monoOf(p.name)} /></span>
                    <span className="side-pin-name">{p.name}</span>
                  </button>
                  <button className="side-pin-x" aria-label={'Открепить «' + p.name + '»'} data-tip="Открепить" onClick={() => togglePin(p.id)}><X size={13} strokeWidth={STROKE} /></button>
                </div>
              ))}
            </div>
          </>
        )}
        {pinnedCollections.length>0 && <div className="side-pins" aria-label="Закреплённые подборки">{pinnedCollections.map(name=><div className="side-pin" key={name}>
          <button className="side-pin-main" onClick={()=>{setRequestedCollection(name);setTab('search');setQuery('');setSubmitted('');setSearchBusy(false);setSearchErr('');setSearched(false)}} aria-label={'Открыть подборку «'+name+'»'}>
            <span className="side-pin-art"><Cover fallback="♫"/></span><span className="side-pin-name">{name}</span>
          </button><button className="side-pin-x" aria-label={'Открепить «'+name+'»'} onClick={()=>toggleCollectionPin(name)}><X size={13} strokeWidth={STROKE}/></button>
        </div>)}</div>}
        <div className="side-foot">
          <button className="settings-btn" aria-label="Настройки" onClick={() => setSettingsOpen(true)}><Settings size={16} strokeWidth={STROKE} /> <span>Настройки</span></button>
        </div>
      </aside>

      <main className="main">
        {offline ? <div className="offline-status" role="status"><WifiOff size={17} aria-hidden="true" /><strong>Не в сети</strong><span>Играют только скачанные треки</span><span className="network-hint">Нужно подключение к интернету</span></div> : <UpgradeBanner />}
        {!offline && ymState === 'expired' && tab !== 'import' && (
          <div className="ym-expired-bar" role="status">
            <span>Сессия Яндекса истекла: прямые ссылки и импорт недоступны, плеер ищет копии на YouTube.</span>
            <button className="btn" onClick={() => setTab('import')}>Войти заново</button>
          </div>
        )}
        <div className="top">
          <div className="searchbox" ref={searchBox} onKeyDown={e => { if (e.key === 'Escape') closeSuggestions() }}>
            <Search size={18} strokeWidth={STROKE} />
            <input
              aria-label="Поиск музыки"
              value={searchValue}
              placeholder="Трек, исполнитель, настроение…"
              onChange={(e) => { setQuery(e.target.value); setSugg([]); setSuggOpen(true) }}
              onFocus={() => setSearchFocus(true)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) void runSearch(e.currentTarget.value) }}
            />
            {searchFocus && !searchValue.trim() && sHist.length > 0 && (
              <div className="sugg">
                {sHist.slice(0, 8).map((q) => (
                  <button key={'h' + q} className="sugg-row" onClick={() => void runSearch(q)}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="sugg-title">{q}</div>
                      <div className="sugg-sub">недавний запрос</div>
                    </div>
                  </button>
                ))}
              </div>
            )}
            {suggOpen && sugg.length > 0 && (
              <div className="sugg">
                {!offline && <SearchArtists compact q={query} rows={sugg} visit={name => visitSearchArtist(name, query)} />}
                {sugg.map(s => {
                  const it = searchItem(s)
                  return <div key={s.id} className="sugg-entry" onContextMenu={e => openCtx(e, it)}>
                    <button className="sugg-row" onClick={() => {
                      ++searchReqRef.current
                      rememberSearch(query)
                      closeSuggestions(); setSubmitted(query.trim()); setSearchBusy(false); setSearchErr(''); setSearched(true)
                      setResults([s]); setTab('search'); setSongOpen(null)
                    }}>
                      <span className="cover"><Cover src={it.cover} /></span>
                      <span className="track-main">
                        <span className="sugg-title">{s.title}</span>
                        <span className="sugg-sub">{s.artist} · {it.songId ? 'В библиотеке' : 'Каталог'}</span>
                      </span>
                      <span className="track-dur">{fmt(s.duration)}</span>
                    </button>
                    <button className="ghost-btn icon-btn" aria-label={'Действия: ' + it.title} aria-haspopup="menu" onClick={e => openCtxAt(e.currentTarget, it)}><MoreHorizontal size={16} /></button>
                  </div>
                })}
              </div>
            )}
          </div>
          <button
            className={'ai-toggle' + (hideAi ? ' on' : '')}
            aria-pressed={hideAi}
            data-tip={hideAi ? 'Скрывать ИИ включено: скрыты треки с ИИ-тегами, помеченные вами и их версии (библиотека, волна, микс, поиск, станции)' : 'Скрывать ИИ: треки с ИИ-тегами, помеченные вами и их версии'}
            onClick={() => {
              const next = !hideAi
              // Синхронно, до setState: загрузчики данных объявлены выше этого
              // эффекта и на переключении успевают уйти без флага noAi.
              setNoAi(next)
              setHideAi(next)
              try { localStorage.setItem('hide-ai', next ? '1' : '0') } catch { /* приватный режим */ }
            }}
          >
            <Sparkles size={15} strokeWidth={STROKE} />
            <span>Скрывать ИИ</span>
            <span className="ai-switch" aria-hidden="true" />
          </button>
        </div>

        <div className="content tab-in" ref={contentRef} key={tab}>
          {/* Профиль из будущей версии: не «хаб упал», а «данные новее сборки».
              Показываем постоянной строкой — само это не пройдёт. */}
          {schemaError && <div className="schema-block">{schemaError}</div>}
          {serviceProblem && <div className="schema-block">{serviceProblem}{embedderRetryable && <button type="button" onClick={retryEmbedder} disabled={embedderRetrying} style={{ marginLeft: 10 }}>{embedderRetrying ? 'Повторяю…' : 'Повторить'}</button>}</div>}
          {note && <div className="badge-pill" style={{ display: 'inline-block', marginBottom: 14 }}>{note}</div>}

          {songOpen ? (
            <>
              <div className="song-hero" onContextMenu={e=>openCtx(e,songVersions[0] ?? songOpen)}>
                <div className="song-hero-art"><Cover src={songOpen.cover} /></div>
                <div className="song-hero-info">
                  <div className="pl-kicker">Трек</div>
                  <h1 className="pl-hero-title">{songOpen.title}</h1>
                  <div className="pl-hero-sub">{songOpen.artist ? <ArtistLinks artist={songOpen.artist} visit={name => { setBig(true); setArtistPage(name) }} /> : 'неизвестный исполнитель'}</div>
                  <div className="pl-hero-meta">
                    {verBusy ? 'ищу версии…' : 'версий: ' + versions.length + ' · в библиотеке: ' + versions.filter((v) => v.songId).length}
                  </div>
                  <div className="pl-hero-actions">
                    <button className="btn btn-primary" disabled={!songVersions.length} onClick={() => songVersions.length && playTrackWithWave(songVersions[0])}><Play size={15} strokeWidth={STROKE} /><span>Слушать</span></button>
                    <button className="btn" onClick={() => setSongOpen(null)}><ChevronLeft size={15} strokeWidth={STROKE} /><span>Назад</span></button>
                  </div>
                </div>
              </div>
              {versions.length > 1 && (
                <div className="ver-chips">
                  <button className={'chip' + (verFilter === 'all' ? ' on' : '')} onClick={() => setVerFilter('all')}>Все · {versions.length}</button>
                  {VERSION_ORDER.filter((k) => versions.some((v) => versionTags(v.title).includes(k))).map((k) => (
                    <button key={k} className={'chip' + (verFilter === k ? ' on' : '')} onClick={() => setVerFilter(k)}>{VERSION_LABELS[k]} · {versions.filter((v) => versionTags(v.title).includes(k)).length}</button>
                  ))}
                </div>
              )}
              {verBusy && !versions.length && <div className="empty">Ищу версии…</div>}
              {!verBusy && !songVersions.length && <div className="empty">Версий не нашлось — ни в библиотеке, ни в источниках</div>}
              {songVersions.map((it, i) => (
                <div key={it.key} className={'track' + (current?.key === it.key ? ' current' : '')} {...rowKeys(() => playTrackWithWave(it))} onClick={() => playTrackWithWave(it)} onContextMenu={(e) => openCtx(e, it)}>
                  <div className="track-num">{current?.key === it.key ? <span className={'eq' + (playing ? '' : ' paused')}><i /><i /><i /><i /></span> : i + 1}</div>
                   <div className="cover"><Cover src={it.cover} /></div>
                  <div className="track-main">
                    <div className="track-title">{it.title}</div>
                    <div className="track-sub" onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation() }}>
                      <ArtistLinks artist={it.artist || ''} visit={name => { setBig(true); setArtistPage(name) }} />{it.duration ? ' · ' + fmt(it.duration) : ''}
                    </div>
                  </div>
                  {versionTags(it.title).slice(0, 2).map((k) => (
                    <span key={k} className={'ver-badge k-' + k}>{VERSION_LABELS[k]}</span>
                  ))}
                  <SourceBadge item={it} downloaded={!!downloadedForItem(lib, it)} />
                  <button className="ghost-btn icon-btn" data-tip="Играть следующим" aria-label="Играть следующим" onClick={(e) => { e.stopPropagation(); playNext(it) }}><ListPlus size={16} strokeWidth={STROKE} /></button>
                </div>
              ))}
            </>
          ) : (
          <>

          {tab === 'wave' && offline && <section className="offline-wave">
            <AudioWaveform size={40} aria-hidden="true" />
            <h1>Моя волна</h1><span>Из скачанных</span>
            <button className="btn btn-primary" title="Моя волна из скачанных" disabled={!libItems.some(it => it.songId)} onClick={startOfflineWave}>Включить</button>
            {!libItems.some(it => it.songId) && <p>Скачай треки, когда появится интернет.</p>}
          </section>}
          {tab === 'wave' && !offline && (
            <>
              <div className="landscape-brand"><strong>mango</strong><small>{greetFor()}</small></div>
              {/* Hero делает одну работу: личность волны и «играть».
                  Настройки (источник, новизна, пересборка) — отдельной полосой ниже:
                  два ряда кнопок разной высоты давали рваный ритм. */}
              <section
                className="landscape"
                onContextMenu={(e) => featured && openCtx(e, featured)}
              >
                <div className="landscape-art" aria-hidden="true" key={JSON.stringify([featured?.key, featured?.cover])}
                  style={{ '--wave-tone': tone[0], '--wave-glow': tone[1] } as React.CSSProperties}>
                  {!visualizer && <WaveLandscape playing={playing && !big} tone={tone} audio={audio} meter={waveMeter} />}
                  <div className="landscape-sleeve" key={featured?.key}>
                     <Cover large src={featured?.coverLarge || featured?.cover} songId={featured?.songId} ytId={featured?.ytId} alternatives={[featured?.cover]} onWaveLoad={paintWave} fallback={<svg viewBox="0 0 500 500">{Array.from({length:23}, (_, i) => <path key={i} transform={`translate(250 250) rotate(${i*360/23})`} fill="#12111d" d="M8 15Q110 -90 292 12L133 -5Z" />)}</svg>} />
                  </div>
                </div>
                <div className="landscape-info">
                  {/* Честная пометка деградации: волна расширила выдачу — говорим об этом
                      прямо, а не подменяем молча. Живёт в кикере: это про источник волны. */}
                  <div className="landscape-mood">
                    <span className="seed-pill">
                      <SourceIcon size={16} strokeWidth={STROKE} aria-hidden="true" />
                      <span className="seed-pill-txt" title={sourceTitle}>{sourceTitle}</span>
                      {(queueSource || waveSeed) && (
                        <button type="button" className="seed-pill-x" aria-label="Вернуться к моей волне" data-tip="Вернуться к моей волне"
                          onClick={() => queueSource ? returnToWave(false) : startWave()}>
                          <X size={15} aria-hidden="true" />
                        </button>
                      )}
                    </span>
                    {waveDegraded && (
                      <span
                        className="kicker-deg"
                        data-tip="Волна не нашла треков по обычным правилам и расширила поиск. Чем дальше шаг, тем шире выборка."
                      >
                        {' · '}{waveDegraded.label}
                      </span>
                    )}
                  </div>
                  <h1 className={(featured?.title.length || 0) > 24 ? 'long' : ''}>{featured?.title || 'Моя волна'}</h1>
                  <p>{featured ? <ArtistLinks artist={featured.artist || ''} visit={name => { setBig(true); setArtistPage(name) }} /> : 'Музыка по твоему вкусу'}</p>
                  <div className="landscape-buttons">
                    <button aria-label="Предыдущий в волне" disabled={!current} onClick={() => prev(true)}><SkipBack size={21} fill="currentColor" /></button>
                    <button className="landscape-play" aria-busy={openingAudio} data-tip={openingAudio ? openingAudioLabel : playing ? 'Выключить' : 'Включить'} aria-label={playing ? 'Выключить' : 'Включить'} onClick={togglePlayOrStart}>
                      <span style={{position:'absolute',clipPath:'inset(50%)',width:1,height:1,overflow:'hidden'}}>{playing ? 'Выключить' : 'Включить'}</span>
                      {openingAudio ? <RefreshCw size={26} aria-hidden="true" /> : <PlayGlyph playing={playing} size={26} />}
                    </button>
                    <button aria-label="Следующий в волне" disabled={!current} onClick={() => next(true)}><SkipForward size={21} fill="currentColor" /></button>
                  </div>
                </div>
              </section>

              <div className="landscape-time">
                <span ref={waveTimeRef}>{fmt(current ? posRef.current : 0)}</span>
                <div ref={waveSeekRef} className="landscape-seek" role="slider" aria-label="Позиция в волне" aria-disabled={!current || !dur} tabIndex={current && dur ? 0 : -1} aria-valuemin={0} aria-valuemax={Math.max(1, dur || featured?.duration || 0)} aria-valuenow={current && dur ? Math.min(posRef.current, dur) : 0} onClick={current && dur ? seek : undefined} onKeyDown={current && dur ? seekKey : undefined}><i style={{width: `${current && dur ? Math.min(100, posRef.current / dur * 100) : 0}%`}} /></div>
                <span>{fmt(dur || featured?.duration || 0)}</span>
              </div>
              <details className="landscape-settings"><summary>Настроить волну</summary>
              <div className="wave-bar">
                <span className="wave-scope" role="group" aria-label="Источник волны">
                  <button
                    className={'wave-seg' + (waveScope === 'all' ? ' on' : '')}
                    aria-pressed={waveScope === 'all'}
                    data-tip="Твои треки и открытия по твоему вкусу"
                    onClick={() => { setWaveScope('all'); startWave(undefined, 'all') }}
                  >
                    Моя волна
                  </button>
                  <button
                    className={'wave-seg' + (waveScope === 'own' ? ' on' : '')}
                    aria-pressed={waveScope === 'own'}
                    data-tip="Только библиотека и история"
                    onClick={() => { setWaveScope('own'); startWave(undefined, 'own') }}
                  >
                    Только моё
                  </button>
                  <button
                    className={'wave-seg' + (waveScope === 'new' ? ' on' : '')}
                    aria-pressed={waveScope === 'new'}
                    data-tip="Только то, что ты ещё ни разу не слушал"
                    onClick={() => { setWaveScope('new'); startWave(undefined, 'new') }}
                  >
                    Только новое
                  </button>
                </span>
                {/* Пометка деградации живёт в hero-kicker, а не здесь: на 980 полоса
                    и так в один ряд, и лишний элемент ломал её в два. */}
                <span className="wave-bar-spacer" />
                <label className="wave-novelty" data-tip="0% — строго по вкусу, 100% — больше новых треков">
                  <span>Новизна</span>
                  <input
                    type="range" min="0" max="1" step="0.05" value={novelty}
                    aria-label="Новизна волны"
                    onChange={(e) => setNovelty(Number(e.target.value))}
                  />
                  <b>{Math.round(novelty * 100)}%</b>
                </label>
                {/* Единственный вход в пересборку волны: кнопку из топбара убрали,
                    она дублировала эту и работала с любой вкладки. */}
                <button className="wave-bar-btn" disabled={waveLoading} onClick={() => startWave()}>
                  <RefreshCw size={15} strokeWidth={STROKE} />
                  <span>{waveLoading ? '…' : 'Обновить'}</span>
                </button>
                <button className="wave-bar-icon" data-tip="Большой экран" aria-label="Открыть большой экран" onClick={() => setBig(true)}>
                  <Maximize2 size={18} strokeWidth={STROKE} />
                </button>
              </div>

              </details>
              {/* Сбой хаба — не конец волны: говорим прямо и даём кнопку повтора. */}
              {!!waveError && (
                <div className="net-err" role="alert">
                  <span>{waveError}</span>
                  <button className="btn" onClick={() => startWave()}>Повторить</button>
                </div>
              )}

              {hist.length > 0 && (
                <Rail title="Недавно слушали" count={hist.length} open={!closed.history} onToggle={() => toggleRail('history')} compact>
                  {hist.map((h, i) => (
                    <div key={historyKey(h)} className="card-wrap">
                    <button
                      className="card"
                      aria-label={h.title + (h.artist ? ' — ' + h.artist : '')}
                      onContextMenu={(e) => openCtx(e, { ...h, key: historyKey(h) })}
                      onClick={() => {
                        // scUrl из истории: иначе SoundCloud-трек переигрывается через YouTube.
                        const items = hist.map((x) => ({ ...x, key: historyKey(x) }))
                        playItem(items, hist.indexOf(h), {label:"Недавно слушали", history:true})
                      }}
                    >
                      <div className="card-art mix-art" style={monoGrad(h.title)}>
                        <Cover src={artUrl(h.cover)} alternatives={[searchLibrary.get(searchKey(h.artist || '', h.title || ''))?.cover]} fallback={<span className="mix-mono">{monoOf(h.title)}</span>} />
                        <SourceBadge card item={{ key: 'h:' + h.artist + '|' + h.title, title: h.title, artist: h.artist, songId: h.songId, ymId: h.ymId, source: h.source }} downloaded={!!downloadedForItem(lib, h)} />
                        <span className="card-play" aria-hidden="true" />
                      </div>
                      <div className="card-title">{h.title}</div>
                      <div className="card-sub">{shortArtists(h.artist)}</div>
                    </button>
                    <button type="button" className="track-more" data-history-index={i} aria-label={'Действия: ' + h.title} aria-haspopup="menu" aria-expanded={ctxMenu?.trigger?.dataset.historyIndex === String(i)} onClick={e => openCtxAt(e.currentTarget, { ...h, key: historyKey(h) })}><MoreHorizontal size={16} strokeWidth={STROKE} /></button>
                    </div>
                  ))}
                </Rail>
              )}

              {shelfRadar.length > 0 && (
                <Rail title="Новинки твоих артистов" count={shelfRadar.length} open={!closed.releaseRadar} onToggle={() => toggleRail('releaseRadar')} compact>
                  {shelfRadar.map((it, i) => (
                    <div key={it.key} className="card-wrap">
                      <button
                        className="card"
                        aria-label={it.title + (it.artist ? ' — ' + it.artist : '')}
                        data-tip={it.reason || 'свежий релиз твоего артиста'}
                        onClick={() => playItem(shelfRadar, i, { label: 'Новинки твоих артистов' })}
                        onContextMenu={(e) => openCtx(e, it)}
                      >
                        <div className="card-art mix-art" style={monoGrad(it.title)}>
                          <Cover src={it.cover} fallback={<span className="mix-mono">{monoOf(it.title)}</span>} />
                          <SourceBadge card item={it} downloaded={!!downloadedForItem(lib, it)} />
                          <span className="card-play" aria-hidden="true" />
                        </div>
                        <div className="card-title">{it.title}</div>
                        <div className="card-sub">{shortArtists(it.artist)}{it.year ? ' · ' + it.year : ''}</div>
                      </button>
                    </div>
                  ))}
                </Rail>
              )}

              {shelfForgotten.length > 0 && (
                <Rail title="Забытое" count={shelfForgotten.length} open={!closed.forgotten} onToggle={() => toggleRail('forgotten')} compact>
                  {shelfForgotten.map((it, i) => (
                    <div key={it.key} className="card-wrap">
                      <button
                        className="card"
                        aria-label={it.title + (it.artist ? ' — ' + it.artist : '')}
                        data-tip={it.reason || 'давно не слушал'}
                        onClick={() => playItem(shelfForgotten, i, { label: 'Забытое' })}
                        onContextMenu={(e) => openCtx(e, it)}
                      >
                        <div className="card-art mix-art" style={monoGrad(it.title)}>
                          <Cover src={it.cover} fallback={<span className="mix-mono">{monoOf(it.title)}</span>} />
                          <SourceBadge card item={it} downloaded={!!downloadedForItem(lib, it)} />
                          <span className="card-play" aria-hidden="true" />
                        </div>
                        <div className="card-title">{it.title}</div>
                        <div className="card-sub">{shortArtists(it.artist)}{it.reason ? ' · ' + it.reason : ''}</div>
                      </button>
                    </div>
                  ))}
                </Rail>
              )}


              {hubOk === false && !stations.length && (
                <div className="offline-note" role="status">Подключаемся к серверу Mango. Станции появятся автоматически.</div>
              )}
              {moods.length > 0 && (
              <Rail title="Настроения" count={moods.length} unit="stations" open={!closed.moods} onToggle={() => toggleRail('moods')}>
                {moods.map((s) => <StationCard key={s.id} name={s.name} color={s.color} onClick={() => playStation(s)} />)}
              </Rail>
              )}

              {acts.length > 0 && (
                <Rail title="Занятия" count={acts.length} unit="stations" open={!closed.acts} onToggle={() => toggleRail('acts')}>
                  {acts.map((s) => <StationCard key={s.id} name={s.name} color={s.color} onClick={() => playStation(s)} />)}
                </Rail>
              )}

              {genres.length > 0 && (
              <Rail title="Жанры" count={genres.length} unit="stations" open={!closed.genres} onToggle={() => toggleRail('genres')}>
                {genres.map((s) => <StationCard key={s.id} name={s.name} color={s.color} onClick={() => playStation(s)} />)}
              </Rail>
              )}

              {langs.length > 0 && (
                <Rail title="Язык" count={langs.length} unit="stations" open={!closed.langs} onToggle={() => toggleRail('langs')}>
                  {langs.map((s) => <StationCard key={s.id} name={s.name} color={s.color} onClick={() => playStation(s)} />)}
                </Rail>
              )}

              {eras.length > 0 && (
                <Rail title="Эпохи" count={eras.length} unit="stations" open={!closed.eras} onToggle={() => toggleRail('eras')}>
                  {eras.map((s) => <StationCard key={s.id} name={s.name} color={s.color} onClick={() => playStation(s)} />)}
                </Rail>
              )}

              <div className="rail-head"><div className="rail-title">Дальше в волне</div><div className="rail-more">{Math.max(0, queue.length - idx - 1)} {plural(Math.max(0, queue.length - idx - 1), 'трек', 'трека', 'треков')}</div></div>
              {queue.slice(idx + 1, idx + 9).map((it, i) => (
                <div key={it.key} className="track" {...rowKeys(() => playItem(queue, idx + 1 + i))} onClick={() => playItem(queue, idx + 1 + i)} onContextMenu={e=>openCtx(e,it)}>
                  <div className="track-num">{i + 1}</div>
                  <button className="cover cover-btn" aria-label={'Все версии: ' + it.title} data-tip="Все версии трека" onClick={(e) => { e.stopPropagation(); void openSong(it.artist, it.title, it.cover, it.songId) }}><Cover src={it.cover} /></button>
                  <div className="track-main">
                    <div className="track-title">{it.title}</div>
                    <div className="track-sub">
                      {it.smartShuffle && <span className="trend-tag" data-tip="Добавлено умным перемешиванием как совет по звучанию">совет</span>}
                      {it.trend ? <span className="trend-tag" data-tip="Трек сейчас в топе чартов — волна подхватила его, потому что он подходит по вкусу">в топе</span> : null}
                      {it.artist}{it.year ? ' · ' + it.year : ''}{it.reason ? ' · ' + it.reason : ''}
                    </div>
                  </div>
                  {it.why && (
                    <button
                      className={'why-dot inline' + (whyPop?.key === it.key ? ' on' : '')}
                      aria-label={'Почему этот трек: ' + it.title}
                      aria-expanded={whyPop?.key === it.key}
                      onClick={(e) => {
                        e.stopPropagation()
                        if (whyPop?.key === it.key) { setWhyPop(null); return }
                        const r = e.currentTarget.getBoundingClientRect()
                        setWhyPop({ x: r.left - 6, y: r.bottom + 8, key: it.key, why: it.why! })
                      }}
                    />
                  )}
                  <SourceBadge item={it} downloaded={!!downloadedForItem(lib, it)} />
                  <div className="track-dur">{fmt(it.duration)}</div>
                </div>
              ))}
            </>
          )}

          {tab === 'charts' && (
            <>
              <header className="chart-head">
                <div>
                  <h1 className="rail-title">Популярное</h1>
                  <div className="chart-status" role="status">{chartLoading ? 'Обновляем чарт…' : chart?.error ? 'Чарт недоступен' : [chartItems.length && `Топ ${chartItems.length}`, chart?.sources?.map(s=>chartNames[s]).join(', '), chart?.stale ? 'сохранённая версия' : chart?.feedUpdated && 'обновлено ' + fmtUpdated(chart.feedUpdated)].filter(Boolean).join(' · ')}</div>
                </div>
                {chartCountries.length > 0 && (
                  <div className="chart-controls">
                    <div className="chart-country"><span>Источник</span>
                      <SelectMenu ariaLabel="Источник" value={chartSource} options={['all',...availableCharts].map(s=>({value:s,label:chartNames[s]||s}))} onChange={setChartSource} />
                    </div>
                    <div className="chart-country"><span>Страна</span>
                      <SelectMenu ariaLabel="Страна" value={chartCountry} options={chartCountries.map(c=>({value:c.code,label:c.name}))} onChange={code=>{
                        if (!chartCountries.find(c=>c.code===code)?.sources?.includes(chartSource)) setChartSource('all')
                        setChartCountry(code)
                      }} />
                    </div>
                  </div>
                )}
              </header>
              {chartLoading && <div className="empty">Собираю топ…</div>}
              {!chartLoading && chart?.error && <div className="empty">{chart.error}</div>}
              {!chartLoading && !chart?.error && !chartItems.length && <div className="empty">Здесь пока пусто</div>}
              {!chartLoading && chartItems.map((it, i) => (
                <div key={it.key} className="track" onContextMenu={(e) => openCtx(e, { key: it.key, title: it.title, artist: it.artist, cover: it.cover })}>
                  <div className="chart-rank">{i + 1}</div>
                  <div className="cover" onClick={() => playOrdered(chartItems, i)}><Cover src={artUrl(it.cover)} /></div>
                  <div className="track-main" onClick={() => playOrdered(chartItems, i)}>
                    <div className="track-title">{it.title}</div>
                    <div className="track-sub">{it.artist}{chart?.results[i]?.genre ? ' · ' + chart.results[i].genre : ''}</div>
                  </div>
                </div>
              ))}
            </>
          )}

          {tab === 'search' && (
            <>
              <div className="src-line">{offline ? 'Поиск по скачанным трекам' : 'Библиотека и онлайн-каталог · Яндекс · Deezer · iTunes · YouTube'}</div>
              {!offline && <SearchLists key={submitted} query={submitted} catalog={nativeCatalog} art={artUrl}
                personal={mixItems} visible={(a,t)=>!hideAi || !isAiItem({ artist: a, title: t })}
                play={(rows,i,name)=>playOrdered(rows.map(searchItem),i,'Плейлист · '+name)}
                onTrackMenu={(e, row) => openCtx(e, searchItem(row))}
                saved={pls.map(p=>p.name)} refresh={async()=>setPls(await playlists())} pinned={pinnedCollections} togglePin={toggleCollectionPin} requested={requestedCollection}
                reset={()=>{searchReqRef.current++;setSubmitted('');setQuery('');setResults([]);setSearched(false);setSearchBusy(false);setSearchErr('');setNote('')}} />}
              {submitted && <>
              {!offline && <SearchArtists q={submitted} rows={results} visit={name => visitSearchArtist(name, submitted)} />}
              <div className="rail-head"><div className="rail-title">Результаты</div><div className="rail-more">{visibleSearchResults.length}</div></div>
              {visibleSearchResults.map(h => {
                const it = searchItem(h)
                return <div key={h.id} className={'track search-result' + (current?.key === it.key ? ' current' : '')} onContextMenu={e => openCtx(e, it)}>
                  <button className="search-listen" onClick={() => { rememberSearch(submitted); playTrackWithWave(it) }}>
                    <span className="cover"><Cover src={it.cover} /></span>
                    <span className="track-main">
                      <span className="track-title">{h.title}</span>
                      <span className="track-sub">{h.lyricMatch && <><span style={{color:'var(--accent)'}}>По тексту</span> · </>}{h.artist}{h.album ? ' · ' + h.album : ''} · {it.songId ? 'В библиотеке' : 'Каталог'}</span>
                    </span>
                  </button>
                  {downloadedForItem(lib, it)
                    ? <span className="src-badge src-downloaded" title="Файл уже в библиотеке">Скачано</span>
                    : (!it.songId && sourceOf(it).id !== 'catalog' && <SourceBadge item={it} />)}
                  <div className="track-dur">{h.duration ? fmt(h.duration) : '—:—'}</div>
                  <button className="ghost-btn icon-btn" aria-label={'Действия: ' + it.title} aria-haspopup="menu" onClick={e => openCtxAt(e.currentTarget, it)}><MoreHorizontal size={16} /></button>
                </div>
              })}
              {searchBusy && !visibleSearchResults.length && <div className="empty">Ищу…</div>}
              {!!searchErr && (
                <div className="net-err" role="alert">
                  <span>{searchErr}</span>
                  <button className="btn" onClick={() => runSearch()}>Повторить</button>
                </div>
              )}
              {!searchBusy && !searchErr && !visibleSearchResults.length && (
                <div className="empty">{searched ? (results.length ? 'Все найденные треки скрыты фильтром «Скрывать ИИ»' : 'Ничего не нашлось — попробуй короче или латиницей') : 'Введи название и нажми Enter'}</div>
              )}
              </>}
            </>
          )}

          {tab === 'library' && (
            <>
              <div className="lib-actions">
                <div className="rail-title">Библиотека</div>
                <div className="rail-tools">
                  <button className="btn" disabled={!libItems.length} onClick={() => libItems.length && playItem(libItems, 0)}>Слушать всё</button>
                  <button className="btn btn-primary" disabled={!libItems.length} onClick={shuffleAll}>Перемешать всё</button>
                  {offline && <button className="btn" title="Моя волна из скачанных" disabled={!libItems.some(it => it.songId)} onClick={startOfflineWave}>Моя волна</button>}
                </div>
              </div>
              {online === false && (
                <div className="offline-note">
                  {loginRequired ? (
                    <div><b>Не удалось подключить библиотеку. Музыка на месте.</b>
                    <p>Если Mango сама настроила сервер, вводить пароль не нужно. Перезапусти плеер и повтори подключение.</p>
                    <details><summary>Подключить свой сервер вручную</summary>
                    <form style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }} onSubmit={async e => {
                      e.preventDefault()
                      const form = e.currentTarget
                      const field = form.elements.namedItem('libraryPassword') as HTMLInputElement
                      setConnecting(true)
                      setLoginError('')
                      try {
                        const { reconnectLibrary } = await import('../api')
                        const connected = await reconnectLibrary(field.value)
                        form.reset()
                        if (connected) await loadLibrary()
                        else setLoginError('Не удалось подключиться. Проверь пароль Navidrome и доступность Hub.')
                      } finally { setConnecting(false) }
                    }}>
                      <input className="setup-input" style={{ maxWidth: 260 }} aria-label="Пароль Navidrome" placeholder="Пароль Navidrome" type="password" autoComplete="current-password" name="libraryPassword" disabled={connecting} required />
                      <button className="btn" type="submit" disabled={connecting}>{connecting ? 'Проверяю…' : 'Подключить'}</button>
                      {loginError && <span role="alert">{loginError}</span>}
                    </form>
                    </details></div>
                  ) : <b>Не удалось связаться с Navidrome. Библиотека сохранена.</b>}
                  <button className="btn" disabled={connecting} onClick={retryLibrary}>{connecting ? 'Проверяю…' : 'Повторить'}</button>
                </div>
              )}
              {!!libError && (
                <div className="net-err" role="alert">
                  <span>{libError}</span>
                  <button className="btn" disabled={connecting} onClick={retryLibrary}>Повторить</button>
                </div>
              )}
              <div className="rail-head"><div className="rail-title">Альбомы</div><div className="rail-more">{albums.length}</div></div>
              <div className="rail">
                {albums.map((a) => (
                  <button key={a.id} className="card" aria-label={a.name + (a.artist ? ' — ' + a.artist : '')} onContextMenu={(e) => openCtx(e, { title: a.name, artist: a.artist || '' }, { kind: 'album', albumId: a.id })} onClick={() => void playAlbum(a.id, false, a.name)}>
                    <div className="card-art">
                      <Cover src={artUrl(a.coverArt)} />
                      <span className="card-play" aria-hidden="true" />
                    </div>
                    <div className="card-title">{a.name}</div>
                    <div className="card-sub">{a.artist || (a.songCount || 0) + ' ' + plural(a.songCount || 0, 'трек', 'трека', 'треков')}</div>
                  </button>
                ))}
              </div>
              <div className="rail-head"><div className="rail-title">Все треки</div><div className="rail-more">{libItems.length}</div></div>

              {sim.length > 0 && (
                <>
                  <div className="rail-head"><div className="rail-title">Похоже по звуку</div><div className="rail-more">{sim.length}</div></div>
                  {sim.map((s) => {
                    const tags = artistTags(s.artist)
                    const candidates = simIndex.get(normWords(s.title)) || []
                    const si = candidates.find((i) => artistTags(libItems[i].artist).some((x) => tags.includes(x))) ?? -1
                    const ri = si >= 0 ? si : (candidates[0] ?? -1)
                    return (
                      <div key={'sim:' + s.artist + '|' + s.title} className="track" {...rowKeys(() => { if (ri >= 0) playItem(libItems, ri) })} onClick={() => { if (ri >= 0) playItem(libItems, ri) }} onContextMenu={(e) => { if (ri >= 0) openCtx(e, libItems[ri]) }} style={{ cursor: ri >= 0 ? 'pointer' : 'default', opacity: ri >= 0 ? 1 : 0.6 }}>
                        <div className="track-num">{Math.round(s.score * 100)}%</div>
                        <div className="cover"><Cover src={libItems[ri]?.cover} /></div>
                        <div className="track-main">
                          <div className="track-title">{s.title}</div>
                          <div className="track-sub">{s.artist} · по звучанию</div>
                        </div>
                      </div>
                    )
                  })}
                </>
              )}
              {libItems.slice(0, libShown).map((it, i) => (
                <div key={it.key} className={'track' + (current?.key === it.key ? ' current' : '')} {...rowKeys(() => playItem(libItems, i))} onClick={() => playItem(libItems, i)} onContextMenu={(e) => openCtx(e, it)}>
                  <div className="track-num">{current?.key === it.key ? <span className={'eq' + (playing ? '' : ' paused')}><i /><i /><i /><i /></span> : i + 1}</div>
                  <button className="cover cover-btn" data-ai={isAiItem(it) ? '1' : undefined} aria-label={'Все версии: ' + it.title} data-tip="Все версии трека" onClick={(e) => { e.stopPropagation(); void openSong(it.artist, it.title, it.cover, it.songId) }}><Cover src={it.cover} songId={it.songId} /></button>
                  <div className="track-main">
                    <div className="track-title">{it.title}{isAiItem(it) && <span className="ai-mark" data-tip="Сгенерировано ИИ — по тегам файла">ИИ</span>}</div>
                    <div className="track-sub">{it.artist}</div>
                  </div>
                  <SourceBadge item={it} downloaded={!!downloadedForItem(lib, it)} />
                  <button
                    className={'ghost-btn icon-btn heart' + (stars[it.songId || ''] ? ' on' : '')}
                    data-tip={stars[it.songId || ''] ? 'Убрать из избранного' : 'В избранное'}
                    aria-label={stars[it.songId || ''] ? 'Убрать из избранного' : 'В избранное'}
                    aria-pressed={!!stars[it.songId || '']}
                    onClick={(e) => { e.stopPropagation(); const s = lib.find((x) => x.id === it.songId); if (s) void toggleStar(s) }}
                  >
                    <Heart size={16} strokeWidth={STROKE} />
                  </button>
                  <div className="track-dur">{fmt(it.duration)}</div>
                </div>
              ))}
              {libItems.length > libShown && (
                <div className="lib-more">
                  <button className="btn" onClick={() => setLibShown((n) => Math.min(libItems.length, n + 100))}>
                    Показать ещё {Math.min(100, libItems.length - libShown)}
                  </button>
                </div>
              )}
            </>
          )}

          {tab === 'playlists' && (
            <>
              {likedOpen ? (
                <>
                  <div className="rail-head"><div className="rail-title">Мне нравится</div><div className="rail-more">{likedList.length} {plural(likedList.length, 'трек', 'трека', 'треков')}</div></div>
                  <div style={{ display: 'flex', gap: 10, marginBottom: 16 }}>
                    <button className="btn btn-primary" onClick={() => likedList.length && playItem(likedList.map(likedItem), 0, {label:"Любимые треки"})}>Слушать</button>
                    <button className="btn" onClick={() => setLikedOpen(false)}>← Все плейлисты</button>
                  </div>
                  {likedList.map((s, i) => (
                    <div key={s.id} className={'track' + (current?.key === likedItem(s).key ? ' current' : '')} {...rowKeys(() => playItem(likedList.map(likedItem), i, {label:"Любимые треки"}))} onClick={() => playItem(likedList.map(likedItem), i, {label:"Любимые треки"})} onContextMenu={e=>openCtx(e,likedItem(s))}>
                      <div className="track-num">{i + 1}</div>
                       <button className="cover cover-btn" aria-label={'Все версии: ' + s.title} data-tip="Все версии трека" onClick={(e) => { e.stopPropagation(); void openSong(s.artist || '', s.title || '', likedItem(s).cover, likedItem(s).songId) }}><Cover src={likedItem(s).cover} songId={likedItem(s).songId} /></button>
                      <div className="track-main">
                        <div className="track-title">{s.title}</div>
                        <div className="track-sub">{s.artist}</div>
                      </div>
                      <SourceBadge item={likedItem(s)} downloaded={!!downloadedForItem(lib, likedItem(s))} />
                      <button className="ghost-btn icon-btn heart on" aria-label="Убрать лайк" onClick={e=>{e.stopPropagation();void toggleStar(s)}}><Heart size={16}/></button>
                      <div className="track-dur">{fmt(s.duration)}</div>
                    </div>
                  ))}
                  {!likedList.length && <div className="empty">Пока пусто — нажми ♥ у трека</div>}
                </>
              ) : plOpen ? (
                <>
                  <div className="pl-hero">
                    <div className="pl-hero-art pl-art" style={monoGrad(plOpen.name)}>
                      <Cover songs={plSongs} src={'http://127.0.0.1:4540/playlist-cover?id=' + encodeURIComponent(plOpen.id) + '&v=' + coverVer} fallback={<span className="pl-mono">{monoOf(plOpen.name)}</span>} />
                    </div>
                    <div className="pl-hero-info">
                      <div className="pl-kicker">Плейлист</div>
                      <h1 className="pl-hero-title">{plOpen.name}</h1>
                      <div className="pl-hero-meta">
                        {(plQuery ? plShown.length + ' из ' + plItems.length : plSongs.length + ' ' + plural(plSongs.length, 'трек', 'трека', 'треков')) + (plTotal ? ' · ' + fmtLong(plTotal) : '')}
                      </div>
                      <div className="pl-hero-actions">
                        <button className="btn btn-primary" disabled={!plItems.length} onClick={() => plItems.length && playItem(plItems, 0)}><Play size={15} strokeWidth={STROKE} /><span>Слушать</span></button>
                        <button className="btn" disabled={!plItems.length || smartBusy} data-tip="Перемешать плейлист и вставить похожие треки между своими" onClick={() => void smartShufflePlaylist()}><Sparkles size={15} strokeWidth={STROKE} /><span>{smartBusy ? 'Смешиваю…' : 'Умное перемешивание'}</span></button>
                        <button className="ghost-btn pl-dots" aria-label="Действия с плейлистом" data-tip="Ещё" onClick={(e) => openCtxAt(e.currentTarget, { title: plOpen.name, artist: plSongs.length + ' ' + plural(plSongs.length, 'трек', 'трека', 'треков') }, { kind: 'playlistPage', pl: plOpen })}><MoreHorizontal size={18} strokeWidth={STROKE} /></button>
                        <button className="btn" data-tip="Добавить файлы с компьютера в этот плейлист" onClick={() => { pendingPl.current = plOpen.id; fileRef.current?.click() }}><FolderInput size={15} strokeWidth={STROKE} /><span>Загрузить трек</span></button>
                        <button className="btn" onClick={() => { setPlOpen(null); setPlSongs([]); setPlQuery('') }}><ChevronLeft size={15} strokeWidth={STROKE} /><span>Все плейлисты</span></button>
                        <PlaylistDownload key={plOpen.id} playlistId={plOpen.id} title={plOpen.name} trackIds={playlistDownloadIds} onRefresh={refreshYm} notify={setNote} />
                      </div>
                    </div>
                  </div>
                  <div className="pl-searchbar">
                    <div className="pl-search">
                      <Search size={16} strokeWidth={STROKE} />
                      <input
                        value={plQuery}
                        onChange={(e) => setPlQuery(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setPlQuery('') } }}
                        placeholder="Поиск трека"
                        aria-label="Найти в плейлисте"
                      />
                      {plQuery && <button className="pl-search-x" aria-label="Очистить поиск" onClick={() => setPlQuery('')}><X size={13} strokeWidth={STROKE} /></button>}
                    </div>
                  </div>
                  {plShown.map((it, i) => (
                    <div
                      key={plRowKeys[i]}
                      className={'track pl-track' + (current?.key === it.key ? ' current' : '') + (dragKey === it.key ? ' dragging' : '') + (dropKey === it.key ? ' drop-at' : '')}
                      tabIndex={0}
                      aria-label={(it.title || 'Трек') + (it.artist ? ' — ' + it.artist : '')}
                      onClick={() => playItem(plShown, i)}
                       onContextMenu={(e) => openCtx(e, it, { fromPlaylist: true, index: plSongs.findIndex((s) => songToItem(s).key === it.key) })}
                      onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (dropKey !== it.key) setDropKey(it.key) }}
                      onDragLeave={() => { if (dropKey === it.key) setDropKey(null) }}
                      onDrop={(e) => {
                        e.preventDefault()
                        const from = dragKey || e.dataTransfer.getData('text/plain')
                        setDropKey(null)
                        setDragKey(null)
                        if (from) reorderPl(from, it.key)
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') { e.preventDefault(); playItem(plShown, i); return }
                        // Клавиатурная замена перетаскиванию: Alt+↑/↓ двигает строку.
                        // При поиске порядок не трогаем — видимый список неполный.
                        if (plQuery) return
                        if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
                        e.preventDefault()
                        const j = e.key === 'ArrowUp' ? i - 1 : i + 1
                        if (j < 0 || j >= plShown.length) return
                        reorderPl(it.key, plShown[j].key)
                      }}
                    >
                      {!plQuery && (
                      <span
                        className="track-grab"
                        draggable
                        aria-label={'Перетащить «' + it.title + '»'}
                        onClick={(e) => e.stopPropagation()}
                        onDragStart={(e) => { setDragKey(it.key); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', it.key) }}
                        onDragEnd={() => { setDragKey(null); setDropKey(null) }}
                      >
                        <GripVertical size={15} strokeWidth={STROKE} />
                      </span>
                      )}
                      <div className="track-num">{current?.key === it.key ? <span className={'eq' + (playing ? '' : ' paused')}><i /><i /><i /><i /></span> : i + 1}</div>
                       <button className="cover cover-btn" aria-label={'Все версии: ' + it.title} data-tip="Все версии трека" onClick={(e) => { e.stopPropagation(); void openSong(it.artist, it.title, it.cover, it.songId) }}><Cover src={it.cover} songId={it.songId} /></button>
                      <div className="track-main">
                        <div className="track-title">{it.title}</div>
                        <div className="track-sub">{it.artist}</div>
                      </div>
                      <SourceBadge item={it} downloaded={!!downloadedForItem(lib, it)} />
                      <div className="track-dur">{fmt(it.duration)}</div>
                    </div>
                  ))}
                  {!plShown.length && (
                    <div className="empty">{plQuery ? 'Ничего не нашлось по «' + plQuery + '»' : 'Пока пусто — добавляй треки из библиотеки'}</div>
                  )}
                </>
              ) : (
                <>
                  <div className="rail-head"><div className="rail-title">Плейлисты</div><button className="btn" onClick={() => newPlaylist()}>Создать</button></div>
                  <div className="rail">
                    <button className="card" aria-label="Мне нравится" onClick={() => { setLikedOpen(true); setPlOpen(null) }}>
                      <div className="card-art pl-art">
                        <Cover songs={likedCoverSongs} src="http://127.0.0.1:4540/playlist-cover?liked=1" fallback={<span className="pl-mono">♥</span>} />
                        <span className="card-play" aria-hidden="true" />
                      </div>
                      <div className="card-title">Мне нравится</div>
                      <div className="card-sub">{likedList.length} {plural(likedList.length, 'трек', 'трека', 'треков')}</div>
                    </button>
                    {pls.map((p) => (
                      <div key={p.id} className="card-wrap pl-card">
                        <button className="card" aria-label={p.name} onContextMenu={(e) => openCtx(e, { title: p.name, artist: (p.songCount || 0) + ' ' + plural(p.songCount || 0, 'трек', 'трека', 'треков') }, { kind: 'playlist', pl: p })} onClick={() => openPlaylist(p)}>
                          <div className="card-art pl-art" style={monoGrad(p.name)}>
                            <Cover src={'http://127.0.0.1:4540/playlist-cover?id=' + encodeURIComponent(p.id) + '&v=' + coverVer} fallback={<span className="pl-mono">{monoOf(p.name)}</span>} />
                          </div>
                          <div className="card-title">{p.name}</div>
                          <div className="card-sub">{(p.songCount || 0) + ((p as any).catalogCount || 0)} {plural((p.songCount || 0) + ((p as any).catalogCount || 0), 'трек', 'трека', 'треков')}</div>
                        </button>
                        {/* Действия — соседи кнопки: вложенная кнопка ломает клики. */}
                        <div className="pl-acts">
                          <button className="pl-play" aria-label={'Слушать «' + p.name + '»'} data-tip="Слушать плейлист" onClick={() => { void playPlaylist(p) }}>
                            <Play size={18} strokeWidth={STROKE} />
                          </button>
                          <button className="pl-more" aria-label={'Действия: ' + p.name} data-tip="Действия" onClick={(e) => openCtxAt(e.currentTarget, { title: p.name, artist: (p.songCount || 0) + ' ' + plural(p.songCount || 0, 'трек', 'трека', 'треков') }, { kind: 'playlist', pl: p })}>
                            <MoreHorizontal size={16} strokeWidth={STROKE} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </>
          )}

          <YouTubeImport visible={tab === 'import'} playlists={pls} onRefresh={refreshYm} />
          {tab === 'import' && (
            <section className="import-panel">
              <div className="rail-head"><div className="rail-title">Яндекс.Музыка</div><div className="rail-more">{ymState === 'expired' ? 'токен истёк' : ymAuthed ? 'подключён' : 'нужен вход'}</div></div>
              {ymState === 'expired' && (
                <div className="offline-note">
                  <b>Токен Яндекса больше не действует.</b>
                  <span>Сессия отозвана или срок действия истёк. Снятые правообладателем записи (no-rights) сюда не относятся: для них плеер сразу ищет точную копию на YouTube и честно сообщает, если её нет. Поиск и волна работают без Яндекса, скачанное играет.</span>
                </div>
              )}
              {/* Поле импорта показываем только когда им реально можно пользоваться:
                  при мёртвом токене оно бы просто отдавало ошибку. */}
              {!ymAuthed || ymState === 'expired' ? (
                <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                  <button className="btn btn-primary" disabled={!!ymCode} onClick={async () => {
                    const r = await ymLogin()
                    if (r.error) { setNote('Не удалось получить код Яндекса. Попробуй ещё раз.'); return }
                    if (r.already) { setYmAuthed(true); setYmState('ok'); return }
                    setYmCode(r.code || '')
                    setYmUrl(r.url || '')
                  }}>{ymCode ? 'Ждём подтверждения' : ymState === 'expired' ? 'Войти заново' : 'Получить код'}</button>
                  {ymCode && <span style={{ fontSize: 20, letterSpacing: 3, color: 'var(--mango)' }}>{ymCode}</span>}
                  {ymUrl && <a href={ymUrl} target="_blank" rel="noreferrer" style={{ color: 'var(--txt-2)' }}>{ymUrl}</a>}
                </div>
              ) : (
                <p className="setting-hint">Плейлист Яндекса переносится блоком выше — вкладка «Яндекс»: поиск совпадений в каталоге и выбор песен перед добавлением в плейлист.</p>
              )}
              <div className="rail-head"><div className="rail-title">Свои файлы</div><div className="rail-more">mp3, flac, m4a, wav</div></div>
              <button className="btn" onClick={() => fileRef.current?.click()}>Выбрать файлы</button>
            </section>
          )}
          </>
          )}
        </div>
      </main>

      <footer className="player" onContextMenu={e=>current && openCtx(e,current)} onKeyDown={e=>{if(artistPage && e.key==='Escape'){e.preventDefault();e.stopPropagation();setArtistPage('')}}}>
        <div className="now" onContextMenu={e=>current && openCtx(e,current)}>
          <button className="now-cover" aria-label={current ? 'Все версии: ' + current.title : 'Ничего не играет'} data-tip={current ? 'Все версии трека' : undefined} disabled={!current} onClick={() => { if (current) void openSong(current.artist, current.title, current.cover, current.songId) }}><Cover src={current?.cover} songId={current?.songId} /></button>
          {/* Пустой плеер: одна заглушка, а не три. Без трека подпись молчит. */}
          <div className="now-info" role="group" aria-label={current ? `Очередь: ${idx + 1} из ${queue.length}` : 'Очередь пуста'}>
            <div className="now-title">{current?.title || 'Ничего не играет'}{current && downloadedForItem(lib, current) && <span className="src-badge src-downloaded" style={{ marginLeft: 8 }} title="Файл уже в библиотеке">Скачано</span>}</div>
            {current && (playing && slowStart
              ? <div className="now-sub" role="status">Загрузка трека… {waitSec} с</div>
              : <div className="now-sub mini-artists" onWheel={e=>{e.currentTarget.scrollLeft+=e.deltaY}}><ArtistLinks artist={current.artist} visit={name => { setBig(true); setArtistPage(name) }} /></div>)}
          </div>
          <button className={'ghost-btn icon-btn heart' + (liked ? ' on' : '')} data-idle={current ? undefined : ''} data-tip={liked ? 'Убрать лайк' : 'Нравится'} aria-label={liked ? 'Убрать лайк' : 'Нравится'} disabled={!currentStar} aria-pressed={liked} onClick={() => { if (currentStar) void toggleStar(currentStar) }}>
            <Heart size={18} strokeWidth={STROKE} />
          </button>
        </div>

        <div className="center">
          <div className="controls">
            <button className={'round icon-btn' + (shuffleOn ? ' on' : '')} data-tip="Перемешать" aria-label="Перемешать" aria-pressed={shuffleOn} onClick={toggleShuffle}>
              <Shuffle size={18} strokeWidth={STROKE} />
            </button>
            <button className="round icon-btn" data-tip="Предыдущий" aria-label="Предыдущий трек" onClick={() => prev(true)}><SkipBack size={20} strokeWidth={STROKE} /></button>
            <button className="play-btn" aria-busy={openingAudio} data-tip={openingAudio ? openingAudioLabel : playing ? 'Пауза' : 'Играть'} aria-label={playing ? 'Пауза' : 'Играть'} onClick={togglePlayOrStart}>{openingAudio ? <RefreshCw size={20} aria-hidden="true" /> : <PlayGlyph playing={playing} />}</button>
            <button className="round icon-btn" data-tip="Следующий" aria-label="Следующий трек" onClick={() => next(true)}><SkipForward size={20} strokeWidth={STROKE} /></button>
            <button className={'round icon-btn' + (repeat !== 'off' ? ' on' : '')} data-tip={repeat === 'one' ? 'Повтор трека' : repeat === 'all' ? 'Повтор очереди' : 'Повтор выкл'} aria-label={repeat === 'one' ? 'Повтор трека' : repeat === 'all' ? 'Повтор очереди' : 'Повтор выключен'} aria-pressed={repeat !== 'off'} onClick={() => setRepeat((v) => (v === 'off' ? 'all' : v === 'all' ? 'one' : 'off'))}>
              {repeat === 'one' ? <Repeat1 size={18} strokeWidth={STROKE} /> : <Repeat size={18} strokeWidth={STROKE} />}
            </button>
          </div>
          <div className="progress">
            <span className="time" ref={playerTimeRef}>{current ? fmt(posRef.current) : ''}</span>
            <div
              ref={playerBarRef}
              className="bar"
              data-idle={current ? undefined : ''}
              style={{ ['--p' as any]: (dur ? (posRef.current / dur) * 100 : 0) + '%' }}
              role="slider"
              tabIndex={0}
              aria-label="Позиция воспроизведения"
              aria-valuemin={0}
              aria-valuemax={Math.max(1, Math.round(dur || current?.duration || 0))}
              aria-valuenow={Math.min(Math.round(posRef.current), Math.max(1, Math.round(dur || current?.duration || 0)))}
              aria-valuetext={fmt(posRef.current) + ' из ' + fmt(dur || current?.duration)}
              onClick={seek}
              onKeyDown={seekKey}
            ><i style={{ width: dur ? (posRef.current / dur) * 100 + '%' : '0%' }} /></div>
            <span className="time">{current ? (dur || current.duration ? fmt(dur || current.duration) : '—:—') : ''}</span>
          </div>
        </div>

        <button type="button" className="player-more" aria-expanded={playerMore} aria-controls="player-tools" onClick={() => setPlayerMore(v => !v)}>
          {playerMore ? 'Скрыть' : 'Ещё'}
        </button>
        <div className="right" id="player-tools">
          <button className="round icon-btn" data-tip="Эквалайзер" aria-label="Эквалайзер" aria-expanded={eqOpen} onClick={() => { setEqOpen((v) => !v); setDlOpen(false) }}>
            <AudioLines size={18} strokeWidth={STROKE} />
          </button>
          <button className="round icon-btn" data-tip="Загрузки" aria-label="Загрузки" aria-expanded={dlOpen} onClick={() => { setDlOpen((v) => !v); setEqOpen(false) }} style={{ position: 'relative' }}>
            <Download size={18} strokeWidth={STROKE} />
            {dlActive > 0 && <span className="dl-count" style={{ position: 'absolute', top: -2, right: -4 }}>{dlActive}</span>}
          </button>
          <button className="expand-btn" data-tip="Большой экран" data-tip-left aria-label="Открыть большой экран" onClick={() => setBig(true)}>
            <Maximize2 size={18} strokeWidth={STROKE} />
          </button>
          <div className="vol">
            <button type="button" className="volume-toggle" aria-label={volume?'Выключить звук':'Включить звук'} aria-pressed={volume===0} onClick={()=>{
              if(volume>0){beforeMute.current=volume;setVolume(0)}else setVolume(beforeMute.current)
            }}>{volume ? <Volume2 size={20}/> : <VolumeX size={20}/>}</button>
            <Volume2 size={16} strokeWidth={STROKE} />
            <input aria-label="Громкость" type="range" min={0} max={1} step={0.01} value={volume} onChange={(e) => setVolume(Number(e.target.value))} />
          </div>
        </div>

        <audio
          ref={audio}
          crossOrigin="anonymous"
          preload="auto"
          onTimeUpdate={(e) => {
            const t = e.currentTarget.currentTime
            if (!current || srcKeyRef.current !== current.key) return
            showPos(t)
            if (!playing || t <= 0) return
            if (t > lastProgress.current) {
              if (okStartRef.current !== current.key) {
                okStartRef.current = current.key
                recordPlaybackStat('ok', e.currentTarget.src.includes('/audio?u=') ? 'stream' : 'cache')
              }
              setNote((prev) => prev.startsWith('Не удалось') || prev.startsWith('Потоки недоступны') ? '' : prev)
              if (slowStart) setSlowStart(false)
              if (!e.currentTarget.seeking) {
                buffering.current = false
                traceStage('progress')
              }
              startConfirmed.current = true
              clearTimeout(startTimer.current)
              clearTimeout(retryTimer.current)
              lastProgress.current = t
              recovering.current = false
              if (t >= 2 && failCountRef.current) {
                failCountRef.current = 0
                if (current) unavailable.current.delete(aiKeyOf(current.artist, current.title))
              }
              watchProgress()
            } else if (t < lastProgress.current) lastProgress.current = t
            markStart(t)
          }}
          onLoadedMetadata={(e) => {
            const a = e.currentTarget
            if (!current || srcKeyRef.current !== current.key) return
            if (videoOf(current) && current.duration && current.duration > 0 && Number.isFinite(a.duration) &&
                Math.abs(a.duration - current.duration) > Math.max(3, current.duration * 0.02)) {
              traceStage('error')
              srcKeyRef.current = ''
              selectedStart.current = current.key
              attempt.current++
              a.pause()
              setPlaying(false)
              setNote(`Длительность YouTube не совпала: ${fmt(a.duration)} вместо ${fmt(current.duration)}. Воспроизведение остановлено`)
              return
            }
            if (Number.isFinite(a.duration) && a.duration > 0) setDur(a.duration)
            const at = resumeAfterError.current
            resumeAfterError.current = 0
            if (at > 0 && at < a.duration) a.currentTime = at
          }}
          onPlaying={() => {
            if (!playing || srcKeyRef.current !== current?.key) return
            traceStage('playing')
            startConfirmed.current = true
            clearTimeout(startTimer.current)
            // A late playing at zero must not cancel recovery. timeupdate cancels it on progress.
            if (stallRef.current === undefined) watchProgress()
            markStart(audio.current?.currentTime || 0)
          }}
          onEnded={(e) => {
            if (!playing || !current || srcKeyRef.current !== current.key || (waitingForSelection() && !startConfirmed.current)) return
            if (waitingForSelection() && e.currentTarget.ended && !lastProgress.current && !e.currentTarget.currentTime) {
              stopFailedStart('Поток завершился до начала воспроизведения')
              return
            }
            if (current && startRef.current.key === current.key && srcKeyRef.current === current.key && !e.currentTarget.error && !recovering.current) {
              const heard = heardSeconds(e.currentTarget)
              const total = e.currentTarget.duration || current.duration
              if (heard > 0 && (!total || heard >= total / 2)) {
                listen(current, 'finish', heard, total)
                if (current.ymId && !previewRef.current) hubFeedback(current.ymId, 'trackFinished')
              }
              startRef.current = { key: '', at: 0 }
            }
            next()
          }}
          onWaiting={() => {
            if (!playing || srcKeyRef.current !== current?.key) return
            buffering.current = true
            if (startConfirmed.current && current) {
              const n = stallCountRef.current.key === current.key ? stallCountRef.current.n : 0
              stallCountRef.current = { key: current.key, n: n + 1 }
            }
          }}
          onStalled={() => {
            if (!audio.current || !playing) return
            if (stallRef.current === undefined) watchProgress()
          }}
          onError={async () => {
            const a = audio.current
            if (!a || !playing || !current || srcKeyRef.current !== current.key) return
            if (offlineRef.current) { failAudio('Файл недоступен'); return }
            if (current.exactRecording) { failAudio('Запись недоступна'); return }
            if (current.songId) { failAudio('Не удалось открыть скачанный файл'); return }
            buffering.current = true
            traceStage('error')
            clearTimeout(stallRef.current)
            if (previewRef.current) { clearTimeout(startTimer.current); failAudio('Превью не открылось'); return }
            if (await resumeLocalCopy(a, current) !== 'miss') return
            // Смена src сбрасывает позицию. Если резерв не открылся, сохраняем её и для повтора.
            if (waveQueue && startConfirmed.current && a.currentTime > 0) resumeAfterError.current = a.currentTime
            if (waveQueue && !waitingForSelection() && explicitPick.current !== current?.key && readyIndex() >= 0 && !failCountRef.current) {
              failAudio('Поток недоступен')
              return
            }
            const request = ++attempt.current
            const handleAgeRejection = async (response: Response | null | undefined, active: () => boolean) => {
              if (response?.status !== 403 || (await response.json().catch(() => null))?.code !== 'YT_AGE_REQUIRED' || !active()) return false
              if (waveQueue && !waitingForSelection() && explicitPick.current !== current?.key) {
                failLatest.current('YouTube требует подтверждение возраста')
              } else {
                stopFailedStart('YouTube требует подтверждение возраста. Доступный поток не найден.', false)
              }
              return true
            }
            // Файл из кэша не открылся (502/сеть) — пробуем прямой стрим один раз.
            const recoverSelected = async () => {
              const file = tracedFile(current)
              const active = () => request === attempt.current && audio.current === a && playbackIntent.current.playing &&
                !pendingNextRef.current && !startConfirmed.current && !offlineRef.current
              let missing = 0
              while (active()) {
                const result = await fetch(file + '&prepare=complete', { cache: 'no-store', signal: AbortSignal.timeout(1000) }).catch(() => null)
                if (!active()) return
                if (result?.status === 403 && await handleAgeRejection(result, active)) return
                if (!active()) return
                if (result?.status === 204) {
                  attempt.current++
                  a.src = file
                  a.play().catch(() => {})
                  setNote('Запускаю трек из кэша')
                  return
                }
                if (!waitingForSelection() || !waveDeadline.current || Date.now() >= waveDeadline.current ||
                    !result || ![202, 404].includes(result.status)) break
                // A transient 404 is possible during publication. Repeated misses mean no writer remains.
                missing = result.status === 404 ? missing + 1 : 0
                if (missing >= 3 && Date.now() + 4000 < waveDeadline.current) break
                await new Promise(resolve => window.setTimeout(resolve, 400))
              }
              if (active()) {
                if (ymUnavailableKey.current && current?.key === ymUnavailableKey.current) {
                  if (waveQueue && !waitingForSelection() && explicitPick.current !== current?.key) {
                    failedTrack()
                    if (++failCountRef.current >= 5) {
                      setPlaying(false)
                      setNote('Пять треков подряд не запустились — проверьте подключение и нажмите Play')
                    } else next()
                  } else stopFailedStart('Не удалось открыть: запись снята на Яндексе, точной копии на YouTube не нашлось')
                  return
                }
                attempt.current++
                failLatest.current('Не удалось открыть поток')
              }
            }
            if (!startConfirmed.current && waitingForSelection() && waveDeadline.current) {
              playbackIssue(current, 'play', a.error ? `media_${a.error.code}` : 'start_failed', undefined, new URL(tracedFile(current), location.href).searchParams.get('trace') ?? undefined)
            }
            // Обратный порядок нужен ровно на этот случай: стрим быстрее отдаёт
            // первые байты, но на медленном канале обрывается, поэтому он второй.
            if (current && current.artist && current.title && streamFallbackRef.current !== current.key + ':stream') {
              streamFallbackRef.current = current.key + ':stream'
              watchAudioStart()
              // После таймаута Hub уже начатая запись может завершиться раньше старта резерва.
              const file = tracedFile(current)
              let availability: Promise<Response | null> | undefined
              if (!startConfirmed.current && (a.src === file || a.src === file + '&retry=1')) {
                if (!videoOf(current)) availability = fetch(file + '&prepare=availability', { cache: 'no-store', signal: AbortSignal.timeout(250) }).catch(() => null)
                // При смене задания Hub может кратко вернуть 404 до публикации файла.
                void (async () => {
                  const active = () => request === attempt.current && audio.current === a &&
                    playbackIntent.current.playing && !pendingNextRef.current && !startConfirmed.current
                  // Пока резерв молчит, проверяем готовность до штатного таймаута старта.
                  for (let delay = 0; active(); delay = Math.min(2000, delay * 2 || 500)) {
                    if (delay) await new Promise(resolve => window.setTimeout(resolve, delay))
                    if (!active()) return
                    const result = await fetch(file + '&prepare=complete', { cache: 'no-store' })
                    if (!active() || !result) return
                    if (result.status === 403 && await handleAgeRejection(result, active)) return
                    if (!active()) return
                    if (result.status === 424 && !videoOf(current)) {
                      attempt.current++
                      clearTimeout(startTimer.current)
                      clearTimeout(retryTimer.current)
                      if (waveQueue && failCountRef.current > 0) {
                        stopFailedStart(current.source === 'deezer' || current.source === 'itunes' ? 'Полная версия не найдена в доступных источниках' : 'Трек временно недоступен')
                      } else if (waitingForSelection() || explicitPick.current === current?.key || !waveQueue || repeat !== 'off' || waveSeed?.kind === 'playlist') {
                        setPlaying(false)
                        setNote(current.source === 'deezer' || current.source === 'itunes'
                          ? 'Полная версия не найдена в доступных источниках. Нажмите «Играть», чтобы повторить'
                          : 'Трек временно недоступен. Нажмите «Играть», чтобы повторить')
                      } else {
                        failedTrack()
                        if (++failCountRef.current >= 5) {
                          setPlaying(false)
                          setNote('Пять треков подряд не запустились — проверьте подключение и нажмите Play')
                        } else next()
                      }
                      return
                    }
                    if (result.status === 202 || result.status === 404) continue
                    if (result.status !== 204) return
                    attempt.current++
                    a.src = file
                    a.play().catch(() => {})
                    setNote('Запускаю трек из кэша')
                    return
                  }
                })().catch(() => { /* При отказе проверки остаётся прямой поток. */ })
              }
              void (async () => {
                // Быстрый локальный ответ о промахе не должен запускать тот же поиск второй раз.
                if ((await availability)?.status === 424) return
                if (offlineRef.current || request !== attempt.current || !playbackIntent.current.playing) return
                const direct = await hubYtUrl(current.artist, current.title, videoOf(current)).catch(() => '')
                if (offlineRef.current || request !== attempt.current || !audio.current) return
                if (!direct) {
                  if (ymUnavailableKey.current && current.key === ymUnavailableKey.current) {
                    stopFailedStart('Не удалось открыть: запись снята на Яндексе, точной копии на YouTube не нашлось')
                  } else if (waitingForSelection() && waveDeadline.current && !startConfirmed.current) {
                    await recoverSelected()
                  } else { attempt.current++; failAudio('Не удалось открыть поток') }
                  return
                }
                audio.current.src = 'http://127.0.0.1:4540/audio?u=' + encodeURIComponent(direct)
                audio.current.play().catch(() => {})
                setNote('Файл не открылся — пробую поток')
              })()
              return
            }
            if (!startConfirmed.current && !previewRef.current && streamFallbackRef.current === current.key + ':stream' &&
                a.src.startsWith('http://127.0.0.1:4540/audio?')) {
              watchAudioStart()
              void recoverSelected()
              return
            }
            // Станция: превью не играем, трек пропускается. failAudio ниже
            // сделает одну попытку (хаб мог быть занят), потом next().
            if (!startConfirmed.current && waitingForSelection() && waveDeadline.current) {
              void recoverSelected()
              return
            }
            if (stationModeRef.current || waveQueue || waitingForSelection() || explicitPick.current === current.key) {
              failAudio('Не удалось открыть поток')
              return
            }
            failAudio(current.source === 'deezer' || current.source === 'itunes'
              ? 'Полная версия не найдена в доступных источниках'
              : 'Не удалось открыть поток')
          }}
        />
      </footer>

      {eqOpen && (
        <div className="eq-panel">
          <div className="eq-head">
            <span>Эквалайзер</span>
            <button type="button" role="switch" aria-label="Эквалайзер" aria-checked={eqOn} className={'switch' + (eqOn ? ' on' : '')} onClick={() => setEqOn((v) => !v)}><i /></button>
          </div>
          <div className="eq-body">
            <div className="eq-axis"><span>+12</span><span>0</span><span>−12</span></div>
            <div className="eq-bands">
              <div className="eq-band pre">
                <b>{Math.round(pre * 100)}%</b>
                <input type="range" aria-label="Уровень предусиления" aria-valuetext={`${Math.round(pre * 100)}%`} min={0.2} max={2} step={0.05} value={pre} onChange={(e) => setPre(Number(e.target.value))} />
                <span>уровень</span>
              </div>
              {EQ_BANDS.map((f, i) => (
                <div key={f} className="eq-band">
                  <b>{eq[i] > 0 ? '+' + eq[i] : eq[i]}</b>
                  <input type="range" aria-label={`${f} Гц`} aria-valuetext={`${eq[i]} дБ`} min={-12} max={12} step={1} value={eq[i]} onChange={(e) => { const v = [...eq]; v[i] = Number(e.target.value); setEq(v) }} />
                  <span>{f >= 1000 ? f / 1000 + 'k' : f}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="eq-presets">
            {Object.keys(EQ_PRESETS).map((p) => (
              <button key={p} className={'chip' + (JSON.stringify(eq) === JSON.stringify(EQ_PRESETS[p]) ? ' on' : '')} onClick={() => setEq(EQ_PRESETS[p])}>{p}</button>
            ))}
          </div>
        </div>
      )}

      {settingsOpen && (
        <>
          <div className="pick-back" onClick={() => setSettingsOpen(false)} />
          <div className="settings-panel" ref={setRef} role="dialog" aria-label="Настройки" aria-modal="true" tabIndex={-1} onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setSettingsOpen(false) } }}>
            <div className="set-head"><span>Настройки</span><button className="set-x" aria-label="Закрыть настройки" onClick={() => setSettingsOpen(false)}><X size={18} strokeWidth={STROKE} /></button></div>
            <div className="set-status" aria-label="Состояние сервисов">
              <div className="dot-row"><span className={'dot ' + (online ? 'ok' : online === false ? 'bad' : '')} /><span>Navidrome</span></div>
              <div className="dot-row"><span className={'dot ' + (hubOk ? 'ok' : hubOk === false ? 'bad' : '')} /><span>Hub</span></div>
              <div className="dot-row" data-tip={ymState === 'expired' ? 'Сессия Яндекса истекла — автопродление не удалось (нужен вход с сохранением refresh_token). Войди заново во вкладке «Импорт»' : ymAuthed ? 'Яндекс подключён' : 'Яндекс не подключён — импорт недоступен'}>
                <span className={'dot ' + (ymState === 'expired' ? 'bad' : ymAuthed ? 'ok' : 'idle')} />
                <span>Яндекс{ymState === 'expired' ? ' — истёк' : ''}</span>
              </div>
            </div>
            <div className="settings-scroll">
            <h3 className="set-group">Оформление</h3>
            <div className="set-row">
              <span>Тема</span>
              <div className="seg">
                <button className={'seg-btn' + (theme === 'graphite' ? ' on' : '')} onClick={() => setTheme('graphite')}>Графит</button>
                <button className={'seg-btn' + (theme === 'black' ? ' on' : '')} onClick={() => setTheme('black')}>Чёрная</button>
                <button className={'seg-btn' + (theme === 'white' ? ' on' : '')} onClick={() => setTheme('white')}>Белая</button>
                <button className={'seg-btn' + (theme === 'glass' ? ' on' : '')} onClick={() => setTheme('glass')}>Стеклянная</button>
              </div>
            </div>
            <div className="set-row">
              <span>Акцент</span>
              <div className="accents">
                {ACCENTS.map((a) => (
                  <button
                    key={a.id}
                    className={'accent-dot' + (accent === a.color ? ' on' : '')}
                    style={{ background: a.color }}
                    title={a.name}
                    aria-label={'Акцент: ' + a.name}
                    aria-pressed={accent === a.color}
                    onClick={() => { setPickerOpen(false); setAccent(a.color) }}
                  />
                ))}
                <button className={'accent-dot set-spectrum' + (!ACCENTS.some(a => a.color === accent) ? ' on' : '')}
                  title="Свой цвет" aria-label="Свой цвет" aria-expanded={pickerOpen}
                  onClick={() => setPickerOpen(open => !open)} />
              </div>
            </div>
            {pickerOpen && <AccentPicker value={accent} onChange={setAccent} />}
            <h3 className="set-group">Воспроизведение</h3>
            <div className="set-row">
              <SettingHint label="Качество звука">«Высокое» — для лучшего звучания. «Эконом» расходует меньше интернет-трафика.</SettingHint>
              <div className="seg">
                <button className={'seg-btn' + (quality === 'high' ? ' on' : '')} onClick={() => setQuality('high')}>Высокое</button>
                <button className={'seg-btn' + (quality === 'eco' ? ' on' : '')} onClick={() => setQuality('eco')}>Эконом</button>
              </div>
            </div>
            <div className="set-row">
              <SettingHint label="Плавное начало">При запуске трека громкость плавно поднимается до выбранного уровня. Если выключено, трек сразу играет на выбранной громкости. Внутри одного альбома подъём не делается — соседние треки звучат слитно.</SettingHint>
              <button type="button" role="switch" aria-label="Плавное начало" aria-checked={crossfade > 0} className={'switch' + (crossfade > 0 ? ' on' : '')} onClick={() => setCrossfade(crossfade > 0 ? 0 : 2)}><i /></button>
            </div>
            <h3 className="set-group">Персонализация</h3>
            <div className="set-row">
              <button className="btn" disabled={offline} onClick={() => { setSettingsOpen(false); setSetup('manual') }}>Уточнить музыкальный вкус</button>
            </div>
            <details className="set-fold" onToggle={e => { if (e.currentTarget.open) void hubTaste().then(setTaste) }}>
              <summary>Рекомендации · Мой музыкальный вкус</summary>
              <TasteSummary taste={taste} />
            <div className="set-row">
              <span>Реже в волне</span>
              <div className="seg">
                {[['ru', 'Русский'], ['en', 'Английский']].map(([code, label]) => (
                  <button
                    key={code}
                    className={'seg-btn' + (langBans.includes(code) ? ' on' : '')}
                    aria-pressed={langBans.includes(code)}
                    onClick={() => void toggleLangBan(code, label)}
                  >{langBans.includes(code) ? 'реже: ' + label.toLowerCase() : label}</button>
                ))}
              </div>
            </div>
            <div className="set-note">Автоматически: после 2 прослушиваний артиста за сутки или 3 за неделю он реже появляется в волне. Чужие для твоего вкуса регионы и жанры, которые ты стабильно пропускаешь, тоже уходят вниз. Жанры и артисты из плейлистов учитываются, но сами треки плейлистов играют как раньше.</div>
            </details>
            <details className="set-fold" onToggle={(e) => { const open = e.currentTarget.open; setSkipsOpen(open); if (open) void loadSkips() }}>
              <summary>Частые скипы</summary>
              {skipsOpen && <>
              <div className="set-note">Треки, которые ты чаще всего пропускаешь. Можно отложить на 30 дней, сделать артиста реже или убрать трек из рекомендаций.</div>
              {skipsBusy && !skips && <div className="set-note" role="status">Считаю…</div>}
              {skips && !skips.length && <div className="set-note">Пока нечего показать — скипов ещё мало.</div>}
              {skips && skips.length > 0 && (
                <div className="skip-list">
                  {skips.map((row) => (
                    <div key={row.key} className="skip-row">
                      <div className="skip-row-main">
                        <div className="skip-title">{row.title}</div>
                        <div className="skip-meta">{row.artist} · пропущен {row.skips} из {Math.max(row.starts, row.skips, 1)} · {Math.round(row.skipRate * 100)}%</div>
                      </div>
                      <div className="skip-actions">
                        <button className="btn" onClick={() => void skipAction(row, 'snooze')}>Не сейчас</button>
                        <button className="btn" onClick={() => void skipAction(row, 'snooze-artist')}>Скрыть артиста</button>
                        <button className="btn" onClick={() => void skipAction(row, 'less')}>Реже артист</button>
                        <button className="btn" onClick={() => void skipAction(row, 'dislike')}>Убрать трек</button>
                      </div>
                    </div>
                  ))}
                  <div className="set-row">
                    <span>Скипы за последние 4 месяца</span>
                    <button className="btn" disabled={skipsBusy} onClick={() => void loadSkips()}>{skipsBusy ? 'Считаю…' : 'Обновить'}</button>
                  </div>
                </div>
              )}
              </>}
            </details>
            <details className="set-fold" onToggle={(e) => { const open = e.currentTarget.open; setExtOpen(open); if (open) void loadExternal() }}>
              <summary>Третий источник · ListenBrainz и Last.fm</summary>
              {extOpen && <>
              <div className="set-note">Необязательно. Волна добавит советы похожих слушателей с пометкой источника. Дослушанные и лайкнутые треки можно отправлять в ListenBrainz — токен хранится только на этом компьютере и не показывается в интерфейсе.</div>
              <div className="set-row ext-field">
                <label htmlFor="ext-lb-user">Пользователь ListenBrainz</label>
                <input id="ext-lb-user" className="ext-input" value={extUser} onChange={(e) => setExtUser(e.target.value)} placeholder="например, rob" autoComplete="off" spellCheck={false} />
              </div>
              <div className="set-row ext-field">
                <label htmlFor="ext-lb-token">Токен ListenBrainz {extState?.hasListenBrainzToken ? '· сохранён' : '· не задан'}</label>
                <input id="ext-lb-token" type="password" className="ext-input" value={extLbToken} onChange={(e) => setExtLbToken(e.target.value)} placeholder={extState?.hasListenBrainzToken ? 'оставь пустым, чтобы не менять' : 'для отправки прослушиваний'} autoComplete="new-password" />
              </div>
              <div className="set-row ext-field">
                <label htmlFor="ext-lastfm">API-ключ Last.fm {extState?.hasLastFmKey ? '· сохранён' : '· не задан'}</label>
                <input id="ext-lastfm" type="password" className="ext-input" value={extLastfm} onChange={(e) => setExtLastfm(e.target.value)} placeholder={extState?.hasLastFmKey ? 'оставь пустым, чтобы не менять' : 'для советов Last.fm'} autoComplete="new-password" />
              </div>
              <div className="set-row">
                <span>Ключи хранятся только на этом компьютере</span>
                <span className="ext-buttons">
                  <button className="btn btn-primary" disabled={extBusy} onClick={() => void saveExternal()}>{extBusy ? 'Сохраняю…' : 'Сохранить'}</button>
                  <button className="btn" disabled={extBusy || (!extState?.hasListenBrainzToken && !extState?.hasLastFmKey)} onClick={() => void clearExternalKeys()}>Забыть ключи</button>
                </span>
              </div>
              </>}
            </details>
            {'__TAURI_INTERNALS__' in window && <>
              <DiscordSettings enabled={discordEnabled} change={on=>{localStorage.setItem('mango.discordEnabled',on?'1':'0');setDiscordEnabled(on)}}/>
            </>}
            <h3 className="set-group">Приложение</h3>
            {'__TAURI_INTERNALS__' in window && <>
              <ProfileBackup />
              <Updates />
            </>}
            <details className="set-fold"><summary>Дополнительно</summary>
              <div className="set-row">
                <span>Источники</span>
                <button className="btn" onClick={() => { setSettingsOpen(false); setSrcOpen(true) }}>Проверить</button>
              </div>
              <HardwareSettings />
            </details>
            </div>
          </div>
        </>
      )}

      {copyTo && (
        <>
          <div className="pick-back" onClick={() => setCopyTo(null)} onContextMenu={(e) => { e.preventDefault(); setCopyTo(null) }} />
          <div className="pick-menu pl-pick-menu" role="menu" tabIndex={-1} aria-label="Добавить в другой плейлист" style={{ left: 300, top: 200 }} onKeyDown={menuNav}>
            <div className="pick-head">Добавить в другой плейлист</div>
            <div className="pick-list">
              {pls.filter((p2) => p2.id !== copyTo.id).map((p2) => (
                <button key={p2.id} className="pick-row" onClick={() => { const from = copyTo; setCopyTo(null); void copyPlaylistTo(from, p2) }}>
                  <span className="pick-art" aria-hidden="true"><ListMusic size={15} strokeWidth={1.8} /></span>
                  <span className="pick-name">{p2.name}</span>
                  {p2.songCount != null && <span className="pick-count">{p2.songCount}</span>}
                </button>
              ))}
              {!pls.filter((p2) => p2.id !== copyTo.id).length && <div className="pick-empty">Других плейлистов нет</div>}
            </div>
          </div>
        </>
      )}

      {plPick && (
        <>
          <div className="pick-back" onClick={() => setPlPick(null)} onContextMenu={(e) => { e.preventDefault(); setPlPick(null) }} />
          <div className="pick-menu pl-pick-menu" ref={pickRef} role="menu" tabIndex={-1} aria-label="В плейлист" onKeyDown={menuNav} style={{ left: Math.min(plPickAt.x, Math.max(16, window.innerWidth - 272)), top: Math.min(plPickAt.y, Math.max(16, window.innerHeight - 150 - Math.min(pls.length, 8) * 46)) }}>
            <div className="pick-head">В плейлист</div>
            <div className="pick-list">
              {pls.map((p2) => {
                const inList = plPickIn.has(p2.id)
                return (
                <button key={p2.id} className={'pick-row' + (inList ? ' on' : '')} aria-pressed={inList} title={inList ? 'Убрать из плейлиста' : 'Добавить в плейлист'} onClick={() => toggleInPlaylist(p2, plPick)}>
                  <span className="pick-art" aria-hidden="true"><ListMusic size={15} strokeWidth={1.8} /></span>
                  <span className="pick-name">{p2.name}</span>
                  {p2.songCount != null && <span className="pick-count">{p2.songCount}</span>}
                  {inList && <Check className="pick-check" size={15} strokeWidth={2.6} aria-label="Уже в плейлисте" />}
                </button>
                )
              })}
              {!pls.length && <div className="pick-empty">Плейлистов пока нет</div>}
            </div>
            <div className="ctx-sep" />
            <button className="pick-row pick-new" onClick={() => { const it = plPick; setPlPick(null); newPlaylist(it || undefined) }}>
              <span className="pick-art pick-art-new" aria-hidden="true"><Plus size={15} strokeWidth={2.2} /></span>
              <span className="pick-name">Новый плейлист</span>
            </button>
          </div>
        </>
      )}

      {ctxMenu && (
        <>
          <div className="pick-back" onClick={() => setCtxMenu(null)} onContextMenu={(e) => { e.preventDefault(); setCtxMenu(null) }} />
          <div
            className="ctx-menu"
            ref={ctxMenuRef}
            role="menu"
            tabIndex={-1}
            aria-label="Действия"
            onKeyDown={(e) => { if (e.key === 'Tab') { e.preventDefault(); setCtxMenu(null) } else menuNav(e) }}
            style={{
              maxWidth: 'calc(100vw - 24px)', maxHeight: 'calc(100vh - 24px)', overflow: 'auto', boxSizing: 'border-box',
               left: ctxMenu.x,
               top: ctxMenu.y,
            }}
          >
            {(ctxMenu.kind === 'playlist' || ctxMenu.kind === 'playlistPage') && ctxMenu.pl ? (
              <>
                {/* Одно меню на два входа: «⋯» на карточке в списке и «⋯» в шапке
                    открытого плейлиста. «Открыть» имеет смысл только снаружи. */}
                {ctxMenu.kind === 'playlist' && (
                  <button className="ctx-row" role="menuitem" onClick={() => { const c = ctxMenu; setCtxMenu(null); if (c?.pl) openPlaylist(c.pl) }}><FolderOpen size={15} strokeWidth={STROKE} /><span>Открыть</span></button>
                )}
                <button className="ctx-row" role="menuitem" onClick={() => { setCtxMenu(null); void enqueuePlaylist('end', ctxMenu.kind === 'playlist' ? ctxMenu.pl : undefined) }}><ListPlus size={15} strokeWidth={STROKE} /><span>В очередь</span></button>
                <button className="ctx-row" role="menuitem" onClick={() => { const c = ctxMenu; setCtxMenu(null); if (c?.pl) renamePlaylistAsk(c.pl) }}><Pencil size={15} strokeWidth={STROKE} /><span>Переименовать…</span></button>
                <button className="ctx-row" role="menuitem" onClick={() => { const c = ctxMenu; setCtxMenu(null); if (c?.pl) playlistCoverAsk(c.pl) }}><ImageIcon size={15} strokeWidth={STROKE} /><span>Своя обложка…</span></button>
                <button className="ctx-row" role="menuitem" onClick={() => {
                  const c = ctxMenu
                  if (!c?.pl) return
                  const was = pinned.includes(c.pl.id)
                  setCtxMenu(null)
                  togglePin(c.pl.id)
                  setNote(was ? 'Плейлист откреплён от сайдбара' : 'Плейлист закреплён в сайдбаре')
                }}><Pin size={15} strokeWidth={STROKE} /><span>{pinned.includes(ctxMenu.pl.id) ? 'Открепить от сайдбара' : 'Закрепить в сайдбаре'}</span></button>
                <div className="ctx-sep" />
                <button className="ctx-row" role="menuitem" onClick={() => { const c = ctxMenu; setCtxMenu(null); if (c?.pl) setCopyTo(c.pl) }}><ListPlus size={15} strokeWidth={STROKE} /><span>Добавить в другой плейлист…</span></button>
                <button className="ctx-row" role="menuitem" onClick={() => { const c = ctxMenu; setCtxMenu(null); if (c?.pl) void waveByPlaylist(c.pl) }}><Waves size={15} strokeWidth={STROKE} /><span>Моя волна по плейлисту</span></button>
                <div className="ctx-sep" />
                <button className="ctx-row" role="menuitem" onClick={() => { const c = ctxMenu; const pl = c?.pl; setCtxMenu(null); if (pl) void enqueuePlaylist('next', pl) }}><ListPlus size={15} strokeWidth={STROKE} /><span>Играть следующим</span></button>
                <button className="ctx-row" role="menuitem" onClick={() => { const c = ctxMenu; const pl = c?.pl; setCtxMenu(null); if (pl) void enqueuePlaylist('end', pl) }}><Plus size={15} strokeWidth={STROKE} /><span>Добавить в конец очереди</span></button>
                <div className="ctx-sep" />
                <button className="ctx-row danger" role="menuitem" onClick={() => {
                  const c = ctxMenu
                  if (!c?.pl) return
                  const pl = c.pl
                  setCtxMenu(null)
                  setAsk({
                    text: 'Удалить плейлист «' + pl.name + '»?',
                    hint: 'Треки останутся в библиотеке — удалится только список.',
                    ok: 'Удалить',
                    run: async () => {
                      try {
                        await deletePlaylist(pl.id)
                        await deleteCatalogPlaylist(pl.id)
                        setPls(await playlists())
                        if (plOpen?.id === pl.id) { setPlOpen(null); setPlSongs([]); setPlQuery('') }
                        setNote('Плейлист удалён')
                      } catch (e) { setNote(String(e)) }
                    },
                  })
                }}><Trash2 size={15} strokeWidth={STROKE} /><span>Удалить плейлист</span></button>
              </>
            ) : ctxMenu.kind === 'album' && ctxMenu.albumId ? (
              <>
                <button className="ctx-row" role="menuitem" onClick={async () => {
                  const id = ctxMenu?.albumId
                  setCtxMenu(null)
                  if (!id) return
                  await playAlbum(id, false, ctxMenu?.item.title)
                }}><Play size={15} strokeWidth={STROKE} /><span>Слушать альбом</span></button>
                <button className="ctx-row" role="menuitem" onClick={async () => {
                  const id = ctxMenu?.albumId
                  setCtxMenu(null)
                  if (!id) return
                  await playAlbum(id, true, ctxMenu?.item.title)
                }}><Shuffle size={15} strokeWidth={STROKE} /><span>Перемешать альбом</span></button>
              </>
            ) : (
              <>
                <button className="ctx-row" role="menuitem" onClick={() => {
                  const c = ctxMenu
                  if (!c) return
                  const it = c.item
                  const base: (Item | PickItem)[] = c.fromPlaylist && plShown.length
                    ? plShown
                    : tab === 'playlists' && likedOpen && likedList.length
                      ? likedList.map(likedItem)
                      : tab === 'library' && libItems.length
                        ? libItems
                        : tab === 'search' && visibleSearchResults.length
                          ? visibleSearchResults.map(searchItem)
                          : tab === 'charts' && chartItems.length
                            ? chartItems
                            : queue.some(q => q.key === it.key)
                              ? queue
                              : [it]
                  const mapped: Item[] = base.map((x) => ({ ...x, key: x.key || 'ctx:' + (x.title || '') + '|' + (x.artist || '') })) as Item[]
                  const i = mapped.findIndex((x) => (!!it.key && x.key === it.key) || (!!it.songId && x.songId === it.songId))
                  setCtxMenu(null)
                  playItem(mapped, i >= 0 ? i : 0)
                }}><Play size={15} strokeWidth={STROKE} /><span>Играть</span></button>
                <button className="ctx-row" role="menuitem" onClick={() => { setCtxMenu(null); playNext(ctxMenu.item) }}><ListPlus size={15} strokeWidth={STROKE} /><span>Следующим</span></button>
                <button className="ctx-row" role="menuitem" onClick={() => { const c = ctxMenu; if (!c) return; setCtxMenu(null); if (!c.item.songId && !requireNetwork()) return; setQueue(q => [...q, { ...c.item, key: c.item.key || 'ctx:' + (c.item.title || '') + '|' + (c.item.artist || '') }]); setNote('В очереди: ' + (c.item.title || 'трек')) }}><ListPlus size={15} strokeWidth={STROKE} /><span>В очередь</span></button>
                {(() => {
                  const menuStar = starSong(ctxMenu.item)
                  return <button className="ctx-row" role="menuitem" disabled={!menuStar} onClick={() => {
                    setCtxMenu(null)
                    if (menuStar) void toggleStar(menuStar)
                  }}><Heart size={15} strokeWidth={STROKE} /><span>{menuStar && stars[menuStar.id] ? 'Убрать лайк' : 'Нравится'}</span></button>
                })()}
                <button className="ctx-row" role="menuitem" onClick={() => { const c = ctxMenu; if (c) openPick({ ...c.item }, c.x, c.y) }}><Plus size={15} strokeWidth={STROKE} /><span>В плейлист…</span></button>
                {ctxMenu.item.title && ctxMenu.item.artist && (
                  <button className="ctx-row" role="menuitem" onClick={() => { const c = ctxMenu; const it = c?.item; setCtxMenu(null); if (it) void snoozeItem(it) }}><Snowflake size={15} strokeWidth={STROKE} /><span>Не сейчас · 30 дней</span></button>
                )}
                {ctxMenu.item.artist && (
                  <>
                    <button className="ctx-row" role="menuitem" onClick={() => { const c = ctxMenu; const artist = primaryArtist(String(c?.item.artist || '')); setCtxMenu(null); if (artist) void tuneArtist(artist, 'less') }}><ChevronDown size={15} strokeWidth={STROKE} /><span>Реже этот артист</span></button>
                    <button className="ctx-row" role="menuitem" onClick={() => { const c = ctxMenu; const artist = primaryArtist(String(c?.item.artist || '')); setCtxMenu(null); if (artist) void tuneArtist(artist, 'more') }}><Flame size={15} strokeWidth={STROKE} /><span>Чаще этот артист</span></button>
                    <button className="ctx-row" role="menuitem" onClick={() => { const c = ctxMenu; const artist = primaryArtist(String(c?.item.artist || '')); setCtxMenu(null); if (artist) void tuneArtist(artist, 'clear') }}><RotateCcw size={15} strokeWidth={STROKE} /><span>Сбросить настройку артиста</span></button>
                  </>
                )}
                {ctxMenu.item.artist && (
                  <button className="ctx-row" role="menuitem" onClick={() => { const c = ctxMenu; const artist = primaryArtist(String(c?.item.artist || '')); if (!artist) return; setCtxMenu(null); void toggleArtistBan(artist) }}><UserX size={15} strokeWidth={STROKE} /><span>{artistBans.includes(primaryArtist(String(ctxMenu.item.artist || '')).toLowerCase()) ? 'Вернуть артиста' : 'Не хочу этого артиста'}</span></button>
                )}
                {ctxMenu.item.title && (
                  <button className="ctx-row" role="menuitem" onClick={() => { const c = ctxMenu; if (!c) return; const it = c.item; setCtxMenu(null); void toggleAiMark({ artist: it.artist, title: it.title }) }}><Sparkles size={15} strokeWidth={STROKE} /><span>{aiKeys.has(aiKeyOf(ctxMenu.item.artist, ctxMenu.item.title)) ? 'Это не ИИ — снять пометку' : 'Пометить как ИИ'}</span></button>
                )}
                <button className="ctx-row" role="menuitem" onClick={() => {
                  const c = ctxMenu
                  if (!c) return
                  coverTargetRef.current = { artist: c.item.artist || '', title: c.item.title || '' }
                  setCtxMenu(null)
                  coverPickRef.current?.click()
                }}><ImageIcon size={15} strokeWidth={STROKE} /><span>Своя обложка…</span></button>
                {ctxMenu.item.title && (
                  <button className="ctx-row" role="menuitem" onClick={() => { const c = ctxMenu; if (!c?.item.title) return; const artist = c.item.artist || ''; const title = c.item.title; const cover = c.item.cover; setCtxMenu(null); startWaveByTrack(artist, title, cover, c.item.scUrl) }}><Waves size={15} strokeWidth={STROKE} /><span>Моя волна по треку</span></button>
                )}
                {ctxMenu.fromPlaylist && plOpen && (
                  <button className="ctx-row" role="menuitem" onClick={async () => {
                    const c = ctxMenu
                    if (!c || !plOpen) return
                    const isCat = String(c.item.key || '').startsWith('cat:')
                    setCtxMenu(null)
                    try {
                      if (isCat) await removeCatalogFromPlaylist(plOpen.id, String(c.item.key).slice(4))
                      else if (c.item.songId) await removeSongFromPlaylist(plOpen.id, c.item.songId)
                      else await removeFromPlaylist(plOpen.id, c.index || 0)
                      setCoverVer(v => v + 1)
                      setPlSongs(await playlistSongs(plOpen.id))
                      setNote(isCat ? 'Убрано из плейлиста' : 'Удалено из плейлиста')
                    } catch (e) { setNote(String(e)) }
                  }}><X size={15} strokeWidth={STROKE} /><span>Удалить из плейлиста</span></button>
                )}
                {(() => {
                  const dlById = ctxMenu.item.songId ? lib.find(s => s.id === ctxMenu.item.songId) : undefined
                  const dl = dlById || downloadedForItem(lib, ctxMenu.item)
                  const delId = ctxMenu.item.songId || dl?.id
                  return <>
                    {delId
                      ? <button className="ctx-row" disabled title="Файл уже скачан в библиотеку"><Download size={15} strokeWidth={STROKE} /><span>Скачано</span></button>
                      : ctxMenu.item.title && <button disabled={offline} className="ctx-row" role="menuitem" onClick={() => {
                        const c = ctxMenu
                        if (!c?.item.title) return
                        setCtxMenu(null)
                        void download({ id: downloadIdOf(c.item) || c.item.key || '', title: c.item.title, artist: c.item.artist || '', cover: c.item.cover, duration: c.item.duration, url: c.item.scUrl || c.item.url, source: c.item.source } as any)
                      }}><Download size={15} strokeWidth={STROKE} /><span>Скачать в библиотеку</span></button>}
                    {delId && (
                      <>
                        <div className="ctx-sep" />
                        <button className="ctx-row danger" role="menuitem" onClick={() => {
                          const title = ctxMenu.item.title || dl?.title || 'этот трек'
                          askDeleteDownloaded(delId, title)
                        }}><Trash2 size={15} strokeWidth={STROKE} /><span>Удалить с диска</span></button>
                      </>
                    )}
                  </>
                })()}
              </>
            )}
          </div>
        </>
      )}

      {dlOpen && (
        <div className="dl-panel">
          <div className="eq-head dl-head">
            <span>Загрузки</span>
            <span className="dl-head-actions">
              <span className="rail-more">{dl.length}</span>
              {dl.some(x => x.status !== 'running') && <button type="button" className="dl-clear-btn" data-tip="Убрать завершённые и ошибки" onClick={() => setDl(list => list.filter(x => x.status === 'running'))}>Очистить</button>}
              <button type="button" className="dl-icon-btn" aria-label="Закрыть загрузки" data-tip="Закрыть" onClick={() => setDlOpen(false)}><X size={15} strokeWidth={STROKE} /></button>
            </span>
          </div>
          {dl.length === 0 && <div className="dl-sub">Пока ничего не качается</div>}
          {dl.slice(-6).reverse().map((d) => (
            <div key={d.id} className="dl-row">
              <div className="dl-main">
                <div className="dl-title">{d.title}</div>
                <div className="dl-sub">{d.artist} · {d.status === 'done' ? 'готово' : d.status === 'error' ? 'ошибка' : d.pct + '%'}</div>
                {d.status === 'error' && d.error && <div className="dl-sub dl-error" title={d.error}>{d.error}</div>}
                <div className="dl-bar"><i style={{ width: (d.status === 'done' ? 100 : d.pct) + '%' }} /></div>
              </div>
              {d.status === 'error' && d.item && <button type="button" className="dl-icon-btn dl-retry-btn" data-tip="Повторить" aria-label={'Повторить ' + d.title} onClick={() => { const item = d.item; if (item) void download(item) }}><RotateCcw size={14} strokeWidth={STROKE} /></button>}
              <button type="button" className="dl-icon-btn dl-row-close" aria-label={'Убрать ' + d.title} data-tip={d.status === 'running' ? 'Скрыть из списка (скачивание продолжится)' : 'Убрать из списка'} onClick={() => setDl(list => list.filter(x => x.id !== d.id))}><X size={14} strokeWidth={STROKE} /></button>
            </div>
          ))}
        </div>
      )}

      {big && (
        <div className="big">
          <style>{listeningStyles}</style>
          <div className="big-bg" style={{ background: 'var(--grad)' }}><Cover src={current?.cover} /></div>
          <div className="big-veil" />
          <div className="big-top">
            <button className="close-btn" data-tip="Свернуть" aria-label="Закрыть большой экран" onClick={() => setBig(false)}><ChevronDown size={20} strokeWidth={STROKE} /></button>
            <div style={{ display: 'flex', gap: 10 }}>
              {!!current?.ymId && !videoId && (
                <button className="big-btn hi" onClick={async () => {
                  // Поиск клипа больше не глотает сбой: без try ошибка хаба
                  // всплывала необработанным отказом и кнопка молчала.
                  let r: HubMedia[] = []
                  try { r = await hubSearchYT(current.artist + ' ' + current.title) }
                  catch (e: any) { setNote(String((e && e.message) || e)); return }
                  const v = r.find((x) => String(x.id).startsWith('yt:'))
                  if (!v) { setNote('Клип не найден'); return }
                  const vid = String(v.id).slice(3)
                  setVideoId(vid)
                  setVideoThumb('https://i.ytimg.com/vi/' + vid + '/hqdefault.jpg')
                }}>
                  <Play size={16} fill="currentColor" strokeWidth={0} /> Клип
                </button>
              )}
              {videoId && <button className="big-btn" onClick={() => setVideoId('')}>Обложка</button>}
            </div>
          </div>
          <div className="big-body">
            <div className="big-left" onContextMenu={e=>current && openCtx(e,current)}>
              {videoId ? (
                <div className="video-wrap" style={videoThumb ? { backgroundImage: 'url(' + videoThumb + ')', backgroundSize: 'cover' } : undefined}>
                  <div className="video-overlay">
                    <button className="big-btn hi" onClick={() => hubOpen('https://www.youtube.com/watch?v=' + videoId)}>
                      <Play size={16} fill="currentColor" strokeWidth={0} /> Смотреть клип
                    </button>
                  </div>
                </div>
              ) : (
                <div className="big-art"><Cover large src={current?.coverLarge || current?.cover} songId={current?.songId} ytId={current?.ytId} alternatives={[current?.cover]} /></div>
              )}
              <div className="big-title">{current?.title || 'ничего не играет'}</div>
              <div className="big-artist"><ArtistLinks artist={current?.artist || ''} visit={setArtistPage} /></div>
              {current && downloadedForItem(lib, current) && <div style={{ marginTop: 8 }}><span className="src-badge src-downloaded" title="Файл уже в библиотеке">Скачано</span></div>}
              <Timeline audio={audio} duration={dur || current?.duration || 0} format={fmt} />
              {playing && slowStart && <div className="slow-start-note" role="status">Загружаю поток… {waitSec} с — если трек не ответит, включу следующий</div>}
              <div className="controls">
                <button className="round icon-btn" data-tip="Предыдущий" aria-label="Предыдущий трек" onClick={() => prev(true)}><SkipBack size={20} strokeWidth={STROKE} /></button>
                <button className="play-btn" aria-busy={openingAudio} data-tip={openingAudio ? openingAudioLabel : playing ? 'Пауза' : 'Играть'} aria-label={playing ? 'Пауза' : 'Играть'} onClick={togglePlayOrStart}>{openingAudio ? <RefreshCw size={24} aria-hidden="true" /> : <PlayGlyph playing={playing} size={24} />}</button>
                <button className="round icon-btn" data-tip="Следующий" aria-label="Следующий трек" onClick={() => next(true)}><SkipForward size={20} strokeWidth={STROKE} /></button>
              </div>
            </div>
            {!offline && current && <LyricReader key={current.key} audio={audio} artist={current.artist} title={current.title} duration={current.duration} lookup={getLyrics} />}
          </div>
          {!offline && artistPage && <ArtistPage key={artistPage} name={artistPage} title={current?.title || ''} backLabel={artistFromSearch.current ? 'Назад' : 'К плееру'} visit={setArtistPage} menu={(e,track)=>openCtx(e,hubToItem(track))} close={() => {
            if (artistFromSearch.current) { artistFromSearch.current=false; setArtistPage(''); setBig(false); return }
            setArtistPage('');requestAnimationFrame(()=>document.querySelector<HTMLElement>('.big .close-btn')?.focus())
          }} playTrack={track => playTrackWithWave(hubToItem(track))} play={(songs, index) => {
            const album = songs[0]?.album
            playOrdered(songs.map(hubToItem), index, album && songs.every(t=>t.album===album) ? 'Альбом · ' + album : 'Дискография · ' + artistPage)
          }} />}
        </div>
      )}

      <input
        ref={coverPickRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        hidden
        onChange={async (e) => {
          const f = e.target.files && e.target.files[0]
          e.target.value = ''
          const t = coverTargetRef.current
          if (!f || !t) return
          if (f.size > 4 * 1024 * 1024) { setNote('Картинка больше 4 МБ'); return }
          try {
            const dataUrl = await new Promise<string>((resolve, reject) => {
              const fr = new FileReader()
              fr.onload = () => resolve(String(fr.result || ''))
              fr.onerror = () => reject(new Error('не прочитал файл'))
              fr.readAsDataURL(f)
            })
            const url = await setTrackCover(t.artist, t.title, dataUrl)
            setCoverMap(await trackCovers())
            setQueue((q) => q.map((x) => (x.artist === t.artist && x.title === t.title ? { ...x, cover: url } : x)))
            setNote('Обложка трека обновлена')
          } catch (err) { setNote(String(err)) }
        }}
      />

      {ask && (
        <>
          <div className="confirm-back" onClick={() => setAsk(null)} />
          <div className="confirm-sheet" ref={askRef} role="alertdialog" aria-modal="true" aria-label={ask.text} tabIndex={-1}>
            <div className="confirm-text">{ask.text}</div>
            {ask.hint && <div className="confirm-hint">{ask.hint}</div>}
            <div className="confirm-actions">
              <button className="btn" onClick={() => setAsk(null)}>Отмена</button>
              <button className="btn btn-danger" onClick={() => { const a = ask; setAsk(null); void a?.run() }}>{ask.ok}</button>
            </div>
          </div>
        </>
      )}

      {askInput && (
        <>
          <div className="confirm-back" onClick={() => setAskInput(null)} />
          <div className="confirm-sheet" ref={askInputRef} role="dialog" aria-modal="true" aria-label={askInput.title} tabIndex={-1}>
            <div className="confirm-text">{askInput.title}</div>
            {askInput.hint && <div className="confirm-hint">{askInput.hint}</div>}
            <input
              className="field ask-input"
              autoFocus
              value={askInput.value}
              placeholder={askInput.placeholder}
              onChange={(e) => setAskInput((s) => (s ? { ...s, value: e.target.value } : s))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); const a = askInput; setAskInput(null); void a.run(a.value) }
                else if (e.key === 'Escape') { e.preventDefault(); setAskInput(null) }
              }}
            />
            <div className="confirm-actions">
              <button className="btn" onClick={() => setAskInput(null)}>Отмена</button>
              <button className="btn btn-primary" onClick={() => { const a = askInput; setAskInput(null); void a.run(a.value) }}>{askInput.ok}</button>
            </div>
          </div>
        </>
      )}

      {srcOpen && (
        <>
          <div className="confirm-back" onClick={() => setSrcOpen(false)} />
          <div className="src-panel" ref={srcRef} role="dialog" aria-label="Источники" tabIndex={-1}>
            <div className="src-panel-head">
              <span>Источники</span>
              <button className="btn" disabled={srcBusy} onClick={loadSources}>{srcBusy ? 'проверяю…' : 'Обновить'}</button>
            </div>
            {!srcData && <div className="src-panel-empty">{srcBusy ? 'Опрашиваю источники…' : 'Не удалось получить статус — хаб не отвечает'}</div>}
            {srcData && (
              <>
                <div className="src-panel-sub">
                  {srcData.probes.filter((p) => p.ok).length} из {srcData.probes.length} отвечают
                  {' · '}проверено {fmtUpdated(new Date(srcData.at).toISOString())}
                </div>
                {srcData.probes.map((p) => (
                  <div key={p.id} className={'src-row' + (p.ok ? '' : ' bad')}>
                    <span className={'dot ' + (p.ok ? 'ok' : 'bad')} />
                    <div className="src-row-main">
                      <div className="src-row-name">{p.name}{p.slow && p.ok ? ' · медленно' : ''}</div>
                      <div className="src-row-note">{p.error || p.note || p.format || ''}</div>
                    </div>
                    <div className="src-row-ms">{p.ok ? (p.ms == null ? '—' : p.ms + ' мс') : p.status || 'нет'}</div>
                  </div>
                ))}
                <div className="src-panel-foot">Показываем факт. Обход блокировок — не наша рекомендация.</div>
              </>
            )}
          </div>
        </>
      )}

      {whyPop && (
        <div className="why-pop" ref={whyRef} role="dialog" aria-label="Почему этот трек">
          <div className="why-head">Почему этот трек</div>
          <div className="why-row">
            <span>Похоже на твой вкус</span>
            <b>{Math.round((whyPop.why.similarity || 0) * 100)}%</b>
          </div>
          <div className="why-bar"><i style={{ width: Math.max(2, Math.round((whyPop.why.similarity || 0) * 100)) + '%' }} /></div>
          {whyPop.why.mode && (
            <div className="why-row">
              <span>Слот волны</span>
              <b>{whyPop.why.mode === 'session' ? 'под текущий настрой' : whyPop.why.mode === 'explore' ? 'новое направление' : 'твоё направление'}</b>
            </div>
          )}
          {/* plays == null — истории нет (каталожный трек). Раньше попап писал
              «ни разу» и «впервые»: это было выдумкой, теперь строки просто нет. */}
          {whyPop.why.plays != null && (
            <div className="why-row">
              <span>Слушал</span>
              <b>{whyPop.why.plays ? times(whyPop.why.plays) : 'ни разу'}</b>
            </div>
          )}
          {whyPop.why.lastPlayedDays != null && (
            <div className="why-row">
              <span>Последний раз</span>
              <b>{whyPop.why.lastPlayedDays} дн. назад</b>
            </div>
          )}
          {whyPop.why.artistLastDays != null && (
            <div className="why-row">
              <span>Артист был</span>
              <b>{whyPop.why.artistLastDays} дн. назад</b>
            </div>
          )}
          {/* Сигналы, которые подняли трек поверх чистого косинуса. */}
          {(whyPop.why.trend ?? 0) > 0 && (
            <div className="why-row"><span>В чартах</span><b>сейчас в топе</b></div>
          )}
          {whyPop.why.lang ? (
            <div className="why-row"><span>Язык профиля</span><b>{whyPop.why.lang}</b></div>
          ) : null}
          {(whyPop.why.affinity ?? 0) > 0 && (
            <div className="why-row"><span>Похожий артист</span><b>рядом с твоими</b></div>
          )}
          {whyPop.why.artistDislikes > 0 && (
            <div className="why-note">Этот артист у тебя в дизлайках — в волну почти не попадает</div>
          )}
        </div>
      )}

      {tip && (
        <div
          className={'tip-live' + (tip.on ? ' on' : '')}
          role="tooltip"
          style={{
            left: Math.max(Math.min(170, (window.innerWidth - 16) / 2) + 8, Math.min(tip.x, window.innerWidth - Math.min(170, (window.innerWidth - 16) / 2) - 8)),
            top: tip.y,
            transform: tip.below ? 'translate(-50%, 0)' : 'translate(-50%, -100%)',
          }}
        >{tip.text}</div>
      )}

      <input
        ref={fileRef}
        type="file"
        accept="audio/*,.mp3,.flac,.m4a,.aac,.ogg,.opus,.wav"
        multiple
        hidden
        onChange={(e) => { if (e.target.files?.length) importFiles(e.target.files); e.target.value = '' }}
      />
    </div>
  )
}
import { matchesPreparedDuration, playbackIssue, recordPlaybackStat } from './playbackChecks'
