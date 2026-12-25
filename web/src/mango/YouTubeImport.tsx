import {useEffect,useRef,useState} from 'react'
import {streamUrl,type HubMedia,type Playlist} from '../api'
import {analyze,candidates,commitRows,localPreviewId,matchRows,yandexPreviewToRows,type PickRow,type Preview} from './youtubeTransfer'
import {previewYandex} from './yandexTransfer'
import './YouTubeImport.css'

function clock(t:number) {
  return [Math.floor(t/3600),Math.floor(t/60)%60,Math.floor(t)%60].slice(t>=3600?0:1).map(n=>String(n).padStart(2,'0')).join(':')
}
function LibraryButton({track,playing,busy,onListen}:{track:HubMedia;playing:boolean;busy:boolean;onListen:(id:string)=>void}) {
  const button=useRef<HTMLButtonElement>(null)
  const [id,setId]=useState<string>()
  const [retry,setRetry]=useState(0)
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
  },[track,retry])
  const label=playing?'Остановить':id?'Слушать':id==null?'Проверка…':'Нет в медиатеке'
  return <button ref={button} type="button" className="btn" disabled={busy || id==null} aria-pressed={playing}
    aria-label={`${label} ${track.artist} — ${track.title}`} title={id?'Доступно в медиатеке':'Проверить медиатеку повторно'}
    onClick={()=>id?onListen(id):setRetry(n=>n+1)}>{label}</button>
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
  async function listen(songId:string,key:string) {
    stop()
    if(listening===key)return
    const player=new Audio()
    audio.current=player
    setListening(key)
    function fail() {
      if(audio.current!==player)return
      stop(); setNotice('Не удалось воспроизвести запись из медиатеки')
    }
    try {
      player.onended=()=>{if(audio.current===player)stop()}
      player.onerror=fail
      player.src=streamUrl(songId)
      await player.play()
    } catch { fail() }
  }
  function listenButton(track:HubMedia,key:string) {
    return <LibraryButton key={key+':'+track.id} track={track} busy={busy} playing={listening===key} onListen={id=>void listen(id,key)}/>
  }
  if(!visible) return null
  const ambiguous=mode==='youtube' && /[?&]list=/.test(input) && /youtu\.be\/|[?&]v=|\/shorts\//.test(input)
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
      {busy?<button className="btn" onClick={()=>active.current?.abort()}>Отменить</button>:<button className="btn btn-primary" disabled={!input.trim()} onClick={start}>Анализировать</button>}
    </div>
    {ambiguous && <div className="yt-tabs">{['Это видео','Весь плейлист'].map((label,i)=><button key={label} disabled={busy} aria-pressed={whole===!!i} onClick={()=>{reset();setWhole(!!i)}}>{label}</button>)}</div>}
    <small role="status">{message || 'Найдём песни в каталоге. Без автоматического скачивания.'}</small>
    {preview && <div className="yt-line">{preview.cover && <img src={preview.cover} alt="" referrerPolicy="no-referrer"/>}<b>{preview.title}</b>{!!preview.duration && <small>{clock(preview.duration)}</small>}</div>}
    {!!rows.length && <>
      <small aria-live="polite">{notice || 'Прослушивание доступно для песен из локальной медиатеки.'}</small>
      <div className="yt-line yt-summary"><b>Треки</b><small>Выбрано {count} из {rows.length}</small></div>
      <div className="yt-results" role="list" aria-label="Треки для импорта">{rows.map(r=><div className="yt-row" role="listitem" key={r.index}>
        <div className="yt-track">
          <input type="checkbox" aria-label={r.label} disabled={!r.track || busy || !!retry} checked={r.selected} onChange={e=>change(r.index,{selected:e.target.checked})}/>
          <small>{r.seconds!=null && r.duration==null?clock(r.seconds):r.index+1}</small>
          <div className="yt-song">
            <b>{r.label}</b>
            {r.track && <small>{r.track.artist} — {r.track.title}{r.track.duration ? ` · ${clock(r.track.duration)}` : ''}</small>}
          </div>
          <small className="yt-match" data-review={!!r.issue || !!r.manual || !r.track}>
            {r.issue || (r.track ? (r.manual ? 'Требуется проверка' : 'Точное совпадение') : (r.manual ? 'Нет глав. Выберите песню вручную' : 'Выберите совпадение'))}
          </small>
          <div className="yt-line yt-actions">
          {r.track && listenButton(r.track,`row:${r.index}`)}
          <button className="btn" disabled={busy || !!retry} onClick={()=>{stop();setEdit(edit===r.index?undefined:r.index);setQuery(r.label)}}>{edit===r.index?'Закрыть':r.track?'Заменить':'Найти'}</button>
          </div>
        </div>
        {edit===r.index && <div className="yt-choices"><form className="yt-line" onSubmit={e=>{e.preventDefault();void run(async signal=>{const choices=await candidates(query.trim());signal.throwIfAborted();change(r.index,{choices});if(!choices.length)setMessage('Нет совпадений')})}}>
          <input aria-label="Поиск песни" value={query} onChange={e=>setQuery(e.target.value)}/><button className="btn" disabled={busy || !query.trim()}>Искать</button></form>
          {r.choices?.map(t=><div className="yt-line" key={t.id}>
            <button className="yt-choice" disabled={busy} onClick={()=>{stop();change(r.index,{track:t,selected:true,issue:'Выбрано вручную'});setEdit(undefined)}}>{t.artist} — {t.title} {t.duration?clock(t.duration):''}{t.match!=null && <small>Сходство: {Math.round(t.match)} / 100</small>}</button>
            {listenButton(t,`choice:${r.index}:${t.id}`)}
          </div>)}
        </div>}
      </div>)}</div>
      <b>Добавить в плейлист</b>
      <div className="yt-line"><select aria-label="Добавить в" value={target} disabled={busy || !!retry} onChange={e=>setTarget(e.target.value)}><option value="">+ Новый плейлист</option>{playlists.map(p=><option value={p.id} key={p.id}>{p.name}</option>)}</select>
        {!target && <input aria-label="Название плейлиста" value={name} disabled={busy} onChange={e=>setName(e.target.value)}/>}
        <button className="btn btn-primary" disabled={busy || !count || (!target && !name.trim())} onClick={save}>{retry?'Повторить':'Импортировать'} · {count}</button>
      </div>
    </>}
  </section>
}
