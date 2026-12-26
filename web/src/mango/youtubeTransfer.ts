import {addCatalogToPlaylist, addToPlaylist, createPlaylist, hubCall, hubDownload, hubJobs, hubSearch, hubSearchSC, hubSearchYT, playlistSongs, searchSongs, type HubMedia, type Playlist} from '../api'

type Row = {index:number; label:string; seconds?:number; duration?:number; issue?:string; manual?:boolean; videoId?:string}
export type Preview = {title:string; cover?:string; duration?:number; videoId?:string; rows:Row[]}
export type PickRow = Row & {track?:HubMedia; choices?:HubMedia[]; selected:boolean}
type Target = {id?:string; name:string; previous?:string[]; order?:string[]}
const normal = (s:string) => s.normalize('NFKC').toLowerCase().replace(/ё/g,'е').replace(/[^\p{L}\p{N}]+/gu,' ').trim()

export async function localPreviewId(track:HubMedia) {
  const title=cleanLabel(track.title)
  const parts=title.split(/\s+[-–—]\s+/)
  const embedded=parts.length===2 && track.id.startsWith('cat:yt:')
  const artist=normal(embedded?parts[0]:track.artist || '')
  const name=edition(embedded?parts[1]:title)
  if(!artist || !name.base)return
  const songs=await searchSongs(name.base)
  const matches=songs.filter(s=>{
    if(!s.id || s.id.includes(':') || normal(s.artist || '')!==artist)return false
    const local=edition(cleanLabel(s.title))
    return local.base===name.base && local.tags===name.tags &&
      (!track.duration || (!!s.duration && Math.abs(track.duration-s.duration)<=Math.min(5,Math.max(2,track.duration*.03))))
  })
  return matches.length===1 ? matches[0].id : undefined
}

async function request(path:string, body?:object) {
  const response = JSON.parse(await hubCall('/youtube-import/'+path, body && JSON.stringify(body)))
  if (response.error) throw new Error(response.error)
  return response
}

export async function analyze(input:string, scope:string, signal:AbortSignal):Promise<Preview> {
  const {id} = await request('preview',{input,scope})
  const cancel = () => { void request('cancel',{id}).catch(()=>{}) }
  if (signal.aborted) cancel()
  signal.addEventListener('abort',cancel,{once:true})
  try {
    for (;;) {
      signal.throwIfAborted()
      const job = await request('status?id='+encodeURIComponent(id))
      signal.throwIfAborted()
      if (job.state==='done') return job.result
      if (job.state!=='running') throw new Error('Анализ остановлен')
      await new Promise(resolve=>setTimeout(resolve,450))
    }
  } finally { signal.removeEventListener('abort',cancel) }
}

// Превью Яндекс.Музыки в общий список выбора треков: доступные песни и пропущенные позиции.
export function yandexPreviewToRows(p:{title:string;count:number;missing?:number[];tracks:{id:string;artist?:string;title:string;duration?:number;cover?:string}[]}):Preview {
  const missing=new Set(p.missing||[])
  const total=Math.max(p.count+missing.size,p.tracks.length+missing.size)
  const rows:Row[]=[]
  let next=0
  for(let i=0;i<total;i++) {
    const t=missing.has(i+1)?undefined:p.tracks[next++]
    if(!t) { rows.push({index:i,label:`Трек ${i+1}`,issue:'Нет данных в Яндексе'}); continue }
    const label=t.artist?`${t.artist} — ${t.title}`:t.title
    rows.push({index:i,label,duration:t.duration||undefined})
  }
  const duration=rows.reduce((sum,r)=>sum+(r.duration||0),0)
  return {title:p.title,cover:p.tracks.find(t=>t.cover)?.cover,duration:duration||undefined,rows}
}

function catalogIds(hits:HubMedia[]) {
  return hits.filter(t=>t.id && t.title && !t.songId).map(t=>({...t,id:`cat:${String(t.id).replace(/^cat:/,'')}`}))
}

export async function candidates(label:string,limit=10) {
  return catalogIds(await hubSearch(cleanLabel(label) || label)).slice(0,limit)
}

