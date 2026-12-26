import { normalizeKey } from './catalog.mjs'
import { annotateSkips, cancelSkips, eventWeight, trackKey } from './rank.mjs'

const names = new Map()
for (const line of [
  'original|оригинал|original mix|оригинальная версия', 'super-slowed|super slowed|ultra slowed|супер замедленная',
  'slowed|замедлено|замедленная|замедленный', 'reverb|реверб', 'sped-up|sped up|speed up|ускоренная|ускорено|ускоренный',
  'nightcore|найткор|найткор версия', 'daycore|дейкор', 'phonk-remix|phonk remix|фонк ремикс',
  'remix|ремикс', 'mashup|mash up|мэшап', 'tiktok-version|tiktok version|tik tok version|тикток версия',
  'edit|эдит', 'cover|кавер', 'acoustic|акустика', 'live|лайв', 'instrumental|инструментал|без вокала',
  'bass-boosted|bass boosted|усиленный бас', '8d|8d audio',
]) {
  const [tag,...aliases] = line.split('|')
  for (const alias of [tag,...aliases]) names.set(alias,tag)
}
const label = new RegExp(`(?<![\\p{L}\\p{N}])(${[...names.keys()].sort((a,b)=>b.length-a.length).join('|')})(?![\\p{L}\\p{N}])`,'giu')

export function describeVersion({artist,title}) {
  const tags = new Set()
  const text = String(title || '').trim()
  const base = text.replace(/\(([^()]*)\)|\[([^\]]*)\]|\s+[-–—]\s+(.+)$/gu, (whole,a,b,c,offset) => {
    if (!offset) return whole
    const part = (a ?? b ?? c).toLowerCase().replace(/[_\s]+/g,' ')
    const matches = part.match(label)
    if (!matches) return whole
    for (const match of matches) tags.add(names.get(match))
    return ' '
  })
  const recording = normalizeKey(artist,text)
  return {recording,work:tags.size && base.trim() ? normalizeKey(artist,base) : recording,tags:[...tags]}
}

export function speedEvidence({bpm,referenceBpm,similarity,sameWork}) {
  if (!sameWork || !(similarity >= .90) || !(referenceBpm > 0)) return null
  const ratio = bpm / referenceBpm
  if (ratio >= .75 && ratio <= .95) return 'slowed'
  return ratio >= 1.05 && ratio <= 1.33 ? 'sped-up' : null
}

const genreOf = row => String(row.genre || '').trim().toLowerCase()
const descriptions = new WeakMap()
function describe(row) {
  if (!descriptions.has(row)) descriptions.set(row,describeVersion(row))
  return descriptions.get(row)
}

const indexes = new WeakMap()
function indexFor(metadata) {
  if (indexes.has(metadata)) return indexes.get(metadata)
  const ids = new Map(), keys = new Map()
  for (const row of metadata) {
    ids.set(String(row.id),row)
    const key = describe(row).recording
    keys.set(key,keys.has(key) ? null : row)
  }
  const index = {ids,keys}
  indexes.set(metadata,index)
  return index
}

export function buildVersionTaste(events,metadata,now=Date.now()) {
  if (!events.length) return new Map()
  const {ids,keys} = indexFor(metadata)
  const tracks = new Map()
  const valid = events.filter(e=>!e.preview && !e.error && ['start','like','finish','skip'].includes(e.type))
  for (const e of annotateSkips(cancelSkips(valid),now)) {
    const row = e.catalogId ? ids.get(String(e.catalogId)) : keys.get(normalizeKey(e.artist,e.title))
    if (!row || !genreOf(row)) continue
    const {recording,tags} = describe(row)
    if (!tags.length || (e.songId && normalizeKey(e.artist,e.title)!==recording)) continue
    const item = tracks.get(recording) || {row,total:0,current:0,starts:0}
    tracks.set(recording,item)
    if (e.type==='start') {
      item.total += item.current
      item.current = 0
      if (!e.selected || e.quickSkip || ++item.starts < 2) continue
    }
    const weight = eventWeight(e) * Math.exp(-Math.max(0,now-(e.ts || now))/(21*86400000))
    if (weight > 0) item.current = Math.max(item.current,weight)
    else if (weight < 0 && item.current <= 0) item.current = Math.min(item.current,Math.max(-.35,weight))
  }
  const groups = new Map()
  for (const {row,total,current} of tracks.values()) {
    const score = Math.max(-.35,Math.min(1,total+current))
    if (!score) continue
    const genre = genreOf(row)
    if (!groups.has(genre)) groups.set(genre,new Map())
    const stats = groups.get(genre)
    for (const tag of describe(row).tags) {
      const s = stats.get(tag) || {n:0,positive:0,mass:0}
      s.n++; s.positive += Math.max(0,score); s.mass += Math.abs(score)
      stats.set(tag,s)
    }
  }
  const taste = new Map(), global = new Map()
  for (const [genre,stats] of groups) {
    // A lone skip must not change the baseline for other versions either.
    const supported = [...stats.values()].filter(s=>s.n>=2)
    const rate = (1+supported.reduce((n,s)=>n+s.positive,0))/(2+supported.reduce((n,s)=>n+s.mass,0))
    const deltas = new Map()
    for (const [tag,s] of stats) {
      if (!tag || s.n<2) continue
      const delta = .04*(s.positive-rate*s.mass)/(s.mass+1)
      if (!delta) continue
      deltas.set(tag,delta)
      const values = global.get(tag) || []
      values.push(delta); global.set(tag,values)
    }
    if (deltas.size) taste.set(genre,deltas)
  }
  const shared = new Map()
  for (const [tag,values] of global) {
    if (values.length>=2 && values.every(x=>x*values[0]>0)) shared.set(tag,values.reduce((a,b)=>a+b,0)/values.length/4)
  }
  if (shared.size) taste.set('*',shared)
  return taste
}

