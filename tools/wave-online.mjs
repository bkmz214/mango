// Онлайн-радио по вкусу: то, чего нет в локальном каталоге.
//
// Раньше волна выбирала только из catalog.db (5 тыс. треков, засеянных один
// раз под один вкус) и локальной библиотеки. Человек с джазом, классикой,
// металом или попом видел пустую или перекошенную волну, пока проходил
// медленный фоновый /grow. Теперь на каждый запрос волны (личной, без
// жанрового фильтра) волна подтягивает кандидатов из iTunes по вкусу:
// артистам из онбординга/истории, их похожим коллегам (граф Deezer) и
// опорам выбранных стилей. Кандидаты ранжируются без векторов — по весу
// затравки, близости (похожий артист) и позиции в выдаче iTunes — и
// встраиваются в выдачу наравне с каталогом. Играет такой трек так же,
// как свежие релизы: через /yt-audio по artist+title.
//
// Модуль чистый: сеть и хранилище приходят через deps, поэтому правила
// проверяются тестами без интернета.

import { trackKey, eventWeight, playedRatio } from './rank.mjs'
import { pickItunesTracks, normArtist, translitRu } from './grow-sources.mjs'

const DAY = 86400000

export const ONLINE_TTL_MS = 6 * 3600 * 1000

// Кириллические и «неправильные» написания артистов, которых нет в каталоге:
// человек вписывает имя по-русски, а iTunes знает исполнителя только под его
// стилизованным ником. Сводим такие варианты к каноническому имени, чтобы
// работали и онлайн-поиск, и сборка профиля онбординга.
export const ARTIST_ALIASES = new Map([
  ['madk1d', 'madk1d'], ['madkid', 'madk1d'], ['medkid', 'madk1d'],
  ['мэдкид', 'madk1d'], ['медкид', 'madk1d'], ['мэд кид', 'madk1d'], ['мед кид', 'madk1d'],
  ['пошлая молли', 'Пошлая Молли'], ['пошлая моли', 'Пошлая Молли'],
  ['poshlaya molly', 'Пошлая Молли'], ['poshlaya moli', 'Пошлая Молли'], ['poshlaya moly', 'Пошлая Молли'],
])

export function canonicalArtist(name) {
  const raw = String(name || '').trim().replace(/\s+/g, ' ')
  if (!raw) return raw
  const key = raw.toLowerCase().replace(/ё/g, 'е')
  return ARTIST_ALIASES.get(key) || raw
}

// Праздничные хиты (рождественские синглы, «Jingle Bells», «Sleigh Ride»)
// iTunes подмешивает в выдачу любого артиста круглый год. В персональное
// радио они попадают как случайный шум, поэтому в отбор не идут.
const HOLIDAY_RE = /christmas|xmas|santa claus|santa's|sleigh ride|jingle bell|rudolph|frosty the snowman|let it snow|winter wonderland|feliz navidad|auld lang syne|happy new year|с новым годом|новый год|рождеств|noël|weihnacht|joulu/i

export function isHolidayTitle(title) {
  return HOLIDAY_RE.test(String(title || ''))
}

/** Разбить составного артиста «A & B, C feat. D» на отдельных исполнителей. */
export function splitArtistName(name) {
  const full = String(name || '').trim()
  if (!full) return []
  const parts = full.split(/\s*(?:,|&|\bfeat\.?|\bft\.?|\bvs\.?|\bx\b|\bwith\b)\s*/i)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2)
  return [...new Set([full, ...parts])]
}

/**
 * Затравки вкуса: артисты онбординга и истории + выбранные стили.
 * @returns {{kind:'artist'|'style', value:string, weight:number, source:string}[]}
 */
