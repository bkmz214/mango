import { useEffect, useState, type MouseEvent } from 'react'
import { addCatalogToPlaylist, addToPlaylist, createPlaylist, setPlaylistOrder, type HubMedia } from '../api'
import { Cover } from './Cover'
import { CollectionMosaic } from './CollectionMosaic'
import seeds from './playlistSeeds.json'
import './SearchLists.css'

const themes = [
  ['Для дрифта','drift phonk','дрифт дрифта фонк дрифтить машины гонки'],
  ['Новогоднее настроение','christmas hits','новый год нового года новогодние новогодний новогодняя рождество зима праздники'],
  ['Ночная поездка','night drive synthwave','ночь ночной поездки дорога машина машины дрифт'],
  ['Жёсткий фонк','aggressive phonk','фонк дрифт дрифта жесткий бразильский'],
  ['Hardstyle','hardstyle','хардстайл хардстайла'],
  ['Для тренировок','workout hits','спорт тренировки тренировка зал качалка'],
  ['Грустный вечер','sad songs','грусть грустная грустные меланхолия'],
  ['Для игр','gaming music','игры гейминг игра катки'],
  ['Перед сном','sleep piano','сон сна уснуть засыпания спокойная релакс'],
  ['Ностальгия 2010-х','2010s hits','2010 хиты десятых ностальгия'],
]
const words=(s:string)=>s.toLowerCase().replaceAll('ё','е').match(/[\p{L}\d]+/gu) || []
type List={name:string; source:string; covers:string[]; rows?:HubMedia[]; id?:number; personal?:boolean}
type Props={query:string; catalog:(args:object)=>Promise<any>; art:(s?:string)=>string
  personal:{key:string;title:string;artist:string;songId?:string;cover?:string;duration?:number;reason?:string;why?:{kind?:string}}[]
  visible:(artist:string,title:string)=>boolean; play:(rows:HubMedia[],index:number,name:string)=>void
  saved:string[]; refresh:()=>Promise<void>; reset:()=>void; pinned:string[]; togglePin:(name:string)=>void; requested:string
  onTrackMenu?:(e:MouseEvent, track:HubMedia)=>void}
type Track={id:number; title:string; artist:{name:string}; album?:{cover_medium:string};duration:number;preview?:string;rank?:number}
type Remote={id:number;title:string;picture_medium:string;nb_tracks:number}

const playlistIds=[11246983384,3800957682,13810490581,16126802123,4793058424,15020368503,15591545723,16188037963,16130199543,8987657362]
function themeTerms(query:string){
  return words(query).filter(w=>!['для','музыка','песни','песен','плейлисты','плейлист','подборки','популярные'].includes(w))
}
function matchesTheme(terms:string[],theme:string[]){
  const index=words(theme.join(' '))
  return terms.every(t=>index.some(w=>w===t || (t.length>=3 && w.startsWith(t))))
}
function tracks(data:Track[]):HubMedia[]{
  return data.filter(t=>t.id && t.title && t.artist?.name).map(t=>({id:'dz:'+t.id,artist:t.artist.name,title:t.title,cover:t.album?.cover_medium,duration:t.duration,preview:t.preview,source:'deezer',popularity:t.rank}))
}
/** Личные подборки из микса дня: только то, что хаб уже подобрал под этот профиль. */
function personalLists(personal:Props['personal']):List[]{
  const rows=personal.slice(0,40).map(x=>({...x,id:x.key})) as (HubMedia & {reason?:string;why?:{kind?:string}})[]
  if(!rows.length)return []
  const make=(name:string,source:string,subset:typeof rows):List=>({name,source,rows:subset,covers:subset.map(r=>r.cover||''),personal:true})
  const out:List[]=[make('Для тебя','Твой микс',rows)]
  const taste=rows.filter(r=>/похоже на твой вкус|рядом с твоим вкусом/i.test(r.reason||'') || (r.why?.kind==='taste' && !/новое/i.test(r.reason||'')))
  if(taste.length>=4)out.push(make('Точно в твой вкус','По твоим прослушиваниям',taste.slice(0,30)))
  const fresh=rows.filter(r=>/новое для тебя/i.test(r.reason||'') || r.why?.kind==='near')
  if(fresh.length>=3)out.push(make('Новое для тебя','Треки рядом с твоим вкусом',fresh.slice(0,30)))
  return out
}
export function thematicSongs(query:string,catalog:Props['catalog']):Promise<HubMedia[]> | undefined {
  const terms=themeTerms(query)
  if(!terms.length)return
  const i=themes.findIndex(theme=>matchesTheme(terms,theme))
  if(i<0 && !/^(?:песни для|музыка для|плейлист|подборка|для)\s/i.test(query))return
  return (async()=>{
    const fallback:HubMedia[]=seeds[i] || []
    if(!('__TAURI_INTERNALS__' in window))return fallback
    const load=async(id:number)=>{
      const {data}=await catalog({name:'',section:'playlistTracks',artist:id,offset:0})
      return tracks(data).sort((a,b)=>(b.popularity||0)-(a.popularity||0))
    }
    let songs:HubMedia[]=[]
    if(playlistIds[i])songs=await load(playlistIds[i]).catch(()=>[])
    if(!songs.length){
      const {data}=await catalog({name:terms.join(' '),section:'playlists',artist:null,offset:0})
      const found=data?.find((p:Remote)=>p.nb_tracks && matchesTheme(terms,[p.title]))
      if(found)songs=await load(found.id).catch(()=>[])
    }
    return songs.length?songs.slice(0,40):fallback
  })().catch(()=>seeds[i] || [])
}

