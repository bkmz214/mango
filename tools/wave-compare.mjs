// node tools/wave-compare.mjs <data-dir> — только агрегаты, без записи в профиль.
import { DatabaseSync } from 'node:sqlite'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { matrixFor } from './vector-cache.mjs'
import { discoveryBonus, playlistTaste } from './playlist-taste.mjs'
import { replayAt } from './wave-eval.mjs'

const dir = process.argv[2] || 'data'
const read = name => JSON.parse(readFileSync(join(dir, name + '.json'), 'utf8'))
const db = new DatabaseSync(join(dir, 'catalog.db'), { readOnly: true })
const raw = read('listen')
const until = Number(process.argv.find(arg => arg.startsWith('--until='))?.slice(8) ?? Infinity)
const events = (raw.events ?? raw).filter(e => e.ts > 0 && e.ts <= until && !e.preview && !e.technical).sort((a,b) => a.ts - b.ts)
if (events.length < 8) throw Error('Для семи срезов нужно минимум 8 событий')
const libVectors = read('library-vectors'), seedVectors = read('seed-vectors')
const m = matrixFor(db)
const playlists = read('catalog-playlists').playlists
const graph = existsSync(join(dir,'artist-graph.json')) ? read('artist-graph') : null
const songs = []
if (existsSync(join(dir,'navidrome.db'))) {
  const nd = new DatabaseSync(join(dir,'navidrome.db'), {readOnly:true})
  try { songs.push(...nd.prepare('SELECT id,artist,title,size FROM media_file WHERE size>0').all()) }
  finally { nd.close() }
}
const taste = playlistTaste(playlists,m,libVectors,seedVectors,songs,graph)
const before = taste.bonus.slice()
for (const [i,item] of taste.discoveries) before[i] = item.original
const boosted = taste.discoveries.size
console.log({events:events.length, until:events.at(-1).ts, catalog:m.count, matched:taste.matched, boosted})
// Текущие плейлисты и каталог фиксированы: даты добавления неизвестны.
const cuts = Array.from({length:8}, (_,i) => i === 7 ? events.at(-1).ts + 1 : events[Math.floor(events.length*(i+1)/8)].ts)
const personalQueue = process.argv.includes('--queue')
const totals = {}
for (let i=0; i<7; i++) {
  let base, previous
  const playlistBonus = discoveryBonus(taste,m,events.filter(e=>e.ts<cuts[i]))
  for (const [mode, options] of Object.entries({base:{}, previous:{playlistBonus:before}, full:{playlistBonus,visible:0}, mixed:{playlistBonus}})) {
    const {queue,...scores} = replayAt(db,events,cuts[i],cuts[i+1],{libVectors,seedVectors,personalQueue,...options})
    base ??= queue
    if (!personalQueue && mode === 'mixed' && base.slice(0,15).some((key,j) => queue[j] !== key)) throw Error('Changed protected prefix')
    const total = totals[mode] ??= {changed:0}
    total.changed += queue.filter(key => !base.includes(key)).length
    if (mode === 'previous') previous = queue
    if (mode === 'mixed') total.vsPrevious = (total.vsPrevious || 0) + queue.filter(key => !previous.includes(key)).length
    for (const [key,value] of Object.entries(scores)) total[key] = (total[key] || 0) + value
  }
}
db.close()
console.table(totals)
