import {useEffect,useRef,useState} from 'react'
import {ListMusic} from 'lucide-react'
import {HUB_BASE, hubImg, hubYtStreamUrl, streamUrl, type HubMedia, type Playlist} from '../api'
import {analyze,candidates,cleanLabel,commitRows,downloadSingleVideo,localPreviewId,matchRows,rankChoices,versionTags,yandexPreviewToRows,type PickRow,type Preview} from './youtubeTransfer'
import {previewYandex} from './yandexTransfer'
import SelectMenu from './SelectMenu'
import './YouTubeImport.css'

function clock(t:number) {
  return [Math.floor(t/3600),Math.floor(t/60)%60,Math.floor(t)%60].slice(t>=3600?0:1).map(n=>String(n).padStart(2,'0')).join(':')
}
function trackYtId(track:HubMedia) {
  return track.id.match(/(?:^|:)yt:([\w-]{11})$/)?.[1]
}
function urlVideoId(u:string) {
  return u.match(/[?&]v=([\w-]{11})/)?.[1] || u.match(/youtu\.be\/([\w-]{11})/)?.[1] || u.match(/\/(?:shorts|embed|live)\/([\w-]{11})/)?.[1]
}

function ListenButton({track,playing,busy,onListen}:{track:HubMedia;playing:boolean;busy:boolean;onListen:(localId:string|undefined)=>void}) {
  const button=useRef<HTMLButtonElement>(null)
  const [id,setId]=useState<string>()
  useEffect(()=>{
    let active=true
    setId(undefined)
    const check=()=>void localPreviewId(track).then(found=>{if(active)setId(found || '')},()=>{if(active)setId('')})
    if(typeof IntersectionObserver==='undefined' || !button.current) {
      check(); return ()=>{active=false}
    }
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(e=>e.isIntersecting)){observer.disconnect();check()}
    },{rootMargin:'150px'})
    observer.observe(button.current)
    return ()=>{active=false;observer.disconnect()}
  },[track])
  const label=playing?'Остановить':'Слушать'
  return <button ref={button} type="button" className={'btn yt-listen'+(id?' yt-local':'')} disabled={busy} aria-pressed={playing}
    aria-label={`${label} ${track.artist} — ${track.title}`} title={id?'В медиатеке — играть локальный файл':'В медиатеке нет — играть кандидата онлайн через хаб'}
    onClick={()=>onListen(id || undefined)}>{label}</button>
}

