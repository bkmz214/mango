import { createPlaylist, hubCall, type Song } from '../api'

type Preview = {title:string; sourceId:string; count:number; missing?:number[]; omitted?:number; existingId?:string; kind?:'song'; tracks:{id:string;title:string;artist?:string;duration?:number;cover?:string}[]}
type Status = {playlistId?:string;status:'idle'|'running'|'paused'|'done'|'error';total:number;done:number;skipped:number;failed:number;errors:string[];title:string;error?:string}

async function request(path:string, body?:object) {
  const result = JSON.parse(await hubCall(path, body && JSON.stringify(body)))
  if (result.error || result.ok === false) throw new Error(result.error || 'Не удалось выполнить импорт')
  return result
}

function validate(p:Preview) {
  if (!p.count) throw new Error('В плейлисте нет треков')
  if (!p.sourceId?.startsWith('ym:') || p.count !== p.tracks?.length || p.tracks.some(t=>!t?.title || !/^\d+$/.test(t.id))) {
    throw new Error('Яндекс вернул неполный список. Попробуйте ещё раз')
  }
}

export async function previewYandex(url:string, taste = false, kind:'playlist'|'song' = 'playlist'):Promise<Preview & {matched?: {id:number;artist:string;title:string}[]}> {
  const p:Preview = await request('/ym-import-preview',{url,...(taste ? {taste} : {}),...(kind === 'song' ? {kind} : {})})
  validate(p)
  const catalog = await request('/catalog-playlists')
  const sourceId = kind === 'song' ? 'ym:individual-songs' : p.sourceId
  const original = catalog.playlists.find((x:{ymSource?:string})=>x.ymSource === sourceId)
  return {...p, sourceId, ...(kind === 'song' ? {kind} : {}), existingId:original?.id}
}

export async function transferYandex(url:string, p:Preview, mode:'online'|'download', copy:boolean, limit?:number) {
  validate(p)
  const missing = new Set(p.missing)
  const max = p.count + missing.size
  if (mode === 'download' && (!limit || !Number.isInteger(limit) || limit < 1 || limit > max)) throw new Error(`Укажите от 1 до ${max} треков`)
  let next = 0
  const trackIds = mode === 'download' ? Array.from({length:limit!}, (_,i) => missing.has(i+1) ? null : p.tracks[next++].id) : []
  if (mode === 'download' && !next) throw new Error('Среди выбранных треков нет доступных')
  const title = p.kind === 'song' ? 'Песни из Яндекс Музыки' : p.title
  const name = copy ? `${title} (копия)` : title
  const id = (!copy && p.existingId) || (await createPlaylist(name))?.playlist?.id
  if (!id || (copy && id === p.existingId)) throw new Error('Не удалось создать отдельный плейлист')
  const result = await request('/catalog-playlists/yandex',{id,name,sourceId:p.sourceId,copy,tracks:p.tracks})
  if (mode === 'download') {
    try {
      await request('/ym-import',{url,mode,sourceId:p.sourceId,playlistId:id,limit,trackIds})
    } catch (e) { throw new Error(`Плейлист добавлен. Не удалось запустить скачивание. ${e instanceof Error ? e.message : e}`) }
  }
  return typeof result.added === 'number' ? result.added : undefined
}

export async function yandexStatus():Promise<Status> {
  return JSON.parse(await hubCall('/ym-import-status'))
}
export async function controlYandex(action:'pause'|'resume'|'cancel'|'retry', playlistId?:string) {
  await request('/ym-import-control',{action,playlistId})
}

export function localYandexIndex(songs:Song[]) {
  const index = new Map<string,string>()
  for (const s of songs) {
    const id = s.path?.match(/\[ym-(\d+)\]\.mp3$/i)?.[1]
    if (id) index.set(id,s.id)
  }
  return index
}