export const cleanLabel=(s:string)=>{
  let out=s.normalize('NFKC').replace(/\s+/g,' ').trim()
  // Хвост оформления эдита: «• [ Mio Akiyama Edit ] •» — подпись автора видео, не песня.
  out=out.replace(/\s*[•·]\s*\[[^\]]*\][\s•·]*$/u,'').trim()
  out=out.replace(/\s*\[[^\]]*\b(?:edit|remake)\b[^\]]*\]\s*$/i,'').trim()
  // Пакетная обёртка версии без музыкального маркера: «(TikTok Version + Full Remake)».
  out=out.replace(/\s*[[(]\s*(?:sc only|soundcloud only|official (?:music )?(?:video|audio)|lyrics?|tiktok (?:version|edition)(?:\s*\+\s*full remake)?|full remake)\s*[)\]]\s*$/gi,'').trim()
  return out
}

function edition(label:string) {
  const tags=new Set<string>()
  const base=normal(label.replace(/\[by [^\]]+\]/gi,''))
    .replace(/nightcoresped/g,'nightcore sped')
    .replace(/\bspeed up\b/g,'sped up')
    .replace(/\b(nightcore|sped *up|slowed|bass *boosted|hard *tekk|intro only|(?:heavily )?distorted|reverb)\b/g,tag=>{
      tags.add(tag.replace(/ /g,'')); return ' '
    }).replace(/\s+/g,' ').trim()
  return {base,tags:[...tags].sort().join(' ')}
}

const TAG_NAMES:Record<string,string>={nightcore:'nightcore',spedup:'sped up',slowed:'slowed',bassboosted:'bass boosted',hardtekk:'hard tekk',introonly:'intro only',distorted:'distorted',heavilydistorted:'heavily distorted',reverb:'reverb'}
export function versionTags(label:string) {
  return edition(label).tags.split(' ').filter(Boolean).map(t=>TAG_NAMES[t] || t)
}

function relevance(t:HubMedia,label:string,span:number) {
  const wanted=edition(label), title=edition(cleanLabel(t.title))
  const parts=label.split(/\s+[-–—]\s+/)
  const reversed=parts.length===2?edition(parts[1]+' '+parts[0]).base:''
  const full=normal(`${t.artist || ''} ${title.base}`)
  const credited=parts.length===1 && t.id.startsWith('cat:yt:') && t.title.split(/\s+[-–—]\s+/).some(p=>edition(p).base===wanted.base)
  const same=!!wanted.base && (credited || [full,title.base].some(s=>s===wanted.base || (!!reversed && s===reversed)))
  const partial=parts.length===2 && title.base===edition(parts[1]).base
  const diff=span && t.duration ? Math.abs(t.duration-span) : Infinity
  const version=title.tags===wanted.tags
  // Чужой темп/обработка (slowed, sped up, nightcore, bass boosted) не должны
  // вытеснять чистую версию нужной длины, если такая есть среди кандидатов.
  const tTags=new Set(title.tags.split(' ').filter(Boolean))
  const wTags=new Set(wanted.tags.split(' ').filter(Boolean))
  const tempoMismatch=[...new Set([...tTags,...wTags])].some(tag=>['slowed','spedup','nightcore','bassboosted'].includes(tag) && tTags.has(tag)!==wTags.has(tag))
  const penalty=version?0:tempoMismatch?25:10
  const durScore=diff<=2?20:Number.isFinite(diff)?Math.max(0,15-diff):0
  return {same,version,score:(same?60:partial?30:0)+(version?20:0)+durScore-penalty}
}

export function rankChoices(list:HubMedia[],label:string,span=0) {
  const query=cleanLabel(label)||label
  return [...new Map(list.map(t=>[t.id,t])).values()]
    .map(track=>({track,score:relevance(track,query,span).score}))
    .sort((a,b)=>b.score-a.score)
    .map(({track,score})=>({...track,match:score}))
}

