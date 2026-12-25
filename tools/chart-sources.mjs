import { bigArtwork, fetchChart } from './charts.mjs'

const yandex = {ru:'russia', kz:'kazakhstan', by:'belarus'}
const shazam = {
  ...yandex, ua:'ukraine', us:'united-states', gb:'united-kingdom', de:'germany', fr:'france',
  it:'italy', es:'spain', pl:'poland', nl:'netherlands', se:'sweden', fi:'finland', no:'norway',
  pt:'portugal', gr:'greece', tr:'t%C3%BCrkiye', il:'israel', ae:'united-arab-emirates', jp:'japan',
  kr:'south-korea', cn:'china', sg:'singapore', th:'thailand', vn:'vietnam', id:'indonesia',
  ph:'philippines', my:'malaysia', in:'india', au:'australia', ca:'canada', mx:'mexico', br:'brazil',
  ar:'argentina', cl:'chile', co:'colombia', pe:'peru', za:'south-africa', ng:'nigeria',
}
export function countrySources(code) {
  return ['apple', ...(Object.hasOwn(yandex,code) ? ['yandex'] : []), ...(Object.hasOwn(shazam,code) ? ['shazam'] : [])]
}

export function parseYandex(data) {
  const rows = data?.result?.chart?.tracks
  if (!Array.isArray(rows)) return []
  return rows.flatMap(({track:t},i)=>{
    const artist = t?.artists?.map(a=>a.name).filter(Boolean).join(', ')
    if (!artist || !t.title || !t.id) return []
    const title = t.version && !t.title.endsWith(`(${t.version})`) ? `${t.title} (${t.version})` : t.title
    const cover = /^avatars\.yandex\.(net|ru)\//.test(t.coverUri) ? 'https://'+t.coverUri.replace('%%','600x600') : ''
    return [{id:`chart:ya:${t.id}`, artist, title, cover, rank:i+1, source:'charts'}]
  })
}

const entities = {amp:'&',quot:'"',apos:"'",'#x27':"'",'#39':"'",lt:'<',gt:'>'}
const decode = s => s?.replace(/&(amp|quot|apos|#x27|#39|lt|gt);/g,(_,key)=>entities[key]).trim()
export function parseShazam(html) {
  const rows=[]
  for (const part of html.split('data-test-id="songItem"').slice(1)) {
    const card=part.split('</li>',1)[0]
    const rank=Number(card.match(/<span[^>]*>(\d+)<\/span>/)?.[1])
    const song=card.match(/data-test-id="charts_userevent_list_songTitle"[^>]*aria-label="([^"]+)"[^>]*href="\/song\/(\d+)\//)
    const artist=decode(card.match(/data-test-id="charts_userevent_list_artistName"[^>]*aria-label="([^"]+)"/)?.[1])
    if (!rank || !song || !artist) continue
    const cover=bigArtwork(card.match(/srcSet="(https:\/\/[\w-]+\.mzstatic\.com\/[^" ,]+)/i)?.[1])
    rows.push({id:'chart:shazam:'+song[2], artist, title:decode(song[1]), cover, rank, source:'charts'})
  }
  return rows.sort((a,b)=>a.rank-b.rank)
}

// Reciprocal rank fusion: один голос на сервис, без удаления пометок версии.
export function combineCharts(charts,limit) {
  const scores=new Map()
  const norm=s=>s.normalize('NFC').trim().toLowerCase().replace(/\s+/g,' ')
  for (const items of charts) {
    const seen=new Set()
    items.slice(0,limit).forEach((item,i)=>{
      const key=JSON.stringify([norm(item.artist).split(/\s*,\s*| & /),norm(item.title)])
      if (seen.has(key)) return
      seen.add(key)
      if (!scores.has(key)) scores.set(key,{item,score:0})
      scores.get(key).score+=1/(60+(item.rank || i+1))
    })
  }
  return [...scores.values()].sort((a,b)=>b.score-a.score).slice(0,limit).map(({item},i)=>({...item,rank:i+1}))
}

async function readSource(source,code,limit,combined) {
  if (source==='apple') return fetchChart(code,combined ? {limit,retries:2,timeoutMs:2300} : {limit})
  const url=source==='yandex' ? `https://api.music.yandex.net/landing3/chart/${yandex[code]}` : `https://www.shazam.com/charts/top-200/${shazam[code]}`
  const res=await fetch(url,{signal:AbortSignal.timeout(5500),redirect:'error'})
  if (!res.ok) return null
  if (source==='yandex') return {items:parseYandex(await res.json())}
  const html=await res.text()
  if (!html.includes(`rel="canonical" href="${url}"`)) return null
  return {items:parseShazam(html)}
}

export async function loadChart(code,source,limit,read=readSource) {
  const selected=countrySources(code).filter(s=>source==='all'||source===s)
  const results=await Promise.allSettled(selected.map(s=>read(s,code,limit,source==='all')))
  const ok=results.flatMap((r,i)=>r.status==='fulfilled' && r.value?.items?.length ? [{...r.value,source:selected[i]}] : [])
  const sources=ok.map(r=>r.source)
  const items=source==='all' ? combineCharts(ok.map(r=>r.items),limit) : ok[0]?.items.slice(0,limit) || []
  return {items,sources,partial:ok.length<selected.length,updated:ok.length===1 ? ok[0].updated : '',error:items.length?'':'Чарт недоступен'}
}
