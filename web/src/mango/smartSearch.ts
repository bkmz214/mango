import { normWords, type HubMedia } from '../api'

const latin = "qwertyuiop[]asdfghjkl;'zxcvbnm,."
const russian = 'йцукенгшщзхъфывапролджэячсмитьбю'
const letters = 'абвгдежзийклмнопрстуфхцчшщъыьэюя'
const sounds = 'a b v g d e zh z i y k l m n o p r s t u f h ts ch sh sch - y - e yu ya'.split(' ')
const toRu = new Map(sounds.map((s, i) => [s, letters[i]]))
for (const [s, c] of Object.entries({ shch: 'щ', yo: 'е', kh: 'х', e: 'е', y: 'ы', c: 'к', j: 'й', q: 'к', w: 'в', x: 'кс' })) toRu.set(s, c)
const roman = (s: string) => s.replace(/[а-я]/g, c => sounds[letters.indexOf(c)] || c).replace(/-/g, '')

// Запасные написания нужны только если каталог не понял исходный ввод.
export function alternatives(raw: string) {
  const q = raw.toLowerCase().trim().replace(/ё/g, 'е')
  if (q.length < 3 || q.length > 100 || !/[а-яa-z]/.test(q)) return []
  const [from, to] = /[а-я]/.test(q) ? [russian, latin] : [latin, russian]
  const swapped = Array.from(q, c => to[from.indexOf(c)] ?? c).join('')
  const ru = q.replace(/shch|sch|zh|ch|sh|ya|yu|yo|kh|ts|[a-z]/g, token => toRu.get(token) || token)
  return [...new Set([swapped, /[а-я]/.test(q) ? roman(q) : ru])].filter(s => s && s !== q)
}

// Одна пропущенная, лишняя, заменённая буква или перестановка соседних букв.
function typo(a: string, b: string) {
  if (Math.min(a.length, b.length) < 4 || Math.abs(a.length - b.length) > 1) return false
  if (a.length < b.length) return typo(b, a)
  let i = 0
  while (i < b.length && a[i] === b[i]) i++
  if (a.length > b.length) return a.slice(i + 1) === b.slice(i)
  return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2))
}

function strength(q: string, words: string[]) {
  if (words.includes(q)) return 10
  if (q.length >= 3 && words.some(w => w.startsWith(q))) return 8
  if (words.some(w => typo(q, w))) return 7
  return 0
}

const versions = /^(remix|rmx|slowed|sped|live|cover|karaoke|instrumental|кавер|ремикс|караоке|минус|концертная)$/
function queries(q: string) {
  return [q, ...alternatives(q)].map(s => normWords(s).split(' ').filter(Boolean)).filter(a => a.length)
}

export function matchesQuery(q: string, row: HubMedia) {
  const terms = normWords(row.artist + ' ' + row.title).split(' ')
  const words = normWords(q).split(' ').filter(Boolean)
  return words.length > 0 && words.every(w => strength(w, terms) > 0)
}

/**
 * Официальный ролик артиста на YouTube. Topic-каналы — очевидно да. Но у
 * артистов вроде FACE официальный канал называется «Face Music» и не имеет
 * суффикса Topic; такие ролики узнаём по названию «Исполнитель – Трек» и
 * названию канала, содержащему исполнителя. Остальные lyrical/slowed-ролики
 * по-прежнему отсекаются.
 */
export function isOfficialYoutube(row: HubMedia) {
  const artist = String(row.artist || '')
  if (/\s[-–—]\sTopic\s*$/i.test(artist)) return true
  const m = String(row.title || '').match(/^(.{2,60}?)\s+[-–—]\s+(.+)$/)
  if (!m) return false
  const credit = normWords(m[1]).split(' ').filter(Boolean)
  const channel = normWords(artist).split(' ').filter(Boolean)
  if (!credit.length || !channel.length) return false
  return credit.every((w) => channel.includes(w)) || channel.every((w) => credit.includes(w))
}