function choose(hits:HubMedia[],label:string,span:number,video=false) {
  const key=normal(label)
  const close=(t:HubMedia)=>span>0 && !!t.duration && Math.abs(t.duration-span)<=2
  const unique=[...new Map(hits.map(t=>[t.id,t])).values()]
  const exact=unique.filter(t=>t.artist && normal(`${t.artist} ${cleanLabel(t.title)}`)===key)
  if(!video && /\binstrumental\b/i.test(label) && !exact.some(close)) {
    const credited=unique.filter(t=>{
      if(!close(t) || !t.artist)return false
      const parts=t.title.match(/^(.+?)\s+prod\.\s+([\p{L}\p{N} ._-]+)$/iu)
      return parts && !/\b(slowed|sped|edit|remix|bootleg|reverb|looped|live|cover|boosted|version|remake)\b/i.test(parts[2]) &&
        normal(`${t.artist} ${parts[1]}`)===key
    })
    if(credited.length===1)return credited[0]
  }
  if(!video && exact.length===1)return exact[0]
  if(!exact.length && span>0 && /\s[-–—]\s/.test(label) && edition(label).tags) {
    const timed=unique.filter(t=>{
      const rank=relevance(t,label,span)
      return close(t) && rank.same && rank.version
    })
    if(timed.length===1)return timed[0]
  }
  if(span<=0)return
  const [,artist,title]=label.match(/^(.+?)\s+[-–—]\s+(.+)$/) || []
  const matches=(exact.length?exact:unique).filter(t=>{
    if(!close(t))return false
    if(exact.length)return true
    if(!title)return key.split(' ').length>=2 && normal(t.title)===key
    if(!video)return false
    // У загрузчика имя канала не обязательно совпадает с исполнителем.
    const name=cleanLabel(t.title)
    if(normal(name)===key)return true
    const reversed=normal(`${title} ${artist}`)
    if(normal(name)===reversed)return true
    // Перевод названия после имени артиста: «Название 1.0 — Artist (Title 1.0)».
    const translated=name.match(/^(.+?)\s+\(([a-z ]+\d+(?:\.\d+)*)\)$/i)
    return translated && normal(translated[1])===reversed && /[а-яё]/i.test(title) &&
      title.match(/\d+(?:\.\d+)*$/)?.[0]===translated[2].match(/\d+(?:\.\d+)*$/)?.[0] && !/remix|slowed|edit|sped|live|version/i.test(translated[2])
  })
  if(matches.length===1)return matches[0]
}

export async function matchRows(rows:Row[],signal:AbortSignal,progress?:(done:number)=>void,duration?:number):Promise<PickRow[]> {
  const result:PickRow[] = []
  let next=0,done=0
  async function worker() {
    while(next<rows.length) {
      signal.throwIfAborted()
      const i=next++, row=rows[i]
      const pick:PickRow={...row,selected:false}
      result[i]=pick
      if (!row.issue) {
        try {
          const end=i+1<rows.length ? rows[i+1].seconds : duration
          const span=row.duration || (row.seconds!=null && end!=null ? end-row.seconds : 0)
          const query=cleanLabel(row.label) || row.label
          const hits=await candidates(query,80)
          pick.track=choose(hits,query,span)
          const scOnly=/[(\[]\s*(?:sc|soundcloud) only\s*[)\]]\s*$/i.test(row.label)
          const {base,tags}=edition(query)
          if(!pick.track && !row.manual && !scOnly && !signal.aborted && tags && base) {
            hits.push(...await candidates(base,40).catch(()=>[]))
            pick.track=choose(hits,query,span)
          }
          const search=query.replace(/\s+[-–—]\s+/,' ').replace(/[()[\]]/g,'')
          const searchSC=scOnly || /\b(?:remix|bootleg|mashup|rmx|instrumental)\b|ремикс/i.test(query)
          if(!pick.track && !row.manual && !signal.aborted && searchSC) {
            const soundcloud=catalogIds(await hubSearchSC(search).catch(()=>{
              if(scOnly)pick.issue='SoundCloud недоступен'
              return []
            }))
            pick.track=choose(soundcloud,query,span)
            hits.unshift(...soundcloud)
          }
          if(!pick.track && (!scOnly || pick.issue) && span>0 && !row.manual && !signal.aborted) {
            const videoQuery=tags?query.replace(/nightcoresped/ig,'nightcore sped'):search
            const videos=catalogIds(await hubSearchYT(videoQuery,searchSC).catch(()=>[]))
            pick.track=choose(videos,query,span,true)
            if(pick.track)delete pick.issue
            hits.unshift(...videos)
          }
          if(pick.track?.duration && span>0 && Math.abs(pick.track.duration-span)>Math.max(5,span*0.1)) {
            pick.manual=true
            pick.issue=`Длительность главы отличается: ${span} с`
          }
          const ranked=[...new Map(hits.map(t=>[t.id,t])).values()].map(track=>({track,...relevance(track,query,span)}))
            .sort((a,b)=>b.score-a.score)
          pick.choices=ranked.slice(0,10).map(r=>({...r.track,match:r.score}))
          const best=ranked[0]
          // В некоторых главах вместо названия указаны только формат и исполнители.
          const credit=query.match(/^speed songs?\s+[-–—]\s+(.+)$/i)?.[1]
          if(!pick.track && !row.manual && credit && normal(credit)) {
            const suggestion=ranked.find(({track})=>/\bspe?ed up\b/.test(normal(track.title)) &&
              [track.artist,...track.title.split(/\s+[-–—]\s+/)].some(part=>normal(part || '')===normal(credit)))
            if(suggestion) {
              pick.track=suggestion.track
              pick.manual=true
              pick.issue='Указаны только исполнители. Проверьте название'
            }
          }
          if(!pick.track && !row.manual && best?.same) {
            pick.track=best.track
            pick.manual=true
            pick.issue=best.version?'Требуется проверка':'Похожая версия'
          }
          if(!pick.track && !pick.issue && /(?:…|\.{3})(?:\s|\)|$)/.test(query))pick.issue='Название обрезано. Уточните его вручную'
        } catch { pick.issue='Ошибка поиска' }
      }
      signal.throwIfAborted()
      progress?.(++done)
    }
  }
  await Promise.all(Array.from({length:3},worker))
  const seen=new Set<string>()
  for(const pick of result) if(pick.track && !pick.manual && !seen.has(pick.track.id)) {
    pick.selected=true
    seen.add(pick.track.id)
  }
  return result
}