export function buildTasteSeeds({ choice, events = [], downloads = [], now = Date.now(), limit = 28 } = {}) {
  const artists = []
  const styles = []
  const history = []
  const seen = new Set()
  const add = (list, seed) => {
    const k = seed.kind + ':' + normArtist(seed.value)
    if (!normArtist(seed.value) || seen.has(k)) return
    seen.add(k)
    list.push(seed)
  }
  // Поведение важнее стартового выбора: что человек реально дослушивает и
  // лайкает, то и должно вести онлайн-радио. Скипы (включая быстрые) здесь
  // считаются мягким минусом: выбранный в онбординге артист, которого
  // стабильно пролистывают и ни разу не дослушали, больше не затравка.
  const pos = new Map()
  const neg = new Map()
  const names = new Map()
  // Составной кредит «A, B & C» — сигнал про каждого участника, а не только
  // про первого. Раньше ключом был весь кредит целиком: лайки «sma$her & MXZI»
  // и «sma$her, MC DA$ILVA» считались разными артистами, занимали места в
  // топ-12 и схлопывались в одного при разборе на части — остальные любимые
  // исполнители (MUPP, Hardx, NTLXSQ? и т.д.) в затравки не попадали. Теперь
  // вес события делится между всеми участниками кредита.
  const creditParts = (raw) => {
    const full = canonicalArtist(raw)
    const parts = splitArtistName(full)
    return parts.length > 1 ? parts.slice(1) : parts
  }
  // Скип после лайка/дослушивания и скип после заметного прослушивания
  // («завлекла, но не удержала до конца») — не минус артисту.
  const likedFinished = new Set()
  for (const e of Array.isArray(events) ? events : []) {
    if (!e || e.preview || e.technical) continue
    if (e.type !== 'like' && e.type !== 'finish') continue
    const k = trackKey(e.artist, e.title)
    if (k !== '|') likedFinished.add(k)
  }
  for (const e of events || []) {
    if (!e || !e.artist || e.preview || e.technical) continue
    const age = Math.max(0, now - (Number(e.ts) || now))
    if (age > 90 * DAY) continue
    const type = String(e.type || '')
    if (type !== 'finish' && type !== 'like' && type !== 'skip' && type !== 'dislike') continue
    if (type === 'skip') {
      if (likedFinished.has(trackKey(e.artist, e.title))) continue
      const ratio = playedRatio(e)
      const pos = Number(e.pos)
      if ((ratio != null && ratio >= 0.25) || (Number.isFinite(pos) && pos >= 20)) continue
    }
    const w = eventWeight(e) / (1 + age / (30 * DAY))
    if (!w) continue
    const parts = creditParts(e.artist).filter((part) => normArtist(part))
    if (!parts.length) continue
    const share = w / parts.length
    for (const part of parts) {
      const key = normArtist(part)
      names.set(key, part)
      if (share > 0) pos.set(key, (pos.get(key) || 0) + share)
      else neg.set(key, (neg.get(key) || 0) + Math.abs(share))
    }
  }
  // Скачанное — явный выбор: человек сам сохранил трек, даже если ещё не
  // дослушал его в приложении. Артисты свежих скачиваний идут в историю с
  // весом лайка и тем же затуханием, иначе новая волна узнаёт о них только
  // после нескольких прослушиваний.
  for (const d of downloads || []) {
    if (!d || !d.artist || !d.title) continue
    const ts = Number(d.ts)
    const age = Math.max(0, now - (Number.isFinite(ts) ? ts : now))
    if (age > 90 * DAY) continue
    const parts = creditParts(d.artist).filter((part) => normArtist(part))
    if (!parts.length) continue
    const share = (2 / (1 + age / (30 * DAY))) / parts.length
    for (const part of parts) {
      const key = normArtist(part)
      names.set(key, part)
      pos.set(key, (pos.get(key) || 0) + share)
    }
  }
  // Больше разных любимых артистов — по одному-два трека на каждого, а не
  // по два с половины списка. 14 из истории + 8 из онбординга + стили.
  const HISTORY_SEEDS = 14
  const top = [...pos.keys()]
    .map((key) => ({ key, net: (pos.get(key) || 0) - (neg.get(key) || 0) }))
    .filter((x) => x.net > 0)
    .sort((a, b) => b.net - a.net || String(names.get(a.key) || a.key).localeCompare(String(names.get(b.key) || b.key)))
    .slice(0, HISTORY_SEEDS)
  for (const { key } of top) {
    // Вес как у онбординга: порядок решает обход затравок и соль, а не один
    // «самый любимый» артист (лимиты selectOnline дают ему не больше двух треков).
    add(history, { kind: 'artist', value: names.get(key) || key, weight: 3, source: 'history' })
  }
  const scoreOf = (raw) => {
    let p = 0
    let n = 0
    for (const part of splitArtistName(canonicalArtist(raw))) {
      const key = normArtist(part)
      p += pos.get(key) || 0
      n += neg.get(key) || 0
    }
    return { p, n }
  }
  for (const raw of (choice && choice.artists) || []) {
    const full = canonicalArtist(raw)
    if (!full) continue
    const { p, n } = scoreOf(full)
    if (p <= 0 && n > 0) continue
    // «ICEGERGERT, A-THIS 52» iTunes не найдёт целиком — ищем каждого по отдельности.
    const parts = splitArtistName(full)
    for (const part of parts.length > 1 ? parts.slice(1) : parts) add(artists, { kind: 'artist', value: part, weight: 3, source: 'onboarding' })
  }
  for (const raw of (choice && choice.tags) || []) {
    const tag = String(raw || '').trim().toLowerCase()
    if (!tag || /^\d+$/.test(tag)) continue
    add(styles, { kind: 'style', value: tag, weight: 2, source: 'onboarding' })
  }
  // Стили не вытесняются длинным списком артистов: человек может выбрать и
  // десять исполнителей, и пару жанров — в онлайне должны быть оба сигнала.
  const out = [...history.slice(0, HISTORY_SEEDS), ...artists.slice(0, 8), ...styles.slice(0, 5), ...history.slice(HISTORY_SEEDS)]
  return out.slice(0, Math.max(1, limit))
}

