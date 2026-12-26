import {execFile} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {promisify} from 'node:util'
import {parseSource,rows} from './yt-source.mjs'

export function summary(meta) {
  const title = String(meta.title || 'YouTube').slice(0,300)
  const duration = Number(meta.duration) || undefined
  const cover = /^https:\/\/(?:i\d*\.ytimg\.com|yt3\.ggpht\.com)\//.test(meta.thumbnail) ? meta.thumbnail : undefined
  const validId = (v) => typeof v === 'string' && /^[\w-]{11}$/.test(v) ? v : undefined
  const metaVideo = validId(meta.id)
  let items
  if (Array.isArray(meta.entries)) {
    if (meta.entries.length>500) throw new Error('Предел — 500 записей. Вставьте часть списка текстом')
    items = meta.entries.map((e,index)=> !e?.title || /^(?:\[Private video\]|\[Deleted video\])$/i.test(e.title) || ['private','needs_auth','subscriber_only'].includes(e.availability)
      ? {index,label:'Видео недоступно',issue:'Пропущено'} : {index,label:e.title.slice(0,300),manual:e.duration>900,videoId:validId(e.id)})
  } else {
    const lines = meta.chapters?.length ? meta.chapters.map(c=>{
      const t = Math.floor(c.start_time)
      return `${Math.floor(t/60)}:${String(t%60).padStart(2,'0')} ${c.title}`
    }) : (meta.description || '').split('\n').filter(s=>/^\s*\[?\d{1,3}:\d\d/.test(s))
    const chapterRows = lines.length ? rows(lines.join('\n'),duration) : [{index:0,label:meta.artist && meta.track ? `${meta.artist} — ${meta.track}` : title,manual:!duration || duration>900}]
    items = chapterRows.map(r => ({...r, videoId: metaVideo}))
  }
  if (!items.length) throw new Error('Список пуст или недоступен')
  return {title,cover,duration,videoId:metaVideo,rows:items}
}

export async function preview({videoId,listId},signal,python) {
  const args = ['-m','yt_dlp','--ignore-config','--no-cache-dir','--skip-download','--dump-single-json','--no-warnings',
    ...(listId ? ['--flat-playlist','--playlist-end','501',`https://www.youtube.com/playlist?list=${listId}`] : ['--no-playlist',`https://www.youtube.com/watch?v=${videoId}`])]
  let meta
  try {
    const {stdout} = await promisify(execFile)(python,args,{signal,timeout:60000,maxBuffer:8*1024*1024,windowsHide:true})
    meta = JSON.parse(stdout)
  } catch (e) {
    if (/private video|private playlist/i.test(e.stderr)) throw new Error('Закрытая ссылка. Вставьте треклист текстом')
    throw new Error('Не удалось получить данные YouTube. Проверьте ссылку или вставьте треклист текстом')
  }
  return summary(meta)
}

export function jobs(run) {
  let current
  function status(id) {
    if (!current || current.job.id!==id) throw new Error('Анализ уже завершён или заменён')
    return current.job
  }
  return {status, cancel(id) {
    const job = status(id)
    if (job.state==='running') { job.state='cancelled'; current.controller.abort() }
    return job
  }, start({input,scope}) {
    if (current?.job.state==='running') throw new Error('Дождитесь окончания анализа')
    const source = scope==='text' ? null : parseSource(input,scope)
    const parsed = source ? null : rows(input)
    const controller = new AbortController()
    const job = {id:randomUUID(),state:'running',done:0,total:1}
    current = {controller,job}
    const task = source ? run(source,controller.signal) : Promise.resolve({title:'Мой треклист',rows:parsed})
    task.then(result=>{
      if (!controller.signal.aborted) Object.assign(job,{state:'done',done:1,result})
    },error=>{ if (!controller.signal.aborted) Object.assign(job,{state:'error',error:error.message}) })
    return {id:job.id}
  }}
}