type Props={visible:boolean; playlists:Playlist[]; onRefresh:()=>void}
export function YouTubeImport({visible,playlists,onRefresh}:Props) {
  const [mode,setMode]=useState<'youtube'|'yandex'|'text'>('youtube'), [input,setInput]=useState(''), [whole,setWhole]=useState(false)
  const text=mode==='text'
  const fileRef=useRef<HTMLInputElement>(null)
  const [preview,setPreview]=useState<Preview>(), [rows,setRows]=useState<PickRow[]>([])
  const [name,setName]=useState(''), [target,setTarget]=useState('')
  const [message,setMessage]=useState(''), [busy,setBusy]=useState(false)
  const [edit,setEdit]=useState<number>(), [query,setQuery]=useState('')
  const [retry,setRetry]=useState<Parameters<typeof commitRows>[1]>()
  const active=useRef<AbortController|null>(null)
  useEffect(()=>()=>active.current?.abort(),[])
  const audio=useRef<HTMLAudioElement|null>(null)
  const [listening,setListening]=useState(''), [notice,setNotice]=useState('')
  function stop() {
    const player=audio.current
    audio.current=null
    player?.pause(); player?.removeAttribute('src')
    setListening(''); setNotice('')
  }
  useEffect(()=>()=>stop(),[visible])
  async function playStream(src:string,key:string,failText:string,seekSec=0) {
    stop()
    if(listening===key)return
    const player=new Audio()
    audio.current=player
    setListening(key)
    function fail() {
      if(audio.current!==player)return
      stop(); setNotice(failText)
    }
    try {
      player.onended=()=>{if(audio.current===player)stop()}
      player.onerror=fail
      if(seekSec>0) player.onloadedmetadata=()=>{try{player.currentTime=seekSec}catch{/* метаданные уже готовы или сик недоступен */}}
      player.src=src
      await player.play()
    } catch { fail() }
  }
  function listenCandidate(track:HubMedia,key:string,localId?:string) {
    if(localId) { void playStream(streamUrl(localId),key,'Не удалось воспроизвести запись из медиатеки'); return }
    const src=track.preview
      ? HUB_BASE+'/audio?u='+encodeURIComponent(track.preview)
      : hubYtStreamUrl(track.artist||'',cleanLabel(track.title)||track.title,trackYtId(track))
    void playStream(src,key,'Не удалось воспроизвести запись онлайн')
  }
  function listenButton(track:HubMedia,key:string) {
    return <ListenButton key={key+':'+track.id} track={track} busy={busy} playing={listening===key} onListen={localId=>listenCandidate(track,key,localId)}/>
  }
  function originVideoFor(r:PickRow) {
    if(r.videoId) return r.videoId
    if(mode!=='youtube' || (whole && /[?&]list=/.test(input))) return undefined
    return preview?.videoId || urlVideoId(input)
  }
  function listenOrigin(r:PickRow) {
    const vid=originVideoFor(r)
    if(!vid)return
    const clean=cleanLabel(r.label)||r.label
    const parts=clean.split(/\s+[-–—]\s+/)
    const artist=parts.length>=2?parts.shift() || '':''
    const title=parts.length?parts.join(' — '):clean
    const seek=vid!==(urlVideoId(input)||'')?0:(r.seconds||0)
    void playStream(hubYtStreamUrl(artist,title,vid),'origin:'+r.index,'Не удалось воспроизвести оригинал YouTube',seek)
  }
  if(!visible) return null
  const ambiguous=mode==='youtube' && /[?&]list=/.test(input) && /youtu\.be\/|[?&]v=|\/shorts\//.test(input)
  const direct=mode==='youtube' && !ambiguous && !!urlVideoId(input)
  const directTrack=direct?urlVideoId(input):undefined
  const count=rows.filter(r=>r.selected).length
  function reset() {
    stop()
    setPreview(undefined); setRows([]); setEdit(undefined); setMessage(''); setRetry(undefined)
  }
  function change(index:number,patch:Partial<PickRow>) {
    setRows(old=>old.map(r=>r.index===index?{...r,...patch}:r))
  }
  async function run(action:(signal:AbortSignal)=>Promise<void>) {
    if(active.current) return
    stop()
    const controller=new AbortController()
    active.current=controller; setBusy(true); setMessage('')
    try { await action(controller.signal) }
    catch(e) { setMessage(controller.signal.aborted?'Анализ отменён':e instanceof Error?e.message:'Ошибка импорта') }
    finally { active.current=null; setBusy(false) }
  }
  function start() {
    reset()
    if(direct && urlVideoId(input)) {
      const vid=urlVideoId(input)!
      void run(async signal=>{
        setMessage('Узнаю ролик и скачиваю в MP3…')
        const res=await downloadSingleVideo(vid,{id:target || undefined,name:name.trim()},playlists,signal,(text)=>{if(!signal.aborted)setMessage(text)})
        setMessage(`Готово: «${res.artist} — ${res.title}» скачан и добавлен в плейлист.`)
        setInput(''); onRefresh()
      })
      return
    }
    void run(async signal=>{
      setMessage('Читаю список…')
      const p=mode==='yandex'?yandexPreviewToRows(await previewYandex(input.trim())):await analyze(input.trim(),text?'text':whole && ambiguous?'playlist':'video',signal)
      setPreview(p); setName(p.title); setTarget('')
      setMessage(`Поиск в каталоге · 0 / ${p.rows.length}`)
      const found=await matchRows(p.rows,signal,n=>setMessage(`Поиск в каталоге · ${n} / ${p.rows.length}`),p.duration)
      signal.throwIfAborted(); setRows(found)
      setMessage(found.length?'Проверьте совпадения. В плейлист добавятся только отмеченные песни.':'Нет песен для импорта')
    })
  }
  function save() {
    void run(async signal=>{
      setMessage('Добавляю в плейлист…')
      const dest=retry ?? {id:target || undefined,name:playlists.find(p=>p.id===target)?.name || name.trim()}
      const result=await commitRows(rows,dest,signal)
      const {added,skipped,failed,playlistId,previous,order,orderError}=result
      setMessage(`${signal.aborted?'Остановлено. ':''}Добавлено: ${added} · Пропущено: ${skipped} · Не добавлено: ${failed.length}${orderError?' · Проверьте порядок песен':''}`)
      setRetry(failed.length?{id:playlistId,name:dest.name,previous,order}:undefined)
      if(playlistId) setTarget(playlistId)
      setRows(old=>old.map(r=>({...r,selected:failed.includes(r.index)})))
      onRefresh()
    })
  }
  return <section className="yt-import" aria-label="Импорт YouTube">
    <div className="yt-line"><strong>Импорт</strong><div className="yt-tabs">{([['youtube','Ссылка YouTube'],['yandex','Яндекс'],['text','Текст']] as const).map(([id,label])=><button key={id} disabled={busy} aria-pressed={mode===id} onClick={()=>{if(mode!==id){reset();setInput('');setMode(id);setWhole(false)}}}>{label}</button>)}</div></div>
    <div className="yt-line">
      {text?<>
        <textarea aria-label="Треклист" disabled={busy} placeholder={'Исполнитель — Песня\n03:45 Исполнитель — Следующая песня'} value={input} onChange={e=>{reset();setInput(e.target.value)}}/>
        <input ref={fileRef} type="file" accept=".txt,.m3u,.m3u8,text/plain" aria-label="Текстовый треклист из файла" style={{display:'none'}} onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(!f)return;void f.text().then(content=>{reset();setInput(content)})}}/>
        <button type="button" className="btn" disabled={busy} onClick={()=>fileRef.current?.click()}>Из .txt файла</button>
      </>:mode==='yandex'?
        <input aria-label="Ссылка Яндекса" type="url" disabled={busy} value={input} placeholder="Ссылка на плейлист Яндекс.Музыки" onChange={e=>{reset();setWhole(false);setInput(e.target.value)}}/>:
        <input aria-label="Ссылка YouTube" type="url" disabled={busy} value={input} placeholder="Ссылка на видео или плейлист YouTube" onChange={e=>{reset();setWhole(false);setInput(e.target.value)}}/>}
      {busy?<button className="btn" onClick={()=>active.current?.abort()}>Отменить</button>:<button className="btn btn-primary" disabled={!input.trim()} onClick={start}>{direct?'Скачать и добавить':'Анализировать'}</button>}
    </div>
    {ambiguous && <div className="yt-tabs">{['Это видео','Весь плейлист'].map((label,i)=><button key={label} disabled={busy} aria-pressed={whole===!!i} onClick={()=>{reset();setWhole(!!i)}}>{label}</button>)}</div>}
    <small role="status">{message || (direct?'Скачаем именно этот ролик в MP3 и добавим в плейлист — даже если его нет в каталоге.':'Найдём песни в каталоге. Без автоматического скачивания.')}</small>
    {preview && <div className="yt-line yt-head">
      {preview.cover && <img className="yt-cover yt-head-cover" src={hubImg(preview.cover)} alt="" referrerPolicy="no-referrer"/>}
      <div className="yt-song"><b>{preview.title}</b>{!!preview.duration && <small>{clock(preview.duration)}</small>}</div>
    </div>}
    {!!rows.length && <>
      <small aria-live="polite" className="yt-hint">{notice || '«Слушать» — кандидат на замену (медиатека или онлайн), «Оригинал» — исходный ролик YouTube. Замена только по кнопке.'}</small>
      <div className="yt-line yt-summary"><b>Треки</b><small>Выбрано {count} из {rows.length}</small></div>
      <div className="yt-results" role="list" aria-label="Треки для импорта">{rows.map(r=>{
        const clean=cleanLabel(r.label)||r.label
        const cover=r.track?.cover || preview?.cover
        const oKey='origin:'+r.index
        const tags=r.track?versionTags(r.track.title):[]
        const wantTags=versionTags(r.label)
        const tagDiff=tags.join(' ')!==wantTags.join(' ')
        return <div className="yt-row" role="listitem" key={r.index}>
          <div className="yt-track">
            <input type="checkbox" aria-label={r.label} disabled={!r.track || busy || !!retry} checked={r.selected} onChange={e=>change(r.index,{selected:e.target.checked})}/>
            <small className="yt-idx">{r.seconds!=null && r.duration==null?clock(r.seconds):r.index+1}</small>
            {cover?<img className="yt-cover" src={hubImg(cover)} alt="" loading="lazy" referrerPolicy="no-referrer"/>:<span className="yt-cover yt-cover-ph" aria-hidden="true"/>}
            <div className="yt-song">
              <b title={r.label}>{clean}</b>
              {r.track
                ? <small className="yt-sub">{r.track.artist} — {r.track.title}{r.track.duration?` · ${clock(r.track.duration)}`:''}</small>
                : <small className="yt-sub">Кандидат не выбран — нажмите «Найти»</small>}
              {r.track && tagDiff && <span className="yt-tag">{tags.length?tags.join(' + '):'чистая версия'}</span>}
            </div>
            <small className="yt-match" data-review={!!r.issue || !!r.manual || !r.track}>
              {r.issue || (r.track ? (r.manual ? 'Требуется проверка' : 'Точное совпадение') : (r.manual ? 'Нет глав. Выберите песню вручную' : 'Выберите совпадение'))}
            </small>
            <div className="yt-line yt-actions">
              {r.track && listenButton(r.track,`row:${r.index}`)}
              {originVideoFor(r) && <button type="button" className="btn yt-origin" disabled={busy} aria-pressed={listening===oKey} aria-label={`${listening===oKey?'Остановить':'Оригинал'} ${clean}`} title="Прослушать фрагмент исходного видео YouTube до замены" onClick={()=>void listenOrigin(r)}>Оригинал</button>}
              <button type="button" className="btn" disabled={busy || !!retry} onClick={()=>{stop();setEdit(edit===r.index?undefined:r.index);setQuery(cleanLabel(r.label)||r.label)}}>{edit===r.index?'Закрыть':r.track?'Заменить':'Найти'}</button>
            </div>
          </div>
          {edit===r.index && <div className="yt-choices"><form className="yt-line" onSubmit={e=>{e.preventDefault();void run(async signal=>{const found=await candidates(query.trim());signal.throwIfAborted();const ranked=found.length?rankChoices(found,query,r.duration||0):[];if(ranked.length)change(r.index,{choices:ranked});setMessage(ranked.length?'':r.choices?.length?'По этому запросу пусто — оставил прежние варианты ниже.':'По этому запросу ничего не нашлось — уберите скобки, [подпись автора эдита] и слова вроде TikTok Version.')})}}>
            <input aria-label="Поиск песни" value={query} onChange={e=>setQuery(e.target.value)}/><button type="submit" className="btn yt-search-btn" disabled={busy || !query.trim()}>Искать</button></form>
            {r.choices?.map(t=><div className={'yt-line yt-cand'+(r.track?.id===t.id?' current':'')} key={t.id}>
              {t.cover&&<img className="yt-cover yt-cand-cover" src={hubImg(t.cover)} alt="" loading="lazy" referrerPolicy="no-referrer"/>}
              <button className="yt-choice" disabled={busy} onClick={()=>{stop();change(r.index,{track:t,selected:true,issue:'Выбрано вручную'});setEdit(undefined)}}>{t.artist} — {t.title} {t.duration?clock(t.duration):''}<small>{t.match!=null?`Сходство: ${Math.round(t.match)} / 100`:''}</small></button>
              {listenButton(t,`choice:${r.index}:${t.id}`)}
            </div>)}
          </div>}
        </div>
      })}</div>
      <b>Добавить в плейлист</b>
      <div className="yt-line yt-playlist"><SelectMenu ariaLabel="Добавить в" className="yt-target-select" icon={<ListMusic size={16} strokeWidth={1.8}/>} value={target} disabled={busy || !!retry} options={[{value:'',label:'+ Новый плейлист',hint:'Создать'},...playlists.map(p=>({value:p.id,label:p.name,hint:p.songCount!=null?`${p.songCount} тр.`:(p.source==='catalog'?'Каталог':undefined)}))]} onChange={setTarget}/>
        {!target && <input aria-label="Название плейлиста" value={name} disabled={busy} onChange={e=>setName(e.target.value)}/>}
        <button className="btn btn-primary" disabled={busy || !count || (!target && !name.trim())} onClick={save}>{retry?'Повторить':'Импортировать'} · {count}</button>
      </div>
    </>}
    {directTrack && <>
      <b>Добавить в плейлист</b>
      <div className="yt-line yt-playlist"><SelectMenu ariaLabel="Добавить в" className="yt-target-select" icon={<ListMusic size={16} strokeWidth={1.8}/>} value={target} disabled={busy} options={[{value:'',label:'+ Новый плейлист',hint:'Создать'},...playlists.map(p=>({value:p.id,label:p.name,hint:p.songCount!=null?`${p.songCount} тр.`:(p.source==='catalog'?'Каталог':undefined)}))]} onChange={setTarget}/>
        {!target && <input aria-label="Название плейлиста" value={name} disabled={busy} onChange={e=>setName(e.target.value)}/>}
      </div>
    </>}
  </section>
}