/**
 * Сверка артиста из выдачи Яндекса с затравкой. В отличие от artistMatches
 * (там однословное имя ищется только по краям кредита), здесь имя может стоять
 * в любом месте списка соавторов: «Sadfriendd» в «Yb Wasg'ood, Sadfriendd,
 * Obviousgod» — это он же. Сверяем по целым словам в обоих алфавитах, поэтому
 * «Samik» не совпадает с «Samik Ayniya» у Cheikh Adda (нет слова samik в
 * имени артиста), а «Flame Runner» — с «Eru Flow Flame» / «Aries Light Runner».
 */
export function yandexArtistMatches(seedName, trackArtist) {
  const q = normArtist(seedName)
  const cand = normArtist(trackArtist)
  if (!q || !cand) return false
  const run = (hay, needle) => {
    const h = hay.split(' ').filter(Boolean)
    const n = needle.split(' ').filter(Boolean)
    if (!n.length || n.length > h.length) return false
    for (let i = 0; i + n.length <= h.length; i += 1) {
      let ok = true
      for (let k = 0; k < n.length; k += 1) if (h[i + k] !== n[k]) { ok = false; break }
      if (ok) return true
    }
    return false
  }
  if (run(cand, q)) return true
  return run(translitRu(cand), translitRu(q))
}

/**
 * Строгая сверка для треков «похожих артистов»: имя должно быть отдельным
 * исполнителем в кредите, а не началом чужого имени. Deezer относит к
 * TommyMuzzic соседа «Pearl» — и поиск iTunes по нему приносил Pearl Jam —
 * Daughter. Для своих затравок сравнение мягче (можно фичеринги), для
 * рекомендаций — только точное совпадение части кредита.
 */
export function creditArtistMatches(name, trackArtist) {
  const q = normArtist(name)
  if (!q) return false
  const tq = translitRu(q)
  for (const part of splitArtistName(canonicalArtist(trackArtist))) {
    const p = normArtist(part)
    if (!p) continue
    if (p === q) return true
    const tp = translitRu(p)
    if (tq && tp && tp === tq) return true
  }
  return false
}

export function onlineSignature(seeds) {
  return (seeds || []).map((s) => s.kind + ':' + normArtist(s.value)).join('|')
}

/**
 * Радио от одного артиста: его треки + треки похожих артистов.
 * deps.itunesSearch(name, limit) -> элементы вида { id, artist, title, preview, duration, ... }
 * deps.relatedArtists(name) -> имена похожих артистов
 */
export async function fetchArtistRadio(name, deps, { ownLimit = 5, relatedArtists = 3, relatedPer = 3, relatedIfOwnBelow = 3, skipOwn = false } = {}) {
  const out = []
  const seen = new Set()
  const push = (track, meta) => {
    if (!track || !track.title || !track.artist || !track.preview) return
    const dur = Number(track.duration) || 0
    if (dur && dur < 45) return
    const k = trackKey(track.artist, track.title)
    if (seen.has(k)) return
    seen.add(k)
    out.push({ track, ...meta })
  }
  let own = []
  if (!skipOwn) {
    try {
      const list = await deps.itunesSearch(name, 25)
      own = pickItunesTracks(list, name, ownLimit)
    } catch { /* iTunes не ответил — пробуем похожих */ }
  }
  own.forEach((t, i) => push(t, { via: 'artist', position: i, seedArtist: name }))
  // Похожие артисты — только когда своих треков в iTunes мало (редкий или
  // малоизвестный исполнитель). Для популярных затравок хватает собственных
  // треков, а граф похожих у рэп-артистов (BNYX®, Billy Marchiafava) приносил
  // сплошной чужой рэп и лишние запросы к iTunes.
  if (out.length >= relatedIfOwnBelow) return out
  let related = []
  try {
    related = (await deps.relatedArtists(name)) || []
  } catch { related = [] }
  const relNames = []
  const seenRel = new Set([normArtist(name)])
  for (const rn of related) {
    const key = normArtist(rn)
    if (!key || seenRel.has(key)) continue
    seenRel.add(key)
    relNames.push(String(rn))
    if (relNames.length >= relatedArtists) break
  }
  const batches = await Promise.all(relNames.map(async (rn, ri) => {
    try {
      const list = await deps.itunesSearch(rn, 12)
      return pickItunesTracks(list, rn, relatedPer)
        .filter((t) => creditArtistMatches(rn, t.artist))
        .map((t, i) => ({ track: t, via: 'related', relatedTo: name, relatedRank: ri, position: i }))
    } catch { return [] }
  }))
  for (const batch of batches) for (const item of batch) push(item.track, { via: item.via, relatedTo: item.relatedTo, relatedRank: item.relatedRank, position: item.position })
  return out
}

