const STOP_WORDS = new Set(['feat', 'ft', 'featuring', 'remix', 'remaster', 'remastered', 'version', 'edit', 'radio', 'extended', 'mix', 'official', 'audio', 'lyrics', 'prod', 'the', 'and', 'и', 'в'])
export const normWords = (s) => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/gi, ' ').trim()
const wordList = (s) => normWords(s).split(' ').filter((w) => w.length > 0 && !STOP_WORDS.has(w) && !/^\d{4}$/.test(w))

function bigrams(s) {
  const t = ' ' + normWords(s) + ' '
  const set = new Set()
  for (let i = 0; i < t.length - 1; i++) set.add(t.slice(i, i + 2))
  return set
}

export function diceSim(a, b) {
  const A = bigrams(a)
  const B = bigrams(b)
  if (!A.size || !B.size) return 0
  let n = 0
  for (const x of A) if (B.has(x)) n++
  return (2 * n) / (A.size + B.size)
}

function titleSim(want, cand) {
  const w = normWords(want)
  const c = normWords(cand)
  if (!w || !c) return 0
  if (w === c) return 1
  let s = diceSim(want, cand) * 0.8
  if (c.startsWith(w + ' ')) s = Math.max(s, 0.9)
  else if (c.includes(w)) s = Math.max(s, 0.78)
  const wt = wordList(want)
  if (wt.length) {
    const ct = wordList(cand)
    let hit = 0
    for (const t of wt) if (ct.some((x) => x === t || (t.length > 3 && x.startsWith(t)) || (x.length > 3 && t.startsWith(x)))) hit++
    s = Math.max(s, (hit / wt.length) * 0.85)
  }
  return s
}

const SRC_BONUS = { deezer: 0.05, yandex: 0.07, itunes: 0.04 }

export function deezerMetadata(t) {
  const fields = {}
  if (Number.isFinite(t.rank)) fields.popularity = t.rank
  if (t.artist?.picture_medium) fields.artistPhoto = t.artist.picture_medium
  return fields
}

export function rankCatalog(q, rows, max) {
  const query = normWords(q)
  const words = wordList(q)
  const need = words.length ? words : query.split(' ').filter(Boolean)
  const seen = new Map()
  for (const item of rows) {
    if (!item || !item.title) continue
    const title = normWords(item.title)
    const artist = normWords(item.artist)
    const key = title + '|' + artist
    const prev = seen.get(key)
    if (prev) {
      // Источник воспроизведения и метаданные выбираем независимо.
      const winner = (SRC_BONUS[item.source] || 0) > (SRC_BONUS[prev.item.source] || 0) ? item : prev.item
      const merged = { ...winner }
      const popularity = Math.max(prev.item.popularity ?? -1, item.popularity ?? -1)
      if (popularity >= 0) merged.popularity = popularity
      if (!merged.artistPhoto) merged.artistPhoto = prev.item.artistPhoto || item.artistPhoto
      prev.item = merged
      continue
    }
    const tokens = new Set((artist + ' ' + title).split(' '))
    const hits = need.filter(w => tokens.has(w)).length
    const titleScore = titleSim(q, item.title)
    const artistWords = new Set(artist.split(' '))
    const titleWords = new Set(title.split(' '))
    const complete = need.length > 0 && hits === need.length
    const mixed = complete && need.some(w => artistWords.has(w) && !titleWords.has(w)) && need.some(w => !artistWords.has(w))
    const exact = query === title || query === artist || query === artist + ' ' + title || query === title + ' ' + artist
    const score = mixed ? 1.1 : exact ? 1 : complete && need.every(w => artistWords.has(w)) ? 0.9 : titleScore
    seen.set(key, { item, hits, score, titleScore })
  }
  return [...seen.values()]
    // iTunes и Deezer подмешивают «популярное на выборку» без единого слова запроса —
    // отсекаем такой шум, а не заполняем им хвост выдачи до лимита.
    .filter((x) => x.hits > 0 || x.score >= 0.55)
    .sort((a, b) => b.hits - a.hits || b.score - a.score || (b.item.popularity ?? 0) - (a.item.popularity ?? 0))
    .slice(0, max)
    .map((x) => ({ ...x.item, match: Math.round(Math.min(1, x.titleScore / 1.15) * 100) }))
}