const freshName='Новинки для тебя'
const day=86400000
const artistKey=(s:string)=>s.trim().normalize('NFC').toLowerCase()
const releaseCache=new Map<string,{expires:number;rows:Promise<HubMedia[]>}>()
export async function recentReleases(names:string[],catalog:Props['catalog'],now=Date.now(),active=()=>true){
  const result:HubMedia[]=[]
  const seen=new Set<string>()
  const today=Math.floor(now/day)*day
  async function load(name:string){
    const {data}=await catalog({name,artist:null,offset:0})
    const matches=data.filter((a:{name:string})=>a.name && artistKey(a.name)===artistKey(name))
    if(matches.length!==1 || !active())return []
    const artist=matches[0].id
    const albums:{id:number;release_date:string;cover_medium?:string}[]=(await catalog({name,artist,section:'albums',offset:0})).data
    const releases=albums.filter(a=>{
      if(!a.id || !/^\d{4}-\d{2}-\d{2}$/.test(a.release_date))return false
      const date=Date.parse(a.release_date)
      return date<=today && date>today-30*day && new Date(date).toISOString().slice(0,10)===a.release_date
    }).sort((a,b)=>b.release_date.localeCompare(a.release_date))
    const rows:HubMedia[]=[]
    for(const album of releases.slice(0,2)){
      if(!active())break
      const songs:Track[]=(await catalog({name,artist:album.id,section:'tracks',offset:0})).data
      rows.push(...tracks(songs.filter(t=>t.artist?.name && artistKey(t.artist.name)===artistKey(name))).map(t=>({...t,cover:t.cover||album.cover_medium})))
    }
    return rows
  }
  for(let i=0;i<names.length && active();i+=2){
    const batches=await Promise.all(names.slice(i,i+2).map(name=>load(name).catch(()=>[])))
    for(const rows of batches){
      let count=0
      for(const row of rows){
        const key=JSON.stringify([artistKey(row.artist),artistKey(row.title)])
        if(seen.has(key))continue
        seen.add(key);result.push(row)
        if(++count===3)break
      }
    }
  }
  return result
}