/** Оценка онлайн-кандидата: вес затравки × близость × позиция в выдаче. */
export function scoreOnlineTrack(entry, seed) {
  const base = Number(seed.weight) || 1
  if (entry.via === 'related') {
    return base * 0.6 * (1 - 0.08 * (entry.position || 0)) * (1 - 0.1 * (entry.relatedRank || 0))
  }
  return base * (1 - 0.05 * (entry.position || 0))
}

/** Кандидат в формате элемента волны (как у freshWave: id 'itunes:…', source 'itunes'). */
export function onlineWaveItem(entry, seed, score) {
  const t = entry.track
  const item = {
    id: t.id || ('itunes:' + normArtist(t.artist) + ':' + normArtist(t.title)),
    title: t.title,
    artist: t.artist,
    album: t.album || '',
    cover: t.cover || '',
    preview: t.preview || '',
    duration: Number(t.duration) || 0,
    genre: t.genre || '',
    releaseDate: t.releaseDate || null,
    year: t.year || null,
    source: 'itunes',
    online: true,
    via: entry.via === 'related' ? 'related' : (seed.style ? 'style' : 'artist'),
    reason: entry.via === 'related' ? 'похож на ' + (entry.relatedTo || seed.value) : (seed.style ? 'стиль: ' + seed.label : 'твой артист'),
    onlineScore: Math.round(score * 1000) / 1000,
    seed: String(seed.value || ''),
  }
  return item
}

/** Кандидат из Яндекса: полный трек по ymId, без iTunes-превью. */
export function yandexOnlineWaveItem(track, seed, score) {
  const id = String(track && track.id || '')
  if (!/^ym:\d+:\d*$/.test(id) || !track.title || !track.artist) return null
  const relatedTo = seed.relatedTo || ''
  return {
    id,
    title: track.title,
    artist: track.artist,
    album: track.album || '',
    cover: track.cover || '',
    duration: Number(track.duration) || 0,
    source: 'yandex',
    online: true,
    via: relatedTo ? 'related' : (seed.style ? 'style' : 'artist'),
    reason: seed.style ? 'стиль: ' + (seed.label || seed.value) : (relatedTo ? 'похож на ' + relatedTo : 'твой артист'),
    onlineScore: Math.round(score * 1000) / 1000,
    seed: String(seed.value || ''),
    ...(relatedTo ? { discovery: true, relatedTo } : {}),
  }
}

/**
 * Сверка артиста SoundCloud с затравкой: имя должно быть в кредите
 * (artist/uploader) или в фичеринге названия («Track (feat. X)»,
 * «при уч. X»). Иначе поиск по «TommyMuzzic» приносит чужие ремиксы,
 * где затравка лишь похожа по названию.
 */
export function scArtistMatches(seedName, track) {
  const q = String(seedName || '').trim()
  if (!q) return false
  for (const a of [track && track.artist, track && track.uploader].filter(Boolean)) {
    if (creditArtistMatches(q, a)) return true
  }
  const title = String((track && track.title) || '')
  for (const m of title.matchAll(/[(\[]\s*(?:feat\.?|ft\.?|with|при\s+уч\.?)\s*([^)\]]+)[)\]]/gi)) {
    if (creditArtistMatches(q, m[1])) return true
  }
  return false
}