const speedCache = new WeakMap()
export function addSpeedHints(taste,meta,tempos,similarity) {
  if (!taste.size || !tempos.size) return
  const cached = speedCache.get(meta)
  if (cached?.tempos === tempos) {
    if (cached.hints.size) taste.set('@speed',cached.hints)
    return
  }
  const refs = new Map(), hints = new Map()
  const bpm = row => tempos.get(trackKey(row.artist,row.title)) ?? tempos.get(row.id)
  meta.forEach((row,i)=>{
    const {tags,work} = describe(row)
    if (row.artist && tags.length===1 && tags[0]==='original' && bpm(row)) refs.set(work,refs.has(work)?null:i)
  })
  if (refs.size) meta.forEach((row,i)=>{
    const {tags,work} = describe(row)
    const ref = refs.get(work)
    if (tags.length || ref==null || !bpm(row)) return
    const tag = speedEvidence({sameWork:true,bpm:bpm(row),referenceBpm:bpm(meta[ref]),similarity:similarity(i,ref)})
    if (tag) hints.set(row.id,tag)
  })
  speedCache.set(meta,{tempos,hints})
  if (hints.size) taste.set('@speed',hints)
}

export function versionBonus(taste,row) {
  if (!taste?.size) return 0
  const local = taste.get(genreOf(row)), shared = taste.get('*')
  if (!local && !shared) return 0
  const {tags} = describe(row)
  const score = tag => local?.get(tag) ?? shared?.get(tag) ?? 0
  if (!tags.length) return score(taste.get('@speed')?.get(row.id))/4
  return tags.reduce((sum,tag)=>sum+score(tag),0)/tags.length
}

const SPEED_TAGS = new Set(['slowed', 'super-slowed', 'sped-up', 'nightcore'])
const isSpeedRow = (row, versionTaste) =>
  describe(row).tags.some(tag => SPEED_TAGS.has(tag)) ||
  ['slowed', 'sped-up'].includes(versionTaste?.get('@speed')?.get(row.id))

/**
 * Потолок скоростных версий (slowed/super-slowed/sped-up/nightcore) в личной волне.
 *
 * versionTaste — бонус по вкусу, arrangeVersions — разведение соседей и дублей
 * работы, sequencePersonal переставляет по темпу и может собрать медленные
 * slowed вместе. Ни один из них не задаёт потолок доли: без него slowed в голове
 * выдачи бывают 50% при доле в каталоге 1.3% и доле среди дослушиваний ~12%.
 * Обычные remix/edit сюда не входят — к ним вкус не ограничиваем.
 *
 * Перестановка, а не удаление: набор и длина очереди сохраняются, лишние версии
 * ждут ближайшего слота, где их доля допустима. Если обычных треков не хватает,
 * оставшиеся версии уходят в конец без потерь.
 */