async function writePlaylist(path:string,body:object) {
  const result=JSON.parse(await hubCall('/catalog-playlists/'+path,JSON.stringify(body)))
  if(result.ok!==true) throw new Error(result.error || 'Hub не подтвердил запись')
}

export async function commitRows(rows:PickRow[],target:Target,signal:AbortSignal) {
  const selected=rows.filter(r=>r.selected && r.track?.id.startsWith('cat:'))
  const failed:number[]=[]
  let added=0,skipped=0,playlistId=target.id
  if(!selected.length || signal.aborted) return {added,skipped,failed,playlistId}
  const previous=target.previous ?? (playlistId ? (await playlistSongs(playlistId)).map(t=>t.id) : [])
  const seen=new Set(previous)
  const order=target.order ?? [...new Set(selected.map(r=>r.track!.id))].filter(id=>!seen.has(id))
  if (signal.aborted) return {added,skipped,failed,playlistId}
  if(!playlistId) playlistId=(await createPlaylist(target.name))?.playlist?.id
  if(!playlistId) throw new Error('Не удалось создать плейлист')
  for(const row of selected) {
    const track=row.track!
    if(seen.has(track.id)) { skipped++; continue }
    if(signal.aborted) { failed.push(row.index); continue }
    try {
      const {artist,title,album,cover,preview,duration}=track
      await writePlaylist(encodeURIComponent(playlistId)+'/tracks',{track:{id:track.id.slice(4),artist,title,album,cover,preview,duration},name:target.name})
      seen.add(track.id); added++
    } catch { failed.push(row.index) }
  }
  let orderError=false
  if(added && target.order) {
    const live=new Set((await playlistSongs(playlistId)).map(t=>t.id))
    try { await writePlaylist('order',{playlistId,order:[...previous,...order].filter(id=>live.has(id)),name:target.name}) }
    catch { orderError=true }
  }
  return {added,skipped,failed,playlistId,previous,order,orderError}
}