export function SearchLists({query,catalog,art,personal,visible,play,saved,refresh,reset,pinned,togglePin,requested,onTrackMenu}:Props){
  const [online,setOnline]=useState<List[]>([])
  const [open,setOpen]=useState<List>()
  const [error,setError]=useState(false)
  const [saving,setSaving]=useState(false)
  const [message,setMessage]=useState('')
  const [menu,setMenu]=useState<{x:number;y:number;list:List}>()
  const terms=themeTerms(query)
  const lists:List[]=[]
  let keyword=query
  themes.forEach(([name,search,tags],i)=>{
    const pinnedTheme=Boolean(requested && matchesTheme(themeTerms(requested),[name,search,tags]))
    // При пустом запросе и загруженном личном миксе общие темы не показываем:
    // витрина «Плейлисты» должна состоять из подборок под пользователя, а не
    // из одинакового для всех набора «Для дрифта / Hardstyle / …».
    if(!(terms.length ? matchesTheme(terms,[name,search,tags]) : (!personal.length || pinnedTheme)))return
    if(!lists.length && terms.length)keyword=search
    const rows=seeds[i].filter(x=>visible(x.artist,x.title))
    if(rows.length)lists.push({name,source:'Mango',rows,covers:rows.map(r=>r.cover)})
  })
  const [fresh,setFresh]=useState<HubMedia[]>([])
  const artists=JSON.stringify([...new Set(personal.map(t=>artistKey(t.artist)).filter(Boolean))].slice(0,8))
  const wantsFresh=matchesTheme(terms,[freshName,'новые релизы']) || requested===freshName
  useEffect(()=>{
    if(!wantsFresh || artists==='[]' || !('__TAURI_INTERNALS__' in window))return
    let active=true
    setFresh([])
    const timer=setTimeout(()=>{
      const now=Date.now()
      let hit=releaseCache.get(artists)
      if(!hit || hit.expires<=now){
        if(releaseCache.size>=8)releaseCache.clear()
        hit={expires:now+3600000,rows:recentReleases(JSON.parse(artists),catalog,now)}
        releaseCache.set(artists,hit)
      }
      hit.rows.then(rows=>{
        if(!rows.length && hit)hit.expires=now+60000
        if(active)setFresh(rows)
      })
    },300)
    return ()=>{active=false;clearTimeout(timer)}
  },[artists,catalog,wantsFresh])
  const latest=fresh.filter(t=>visible(t.artist,t.title))
  if(wantsFresh && latest.length)lists.unshift({name:freshName,source:'Релизы за 30 дней',rows:latest,covers:latest.map(t=>t.cover||'')})
  if(!terms.length && personal.length){
    for(const card of personalLists(personal).reverse())lists.unshift(card)
  }
  useEffect(()=>{
    if(requested){const found=lists.find(x=>x.name===requested);if(found)setOpen(found)}
  },[requested,requested===freshName ? fresh : null])
  useEffect(()=>{
    if(!keyword || !('__TAURI_INTERNALS__' in window))return
    let active=true
    catalog({name:keyword,section:'playlists',artist:null,offset:0}).then(({data})=>{
      if(active && Array.isArray(data))setOnline(data.filter((p:Remote)=>p.id && p.title && p.nb_tracks>0).map((p:Remote)=>({id:p.id,name:p.title,covers:[p.picture_medium],source:'Deezer'})))
    }).catch(()=>{})
    return ()=>{active=false}
  },[keyword,catalog])
  useEffect(()=>{
    if(!open?.id || open.rows || error)return
    let active=true
    loadListRows(open).then(list=>{if(active)setOpen(list)}).catch(()=>{if(active)setError(true)})
    return ()=>{active=false}
  },[open,error,catalog])
  async function loadListRows(list:List):Promise<List>{
    if(list.rows)return list
    const rows:HubMedia[]=[]
    for(let offset=0;offset<500;offset+=100){
      const {data,next}=await catalog({name:'',section:'playlistTracks',artist:list.id,offset})
      if(!Array.isArray(data))throw Error()
      rows.push(...tracks(data))
      if(!next || !data.length)break
    }
    if(!rows.length)throw Error()
    return {...list,rows}
  }
  function mosaic(list:List){
    return <CollectionMosaic covers={list.covers} online={!list.personal}>{s=><Cover src={art(s)}/>}</CollectionMosaic>
  }
  async function save(name:string,rows:HubMedia[]){
    setSaving(true)
    let count=0
    try{
      const id=(await createPlaylist(name))?.playlist?.id
      if(!id)throw Error()
      const order:string[]=[]
      for(const row of rows){
        if(row.songId)await addToPlaylist(id,row.songId)
        else await addCatalogToPlaylist(id,row,name)
        order.push(row.songId || 'cat:'+row.id)
        count++
      }
      if(rows.some(r=>r.songId) && rows.some(r=>!r.songId))await setPlaylistOrder(id,order,name)
      setMessage('Добавлено в плейлисты')
    }catch{setMessage(count?`Сохранено ${count} из ${rows.length}. Проверь плейлист`:'Не удалось сохранить плейлист')}
    finally{await refresh().catch(()=>{});setSaving(false)}
  }
  const rows=open?.rows?.filter(r=>visible(r.artist||'',r.title||'')) || []
  if(!open && !lists.length && !online.length)return null
  return <section className="collections" aria-label="Готовые плейлисты">
    <div className="rail-head"><div className="rail-title">Плейлисты</div>
      {open?<button className="btn" disabled={saving} onClick={()=>{setOpen(undefined);setError(false);setMessage('')}}>← К подборкам</button>:query && <button className="btn" onClick={reset}>Все подборки</button>}
    </div>
    {!open ? <div className={'collection-cards'+(query?' strip':'')}>{[...lists,...online].map(list=><div className="collection-card-wrap" key={list.id||list.name}>
      <button className="collection-card" onContextMenu={e=>{e.preventDefault();setMenu({x:e.clientX,y:e.clientY,list})}} onClick={()=>setOpen(list)}>
      {mosaic(list)}<strong>{list.name}</strong><small>{list.source}</small>
      </button><button className="collection-more" aria-label={'Действия: '+list.name} onClick={e=>{const r=e.currentTarget.getBoundingClientRect();setMenu({x:r.left,y:r.bottom,list})}}>⋯</button>
    </div>)}</div> : <>
      <div className="collection-head">{mosaic(open)}<div><small>{open.source}{open.rows && ` · ${rows.length} треков`}{rows.length===500 && ' · первые 500'}</small><h2>{open.name}</h2>
        {error ? <button className="btn" onClick={()=>setError(false)}>Не загрузилось · Повторить</button> : !open.rows ? 'Загружаю треки…' : !rows.length ? 'Нет доступных треков' : <div className="collection-actions">
          <button className="btn" onClick={()=>play(rows,0,open.name)}>Слушать</button>
          <button className="btn" onClick={()=>{
            const shuffled=rows.slice()
            for(let i=shuffled.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[shuffled[i],shuffled[j]]=[shuffled[j],shuffled[i]]}
            play(shuffled,0,open.name)
          }}>Перемешать</button>
          {open.source==='Mango' && <button className="btn" disabled={saving || saved.includes(open.name) || message==='Добавлено в плейлисты'} onClick={()=>save(open.name,rows)}>{saving?'Сохраняю…':saved.includes(open.name)?'Уже в плейлистах':'Добавить к себе'}</button>}
          <span role="status">{message}</span>
        </div>}
      </div></div>
      {rows.map((r,i)=><div key={r.id+':'+i} className="track" onContextMenu={e=>onTrackMenu?.(e,r)}><button className="search-listen" onClick={()=>play(rows,i,open.name)}><span className="cover"><Cover src={art(r.cover)}/></span><span className="track-main"><span className="track-title">{r.title}</span><span className="track-sub">{r.artist}</span></span></button></div>)}
    </>}
    {menu && <><button className="collection-menu-shield" aria-label="Закрыть меню подборки" onClick={()=>setMenu(undefined)}/><div className="collection-menu" role="menu" style={{left:Math.min(menu.x,window.innerWidth-235),top:Math.min(menu.y,window.innerHeight-200)}}>
      <button role="menuitem" onClick={()=>{const l=menu.list;setMenu(undefined);setOpen(l)}}>Открыть подборку</button>
      <button role="menuitem" onClick={()=>{play(menu.list.rows||[],0,menu.list.name);setMenu(undefined)}}>Слушать</button>
      {menu.list.rows && <button role="menuitem" onClick={()=>{const r=menu.list.rows!.slice().sort(()=>Math.random()-.5);play(r,0,menu.list.name);setMenu(undefined)}}>Перемешать</button>}
      {!saved.includes(menu.list.name) && <button role="menuitem" disabled={saving} onClick={()=>{const l=menu.list;setMenu(undefined);void loadListRows(l).then(full=>save(full.name,full.rows||[])).catch(()=>setMessage('Не удалось загрузить плейлист'))}}>Добавить к себе</button>}
      {menu.list.source==='Mango' && <button role="menuitem" onClick={()=>{togglePin(menu.list.name);setMenu(undefined)}}>{pinned.includes(menu.list.name)?'Открепить от боковой панели':'Закрепить в боковой панели'}</button>}
    </div></>}
  </section>
}