const MIN_WORK_GAP = 8
const familyCache = new WeakMap()
// Семья версий одной песни (оригинал, slowed/sped up, ремиксы сингла): название до
// первой скобки или « - ». Отдельно от describe().work: у скобки оригинала вроде
// «(HardTrap & Mylancore)» нет тега версии, поэтому work у него отличается от версий.
function familyOf(row) {
  let key = familyCache.get(row)
  if (key) return key
  const title = String(row.title || '').trim()
  const cut = title.search(/[\(\[]|\s+[-–—]\s+/u)
  const base = cut > 0 ? title.slice(0, cut).trim() : title
  key = normalizeKey(String(row.artist || '').split(',')[0].trim(), base)
  familyCache.set(row, key)
  return key
}

// Индекс в list (в ближайших 32 позициях) для трека, не звучавшего в последних
// minGap слотах. Если все рядом стоят версии одной песни — берёт наименее недавний.
function spacedIndex(list, recent, minGap, posOfFamily, rowAt) {
  if (!list.length) return 0
  const windowSet = new Set(recent.slice(-minGap))
  const limit = Math.min(list.length, 32)
  for (let i = 0; i < limit; i++) {
    if (!windowSet.has(familyOf(rowAt(list[i])))) return i
  }
  let best = 0, bestSeen = Infinity
  for (let i = 0; i < list.length; i++) {
    const seen = posOfFamily.get(familyOf(rowAt(list[i]))) ?? -Infinity
    if (seen < bestSeen) { bestSeen = seen; best = i }
  }
  return best
}

export function capSpeedVersions(items, { head = 8, maxInHead = 1, maxShare = 0.15, versionTaste = null, previous = null, minGap = MIN_WORK_GAP } = {}) {
  if (!Array.isArray(items)) return []
  if (items.length < 2 || !(maxShare > 0) || head <= 0) return items.slice()
  const plain = []
  const speed = []
  items.forEach((row, index) => (isSpeedRow(row, versionTaste) ? speed : plain).push({ row, index }))
  const out = []
  const recent = previous ? [familyOf(previous)] : []
  const posOfFamily = new Map()
  if (previous) posOfFamily.set(recent[0], -1)
  let speedUsed = 0
  while (plain.length || speed.length) {
    const pos = out.length
    const headOk = pos >= head || speedUsed < maxInHead
    const shareOk = pos >= head ? (speedUsed + 1) / (pos + 1) <= maxShare : true
    const fromSpeed = speed.length > 0 && (!plain.length || (headOk && shareOk && speed[0].index < plain[0].index))
    let row
    if (fromSpeed) {
      row = speed.splice(spacedIndex(speed, recent, minGap, posOfFamily, x => x.row), 1)[0].row
      speedUsed++
    } else {
      row = plain.splice(spacedIndex(plain, recent, minGap, posOfFamily, x => x.row), 1)[0].row
    }
    out.push(row)
    const fam = familyOf(row)
    recent.push(fam)
    posOfFamily.set(fam, pos)
  }
  return out
}

export function arrangeVersions(items,{previous,unavailable=new Set(),localId,badLocal,cachedId,minGap = MIN_WORK_GAP}={}) {
  const seen = new Set()
  const remaining = items.map(row=>{
    const songId = !row.songId && localId?.(row)
    return songId ? {...row,songId} : row
  }).filter(row=>{
    if (row.songId && badLocal?.has(row.songId)) return false
    if (row.bytes===0 || row.corrupt===true || row.truncated===true || row.mismatch===true) return false
    if (!row.songId && (unavailable.has(row.id) || unavailable.has(row.ytId) ||
      (String(row.id).startsWith('yt:') && unavailable.has(row.id.slice(3))))) return false
    const keys = ['id','songId','ytId','audioHash'].filter(k=>row[k]!=null && row[k]!=='').map(k=>`${k}:${row[k]}`)
    const video = !row.songId && !row.ytId && cachedId?.(row)
    if (video && !unavailable.has(video)) keys.push(`ytId:${video}`)
    if (keys.some(k=>seen.has(k))) return false
    for (const k of keys) seen.add(k)
    return true
  })
  const lead = row => String(row?.artist || '').split(',')[0].trim().toLowerCase()
  let artist = lead(previous)
  const out = []
  const recent = previous ? [familyOf(previous)] : []
  const posOfFamily = new Map()
  if (previous) posOfFamily.set(recent[0], -1)
  while (remaining.length) {
    let next = spacedIndex(remaining, recent, minGap, posOfFamily, row => row)
    const windowSet = new Set(recent.slice(-minGap))
    if (next >= 0 && artist && lead(remaining[next]) === artist) {
      const alternative = remaining.slice(next + 1, next + 5).findIndex(row => lead(row) !== artist && !windowSet.has(familyOf(row)))
      if (alternative >= 0) next += alternative + 1
    }
    const [row] = remaining.splice(next,1)
    out.push(row)
    const fam = familyOf(row)
    recent.push(fam)
    posOfFamily.set(fam, out.length - 1)
    artist = lead(row)
  }
  return out
}