export function songsOnly(rows:HubMedia[], q='') {
  const seen=new Map<string,number>()
  const out:HubMedia[]=[]
  const full=(row:HubMedia)=>row.id.startsWith('ym:')||row.source==='yandex'||row.id.startsWith('sc:')||!!row.url||row.id.startsWith('yt:')
  const own=normWords(q)
  for(const row of rows){
    const youtube=row.id.startsWith('yt:') || /^(yt|youtube)$/i.test(row.source||'')
    // Официальный канал артиста может называться просто «nashi» без «- Topic»
    // и без «Исполнитель - Трек» в названии. Если имя канала точно совпадает
    // с исходным запросом, это его ролик, а не фанатская заливка.
    const ownChannel = own && normWords(row.artist) === own
    if(youtube && !isOfficialYoutube(row) && !ownChannel)continue
    const artist=normWords((row.artist||'').replace(/\s[-–—]\sTopic\s*$/i,''))
    const key=artist && row.title ? artist+'|'+normWords(row.title) : row.id
    if(!seen.has(key)){seen.set(key,out.length);out.push(row);continue}
    const at=seen.get(key)!
    // Полный источник важнее карточки каталога с тем же треком.
    if(!full(out[at]) && full(row))out[at]=row
  }
  return out
}

export function rankSearch(q: string, rows: HubMedia[]) {
  const variants = queries(q)
  const scored = rows.map(row => {
    const title = normWords(row.title), artist = normWords(row.artist)
    const t = title.split(' '), a = artist.split(' ')
    const score = Math.max(...variants.map((words, index) => {
      const matches = words.map(w => Math.max(strength(w, t), strength(w, a)))
      const full = matches.every(Boolean)
      const query = words.join(' ')
      const exact = title === query || artist === query
      const artistWord = words.length === 1 ? words[0] : ''
      const byArtist = words.every(w => a.includes(w)) && (query === artist || (artistWord.length >= 3 && (a[0] === artistWord || a.at(-1) === artistWord)))
      // Поиск по исполнителю («nashi») не должен штрафоваться за версии его песен
      // (slowed/sped up): человек ищет артиста, а не конкретное название.
      const exactArtistQuery = artistWord.length >= 3 && artist === artistWord
      const extraVersion = !exactArtistQuery && t.some(w => versions.test(w) && !words.includes(w))
      const both = words.some(w => a.includes(w) && !t.includes(w)) && words.some(w => t.includes(w))
      let score = (full ? 100 : 0) + matches.reduce((n, m) => n + m, 0) * 4 / words.length
        + (byArtist ? 28 : exact ? 14 : 0) + (both && full ? 18 : 0) - (extraVersion ? 22 : 0)
      // Транслитерация — запасной путь. Если артист есть в исходной раскладке
      // («nashi»), его треки должны быть выше «Наши», найденных через «наши».
      if (index) score -= 90
      else if (artist === query) score += 80
      return score
    }))
    return { row, score: score + Math.min(12, Math.max(0, row.popularity || 0) / 80000) }
  })
  const words = queries(q)[0] || []
  const variantsAll = queries(q)
  const relevant = scored
    .filter(({ row, score }) => {
      const external = row.id.startsWith('yt:') || row.id.startsWith('sc:') || /^(yt|youtube|soundcloud)$/i.test(row.source || '')
      if (!external || !words.length) return !external
      const hay = normWords(row.artist + ' ' + row.title).split(' ')
      const hits = Math.max(...variantsAll.map(v => v.filter(w => strength(w, hay) > 0).length))
      // Мусорные ролики и SC-треки, где совпало одно случайное слово, не показываем.
      return score >= 35 && hits / words.length >= 0.5 && hits >= Math.min(2, words.length)
    })
    .sort((a, b) => b.score - a.score)
  return songsOnly(relevant.map(x => x.row), q)
}

export function matchingArtists(q: string, rows: HubMedia[], split: (s: string) => string[]) {
  const variants = queries(q)
  const artists = new Map<string, { name: string; photo?: string; score: number }>()
  for (const row of rows) {
    for (const [i, name] of split(row.artist || '').entries()) {
      const key = normWords(name), parts = key.split(' ')
      const score = Math.max(...variants.map((words, index) => {
        let s = 0
        if (words.join(' ') === key) s = 3
        else if (words.every(w => strength(w, parts))) s = 2
        else if (words.some(w => w.length >= 3 && parts.includes(w)) && words.every(w => strength(w, parts) || strength(w, normWords(row.title).split(' ')))) s = 1
        // Точное имя в исходной раскладке выше транслитерированного.
        return s ? s + (index === 0 ? 0.5 : 0) : 0
      }))
      if (!score || !key) continue
      const prev = artists.get(key)
      artists.set(key, { name, photo: prev?.photo || (i === 0 ? row.artistPhoto : undefined), score: Math.max(score, prev?.score || 0) })
    }
  }
  return [...artists.values()].sort((a, b) => b.score - a.score).slice(0, 3)
}