/** Кандидат из SoundCloud: полный трек по permalink, играет через /sc-audio. */
export function soundcloudOnlineWaveItem(track, seed, score) {
  const id = String(track && track.id || '')
  const url = String(track && track.url || '')
  if (!/^sc:\d+$/.test(id) || !/^https?:\/\//i.test(url) || !track.title || !track.artist) return null
  const relatedTo = seed.relatedTo || ''
  return {
    id,
    url,
    title: track.title,
    artist: track.artist,
    album: '',
    cover: track.cover || '',
    duration: Number(track.duration) || 0,
    source: 'soundcloud',
    online: true,
    via: relatedTo ? 'related' : (seed.style ? 'style' : 'artist'),
    reason: seed.style ? 'стиль: ' + (seed.label || seed.value) : (relatedTo ? 'похож на ' + relatedTo : 'твой артист'),
    onlineScore: Math.round(score * 1000) / 1000,
    seed: String(seed.value || ''),
    ...(relatedTo ? { discovery: true, relatedTo } : {}),
  }
}

/**
 * Отобрать онлайн-кандидатов из пула: без недавно слышанного, по одному треку
 * на точного артиста, не больше двух треков на ЛЮБОГО участника кредита
 * (включая соавторов: BNYX®, Billy Marchiafava, Sadfriendd больше двух раз
 * в волне не появятся, даже если каждый раз они в другом составе) и не больше
 * двух треков на одну затравку.
 *
 * Первый проход — круговой обход: по одному лучшему треку с каждой затравки,
 * поэтому волна складывается из разных любимых артистов, а не из топ-2
 * половины списка. Второй проход добирает вторые треки затравок, если в волне
 * ещё остались места.
 */
export function selectOnline(pool, { limit = 8, events = [], now = Date.now(), heardDays = 14, skipKeys = new Set(), salt = 0, avoidCredits = null, maxPerCredit = 2, maxPerSeed = 2 } = {}) {
  const MAX_PER_CREDIT = Math.max(1, Number(maxPerCredit) || 2)
  const MAX_PER_SEED = Math.max(1, Number(maxPerSeed) || 2)
  const heard = new Set()
  for (const e of events || []) {
    if (!e || !e.artist || !e.title || e.preview) continue
    const ts = Number(e.ts) || 0
    if (ts && now - ts > heardDays * DAY) continue
    heard.add(trackKey(e.artist, e.title))
  }
  // Соль меняет порядок и выборку внутри пула: «Обновить» показывает другие
  // онлайн-треки, а не тот же топ, пока пул не выдохнется.
  const saltSeed = Number(salt) || 0
  const noise = (id) => {
    let h = (saltSeed ^ 0x9e3779b9) >>> 0
    const s = String(id || '')
    for (let i = 0; i < s.length; i += 1) h = Math.imul(h ^ s.charCodeAt(i), 0x85ebca6b) >>> 0
    h ^= h >>> 13
    h = Math.imul(h, 0xc2b2ae35) >>> 0
    h ^= h >>> 16
    return (h >>> 0) / 4294967296
  }
  const rank = (item) => (Number(item.onlineScore) || 0) * (saltSeed ? 0.72 + 0.56 * noise(item.id || (item.artist + '|' + item.title)) : 1)
  // При равной оценке Яндекс впереди iTunes: он отдаёт полный трек напрямую
  // (без YouTube-резолва, который часто упирается в bot-check), а для
  // одноимённых артистов это ещё и правильный тёзка из того же региона.
  const sourceBias = (item) => (item && item.source === 'yandex' ? 0 : 1)
  // Запасной источник (iTunes-радио для артистов, которых Яндекс не знает)
  // идёт после проверенных яндексовских треков: он нужен, только когда своих
  // треков не хватило на долю онлайна. Так волна с токеном не тратит слоты
  // на превью-соседей, которые потом не открываются через YouTube.
  const fallbackBias = (item) => (item && item.fallback ? 1 : 0)
  const sorted = [...pool].sort((a, b) => fallbackBias(a) - fallbackBias(b) || rank(b) - rank(a) || sourceBias(a) - sourceBias(b) || String(a.id).localeCompare(String(b.id)))
  const out = []
  const used = new Set()
  const artists = new Set()
  const credits = new Map()
  const seedUses = new Map()
  const keys = new Set(skipKeys || [])
  const seedKeyOf = (item) => {
    const raw = item && item.seed != null ? String(item.seed) : ''
    return raw ? normArtist(raw) : ''
  }
  const creditKeys = (item) => [...new Set(splitArtistName(String(item.artist || '')).map((p) => normArtist(p)).filter(Boolean))]
  const allowed = (item, pass) => {
    if (used.has(item)) return false
    if (isHolidayTitle(item.title)) return false
    const key = trackKey(item.artist, item.title)
    if (heard.has(key) || keys.has(key)) return false
    const a = normArtist(item.artist)
    if (!a || artists.has(a)) return false
    const seedKey = seedKeyOf(item)
    if (seedKey) {
      const uses = seedUses.get(seedKey) || 0
      if (pass === 0 && uses > 0) return false
      if (pass > 0 && uses !== pass) return false
      if (uses >= MAX_PER_SEED) return false
    }
    for (const c of creditKeys(item)) {
      if (avoidCredits && avoidCredits.has(c)) return false
      if ((credits.get(c) || 0) >= MAX_PER_CREDIT) return false
    }
    return true
  }
  const take = (item) => {
    keys.add(trackKey(item.artist, item.title))
    artists.add(normArtist(item.artist))
    for (const c of creditKeys(item)) credits.set(c, (credits.get(c) || 0) + 1)
    const seedKey = seedKeyOf(item)
    if (seedKey) seedUses.set(seedKey, (seedUses.get(seedKey) || 0) + 1)
    used.add(item)
    out.push(item)
  }
  for (let pass = 0; pass < MAX_PER_SEED && out.length < limit; pass += 1) {
    for (const item of sorted) {
      if (out.length >= limit) break
      if (!allowed(item, pass)) continue
      take(item)
    }
  }
  return out
}

/**
 * Размешать SoundCloud в первые target онлайн-слотов: первые `head` треков
 * (быстрый Яндекс) не трогаем, дальше облако равномерно встаёт среди
 * остальных, чтобы оно реально попадало в волну, а не оставалось в хвосте
 * выдачи selectOnline (первые 18 слотов берутся с начала). Порядок внутри
 * источников сохраняется; лишние треки дописываются в конец.
 */
export function interleaveOnlineSources(list, { head = 3, target = null, cloudShare = 0.3, cloudSource = 'soundcloud' } = {}) {
  const rows = Array.isArray(list) ? list.slice() : []
  if (rows.length < 2) return rows
  const tgt = Math.max(1, Math.min(rows.length, Math.floor(Number(target) || rows.length)))
  const h = Math.max(0, Math.min(tgt, Math.floor(Number(head) || 0)))
  const headRows = []
  const rest = []
  for (const it of rows) {
    if (headRows.length < h && !(it && it.source === cloudSource)) headRows.push(it)
    else rest.push(it)
  }
  const cloud = rest.filter((it) => it && it.source === cloudSource)
  if (!cloud.length) return rows
  const main = rest.filter((it) => !(it && it.source === cloudSource))
  if (!main.length) return rows
  const slots = Math.max(0, tgt - h)
  if (slots < 2) return rows
  const wantCloud = Math.min(cloud.length, Math.max(1, Math.round(slots * Math.max(0, Math.min(1, Number(cloudShare) || 0)))))
  let takeCloud = Math.min(wantCloud, slots)
  let takeMain = Math.min(main.length, slots - takeCloud)
  if (takeMain + takeCloud < slots) takeCloud = Math.min(cloud.length, slots - takeMain)
  const n = takeMain + takeCloud
  if (takeCloud < 1 || n < 2) return rows
  if (n === takeCloud) return headRows.concat(cloud.slice(0, takeCloud), main.concat(cloud.slice(takeCloud)))
  const cloudPos = new Set()
  for (let i = 0; i < takeCloud; i += 1) cloudPos.add(Math.min(n - 1, Math.floor(((i + 0.5) * n) / takeCloud)))
  if (cloudPos.size !== takeCloud) return rows
  const bodyCloud = cloud.slice(0, takeCloud)
  const bodyMain = main.slice(0, takeMain)
  const body = []
  let ci = 0, mi = 0
  for (let pos = 0; pos < n; pos += 1) body.push(cloudPos.has(pos) ? bodyCloud[ci++] : bodyMain[mi++])
  return headRows.concat(body, main.slice(takeMain), cloud.slice(takeCloud))
}

/**
 * Вставить квоту «новых» артистов в уже перемешанную онлайн-очередь:
 * первые `head` слотов остаются за знакомыми, дальше discovery равномерно
 * распределяются в пределах первых `target` слотов. Лишние знакомые и новые
 * уходят в хвост.
 */
export function mergeDiscoveryIntoOnline(knownMixed, discovery, { head = 3, target = null } = {}) {
  const list = Array.isArray(knownMixed) ? knownMixed.slice() : []
  const disc = (Array.isArray(discovery) ? discovery : []).filter(Boolean)
  if (!disc.length) return list
  if (!list.length) return disc.slice()
  const total = list.length + disc.length
  const tgt = Math.max(1, Math.min(total, Math.floor(Number(target) || total)))
  const h = Math.max(0, Math.min(tgt, list.length, Math.floor(Number(head) || 0)))
  const slots = tgt - h
  if (slots < 2) return list.concat(disc)
  const dCount = Math.min(disc.length, Math.floor(slots / 2))
  if (dCount < 1) return list.concat(disc)
  const needKnown = slots - dCount
  const bodyKnown = list.slice(h, h + needKnown)
  // Знакомых не хватило на тело очереди — просто добавляем новых в конец.
  if (bodyKnown.length < needKnown) return list.concat(disc)
  const pos = new Set()
  for (let i = 0; i < dCount; i += 1) {
    let p = Math.min(slots - 1, Math.floor(((i + 1) * slots) / (dCount + 1)))
    while (pos.has(p)) p += 1
    pos.add(p)
  }
  if (pos.size !== dCount) return list.concat(disc)
  const bodyDisc = disc.slice(0, dCount)
  const body = []
  let di = 0, ki = 0
  for (let i = 0; i < slots; i += 1) body.push(pos.has(i) ? bodyDisc[di++] : bodyKnown[ki++])
  return list.slice(0, h).concat(body, list.slice(h + needKnown), disc.slice(dCount))
}

/**
 * Cooldown артиста — мягкое правило «отдохнуть», а не запрет: после
 * активного вечера под него попадают почти все любимые артисты, и онлайн-
 * радио оставалось без единой песни. Если свежих кандидатов меньше minFresh,
 * добиваем пул охлаждёнными (незнакомые треки тех же артистов — всё ещё новое;
 * прослушанное за 14 дней отсеивает selectOnline).
 */
export function relaxCooledOnline(list, isCooled, { minFresh = 16 } = {}) {
  const rows = Array.isArray(list) ? list : []
  if (typeof isCooled !== 'function') return rows.slice()
  const fresh = []
  const cooled = []
  for (const item of rows) (isCooled(item) ? cooled : fresh).push(item)
  if (fresh.length >= minFresh) return fresh
  return fresh.concat(cooled)
}

/**
 * Каталожные треки — по готовности: уже закэшированные (0) впереди,
 * непроверенные (1) следом, треки с провалившимся прогревом (2) в конце.
 * Онлайн и локальные слоты остаются на местах; порядок внутри групп
 * сохраняется (стабильная сортировка).
 */
export function orderCatalogByReadiness(list, levelOf) {
  const rows = Array.isArray(list) ? list.slice() : []
  if (typeof levelOf !== 'function') return rows
  const positions = []
  const cats = []
  rows.forEach((it, i) => {
    if (!it || it.songId) return
    const isCat = it.source === 'catalog' || /^cat:\d+$/.test(String(it.id || ''))
    if (!isCat) return
    positions.push(i)
    cats.push({ it, i, lvl: Number(levelOf(it)) || 0 })
  })
  if (cats.length < 2) return rows
  cats.sort((a, b) => a.lvl - b.lvl || a.i - b.i)
  positions.forEach((pos, i) => { rows[pos] = cats[i].it })
  return rows
}

/** Каталожный ли это слот (не локальный файл и не онлайн). */
export function isCatalogWaveRow(it) {
  return Boolean(it && !it.personal && !it.songId && (it.source === 'catalog' || /^cat:\d+$/.test(String(it.id || ''))))
}

/**
 * Развести каталожные треки по очереди, чтобы они не шли сплошным блоком.
 *
 * 2.3.18 ставила онлайн в начало, а каталог оставался хвостом: при доле 0.75
 * после последнего онлайн-трека шли 6–7 каталожных подряд. Теперь порядок
 * не-каталожных строк сохраняется, а каталожные расставляются равномерно
 * (первая позиция — не раньше `start`, соседние каталожные не слипаются,
 * пока это возможно). Порядок самих каталожных строк (по готовности)
 * сохраняется: закэшированные окажутся раньше «тяжёлых».
 */
export function spreadCatalogInWave(list, { start = 2 } = {}) {
  const rows = Array.isArray(list) ? list : []
  const n = rows.length
  if (n < 3) return rows.slice()
  const cats = rows.filter(isCatalogWaveRow)
  const others = rows.filter((it) => !isCatalogWaveRow(it))
  const c = cats.length
  if (!c || c === n) return rows.slice()
  const st = Math.max(0, Math.min(Math.floor(Number(start) || 0), n))
  const from = n - st >= c && n > 6 ? st : 0
  const span = n - from
  const slots = new Set()
  for (let i = 0; i < c; i += 1) slots.add(Math.min(n - 1, from + Math.floor(((i + 0.5) * span) / c)))
  if (slots.size !== c) return rows.slice()
  const out = []
  let ci = 0
  let oi = 0
  for (let pos = 0; pos < n; pos += 1) {
    if (slots.has(pos)) out.push(cats[ci++])
    else out.push(others[oi++])
  }
  return out
}

/**
 * Встроить онлайн-треки в уже собранную волну.
 *
 * Первые три места не трогаем (это точные попадания каталога/открывашки),
 * дальше равномерно по хвосту. Если каталога на волну не хватает — онлайн
 * добивает очередь до limit.
 * `protect` — индексы или предикат (item, index) для слотов, которые онлайн
 * не имеет права заменять. Волна 2.0 защищает так сессию и exploration:
 * раньше онлайн-слоты с той же равномерной сеткой (3, 7, 11, …) вытесняли
 * именно их, и на живом профиле от политики оставалось 0 таких слотов.
 * @returns {{results: object[], added: number}}
 */
export function blendOnlineIntoWave(list, online, { limit = 20, share = 0.4, from = 3, protect = null } = {}) {
  const head = Array.isArray(list) ? list.slice() : []
  const lim = Math.max(1, Math.floor(Number(limit) || head.length || 1))
  const start = Math.max(0, Math.min(lim, Math.floor(Number(from) || 0)))
  const usedKeys = new Set(head.map((r) => trackKey(r.artist, r.title)))
  const pool = []
  for (const item of online || []) {
    const key = trackKey(item.artist, item.title)
    if (usedKeys.has(key)) continue
    usedKeys.add(key)
    pool.push(item)
  }
  if (!pool.length) return { results: head, added: 0 }
  if (!head.length) {
    const results = pool.slice(0, lim)
    return { results, added: results.length }
  }
  const shareCount = Math.max(1, Math.ceil(lim * share))
  const take = Math.min(pool.length, Math.max(shareCount, lim - head.length), lim)
  if (take <= 0) return { results: head, added: 0 }
  const items = pool.slice(0, take)
  const finalLen = Math.min(lim, head.length + items.length)
  const result = head.slice(0, finalLen)
  // Сколько слотов надо заменить внутри существующей очереди, а сколько
  // помещается в её конец (когда каталога не хватает до limit).
  const growth = Math.max(0, finalLen - result.length)
  const replaceCount = Math.max(0, items.length - growth)
  const keep = protectedIndexSet(protect, result)
  // Когда онлайн должен занять всю волну (share >= 1), но пул короче limit
  // (первый прогон после старта, пока iTunes/Яндекс отдают мало), ставим
  // онлайн в самые первые слоты, а каталог оставляем в хвосте: равномерная
  // сетка иначе ставила каталожные (возможно, неиграющие) треки уже на 3-е
  // место. Для доли < 1 поведение прежнее — равномерное перемешивание.
  const frontLoad = start === 0
  let positions
  if (!keep.size) {
    positions = frontLoad
      ? Array.from({ length: Math.min(replaceCount, Math.max(0, result.length - start)) }, (_, i) => start + i)
      : onlineSlotPositions(result.length, replaceCount, start)
  } else {
    const allowed = []
    for (let i = start; i < result.length; i += 1) if (!keep.has(i)) allowed.push(i)
    positions = frontLoad ? allowed.slice(0, replaceCount) : spreadAllowedPositions(allowed, replaceCount)
  }
  let used = 0
  for (const pos of positions) {
    if (used >= items.length) break
    result[pos] = items[used]
    used += 1
  }
  // Остаток — в конец, пока не набрали limit (или не кончились кандидаты).
  while (used < items.length && result.length < lim) {
    result.push(items[used])
    used += 1
  }
  return { results: result, added: used }
}

/** Индексы защищённых слотов из Set/массива или предиката (item, index). */
export function protectedIndexSet(protect, list) {
  const out = new Set()
  if (!protect) return out
  if (typeof protect === 'function') {
    for (let i = 0; i < list.length; i += 1) if (protect(list[i], i)) out.add(i)
    return out
  }
  for (const p of protect) {
    const n = Number(p)
    if (Number.isInteger(n) && n >= 0) out.add(n)
  }
  return out
}

/** Равномерно раздать count слотов по разрешённым позициям (первая — allowed[0]). */
export function spreadAllowedPositions(allowed, count) {
  const n = Math.min(Math.max(0, Math.floor(Number(count) || 0)), allowed.length)
  if (!n) return []
  const out = []
  const seen = new Set()
  for (let i = 0; i < n; i += 1) {
    let idx = Math.floor((i * allowed.length) / n)
    idx = Math.min(allowed.length - 1, Math.max(0, idx))
    while (seen.has(idx) && idx < allowed.length - 1) idx += 1
    while (seen.has(idx) && idx > 0) idx -= 1
    if (seen.has(idx)) continue
    seen.add(idx)
    out.push(allowed[idx])
  }
  return out.sort((a, b) => a - b)
}

/** Позиции для онлайн-треков: с индекса from и равномерно до конца очереди. */
export function onlineSlotPositions(length, count, from = 3) {
  const len = Math.max(0, Math.floor(Number(length) || 0))
  const n = Math.max(0, Math.floor(Number(count) || 0))
  const start = Math.max(0, Math.min(len, Math.floor(Number(from) || 0)))
  if (!n || len <= start) return []
  const take = Math.min(n, len - start)
  const span = len - start
  const out = []
  const seen = new Set()
  for (let i = 0; i < take; i += 1) {
    // Первый слот — ровно `start`: для слабого вкуса (start=0) волну
    // открывает онлайн-трек, а не случайный сосед из бедного жанра.
    let pos = start + Math.floor((i * span) / take)
    pos = Math.min(len - 1, Math.max(start, pos))
    while (seen.has(pos) && pos < len - 1) pos += 1
    while (seen.has(pos) && pos > start) pos -= 1
    if (seen.has(pos)) continue
    seen.add(pos)
    out.push(pos)
  }
  return out.sort((a, b) => a - b)
}

/** Сколько онлайн-слотов закладывать в волну. */
export function onlineShare(onboarding = false) {
  return onboarding ? 0.45 : 0.4
}