// Одиночная ссылка на ролик: качаем строго этот videoId (yt:<id>) в MP3 без
// разбора глав и без подбора совпадений в каталоге, затем кладём локальный файл
// в выбранный плейлист (Navidrome или каталожный).
export async function downloadSingleVideo(videoId:string,target:{id?:string;name:string},playlists:Playlist[],signal:AbortSignal,onStatus?:(text:string)=>void) {
  signal.throwIfAborted()
  const watchUrl='https://www.youtube.com/watch?v='+videoId
  let rawTitle='YouTube '+videoId, author='', cover=`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`
  try {
    // Таймаут 8 с: зависший внешний запрос к oEmbed не должен держать кнопку вечно.
    const res=await fetch('https://www.youtube.com/oembed?url='+encodeURIComponent(watchUrl)+'&format=json',{signal:AbortSignal.any([signal,AbortSignal.timeout(8000)])})
    if(res.ok) {
      const data=await res.json()
      if(typeof data.title==='string'&&data.title.trim()) rawTitle=data.title.trim()
      if(typeof data.author_name==='string') author=data.author_name
      if(typeof data.thumbnail_url==='string') cover=data.thumbnail_url
    }
  } catch { /* oEmbed недоступен — качаем с запасным названием */ }
  signal.throwIfAborted()
  const clean=cleanLabel(rawTitle)||rawTitle
  const parts=clean.split(/\s+[-–—]\s+/)
  const artist=parts.length>=2?parts.shift()||author||'YouTube':author||'YouTube'
  const title=parts.length?parts.join(' — '):clean
  onStatus?.('Скачиваю ролик в MP3…')
  const jobId=await hubDownload({id:'yt:'+videoId,title,artist,cover})
  const deadline=Date.now()+10*60*1000
  let missing=0
  for(;;) {
    signal.throwIfAborted()
    await new Promise(resolve=>setTimeout(resolve,1000))
    const jobs=await hubJobs()
    const job=jobs.find(j=>j.id===jobId)
    if(job) {
      missing=0
      onStatus?.(job.progress ? `Скачиваю ролик · ${Math.round(job.progress)}%` : job.log || 'Скачиваю ролик в MP3…')
    } else if(++missing>=15) {
      // Хаб перезапустился и потерял джобу — раньше здесь крутилось вечное ожидание.
      throw new Error('Загрузка пропала с сервера (вероятно, хаб перезапускался). Повторите попытку.')
    }
    if(Date.now()>deadline) throw new Error('Скачивание заняло слишком много времени. Проверьте соединение и повторите попытку.')
    if(job?.status==='done') break
    if(job?.status==='error') throw new Error(job.log || 'Не удалось скачать ролик')
  }
  // Хаб пишет в ID3-теги ровно наши title и artist. Поле path в Subsonic — виртуальное
  // («Артист/Альбом/Название.mp3») без суффикса « [yt-…]», поэтому ищем через search3
  // по тегам: один запрос вместо перебора всех альбомов через getAllSongs.
  const wantA=normal(artist), wantT=normal(title)
  const query=title.slice(0,120)
  onStatus?.('Добавляю скачанный файл в медиатеку…')
  let songId: string|undefined
  for(let attempt=0;attempt<20;attempt++) {
    signal.throwIfAborted()
    try {
      const songs=await searchSongs(query)
      const exact=songs.filter(s=>s.id && normal(s.artist || '')===wantA && normal(s.title || '')===wantT)
      if(exact.length) songId=exact[0].id
      else {
        const byTitle=songs.filter(s=>s.id && normal(s.title || '')===wantT)
        if(byTitle.length===1) songId=byTitle[0].id
      }
    } catch { /* медиатека обновляется */ }
    if(songId) break
    await new Promise(resolve=>setTimeout(resolve,1000))
  }
  if(!songId) {
    throw new Error('Файл скачан в библиотеку, но Navidrome ещё не проиндексировал его. Добавьте его в плейлист через минуту.')
  }
  onStatus?.('Добавляю в плейлист…')
  const chosen=playlists.find(p=>p.id===target.id)
  if(chosen) {
    if(chosen.source==='catalog') await addCatalogToPlaylist(chosen.id,{id:'yt:'+videoId,artist,title,cover},chosen.name)
    else {
      const res=await addToPlaylist(chosen.id,songId) as {status?:string;error?:unknown}|undefined
      if(res?.status==='failed'||res?.error) throw new Error(typeof res.error==='object'&&res.error ? String((res.error as {message?:unknown}).message||'Navidrome не добавил трек в плейлист') : String(res.error || 'Navidrome не добавил трек в плейлист'))
    }
  } else {
    const created=await createPlaylist(target.name || title,[songId])
    if(!created?.playlist?.id) throw new Error('Не удалось создать плейлист')
  }
  return {songId,title,artist}
}
