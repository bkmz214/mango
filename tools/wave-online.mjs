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

import { trackKey, eventWeight } from './rank.mjs'
import { pickItunesTracks, normArtist } from './grow-sources.mjs'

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
export function buildTasteSeeds({ choice, events = [], downloads = [], now = Date.now(), limit = 12 } = {}) {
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
  for (const e of events || []) {
    if (!e || !e.artist || e.preview || e.technical) continue
    const age = Math.max(0, now - (Number(e.ts) || now))
    if (age > 90 * DAY) continue
    const type = String(e.type || '')
    if (type !== 'finish' && type !== 'like' && type !== 'skip' && type !== 'dislike') continue
    const key = normArtist(e.artist)
    if (!key) continue
    const w = eventWeight(e) / (1 + age / (30 * DAY))
    if (!w) continue
    names.set(key, canonicalArtist(e.artist))
    if (w > 0) pos.set(key, (pos.get(key) || 0) + w)
    else neg.set(key, (neg.get(key) || 0) + Math.abs(w))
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
    const key = normArtist(d.artist)
    if (!key) continue
    names.set(key, canonicalArtist(d.artist))
    pos.set(key, (pos.get(key) || 0) + 2 / (1 + age / (30 * DAY)))
  }
  const top = [...pos.keys()]
    .map((key) => ({ key, net: (pos.get(key) || 0) - (neg.get(key) || 0) }))
    .filter((x) => x.net > 0)
    .sort((a, b) => b.net - a.net)
    .slice(0, 12)
  for (const { key } of top) {
    // Составной кредит вроде «Cypariss, Scythermane & Lurk» iTunes целиком не
    // находит — ведём в онлайн основного (первого) артиста.
    const full = names.get(key) || key
    const parts = splitArtistName(full)
    add(history, { kind: 'artist', value: parts.length > 1 ? parts[1] : parts[0], weight: 3, source: 'history' })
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
  const out = [...history.slice(0, 12), ...artists.slice(0, 8), ...styles.slice(0, 5), ...history.slice(12)]
  return out.slice(0, Math.max(1, limit))
}

export function onlineSignature(seeds) {
  return (seeds || []).map((s) => s.kind + ':' + normArtist(s.value)).join('|')
}

/**
 * Радио от одного артиста: его треки + треки похожих артистов.
 * deps.itunesSearch(name, limit) -> элементы вида { id, artist, title, preview, duration, ... }
 * deps.relatedArtists(name) -> имена похожих артистов
 */
export async function fetchArtistRadio(name, deps, { ownLimit = 5, relatedArtists = 3, relatedPer = 3 } = {}) {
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
  try {
    const list = await deps.itunesSearch(name, 25)
    own = pickItunesTracks(list, name, ownLimit)
  } catch { /* iTunes не ответил — пробуем похожих */ }
  own.forEach((t, i) => push(t, { via: 'artist', position: i, seedArtist: name }))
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
      return pickItunesTracks(list, rn, relatedPer).map((t, i) => ({ track: t, via: 'related', relatedTo: name, relatedRank: ri, position: i }))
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
  }
  return item
}

/** Кандидат из Яндекса: полный трек по ymId, без iTunes-превью. */
export function yandexOnlineWaveItem(track, seed, score) {
  const id = String(track && track.id || '')
  if (!/^ym:\d+:\d*$/.test(id) || !track.title || !track.artist) return null
  return {
    id,
    title: track.title,
    artist: track.artist,
    album: track.album || '',
    cover: track.cover || '',
    duration: Number(track.duration) || 0,
    source: 'yandex',
    online: true,
    via: seed.style ? 'style' : 'artist',
    reason: seed.style ? 'стиль: ' + (seed.label || seed.value) : 'твой артист',
    onlineScore: Math.round(score * 1000) / 1000,
  }
}

/**
 * Отобрать онлайн-кандидатов из пула: без недавно слышанного, без повторов
 * артиста, по убыванию оценки.
 */
export function selectOnline(pool, { limit = 8, events = [], now = Date.now(), heardDays = 14, skipKeys = new Set(), salt = 0 } = {}) {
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
  const sorted = [...pool].sort((a, b) => rank(b) - rank(a) || String(a.id).localeCompare(String(b.id)))
  const out = []
  const artists = new Set()
  const leads = new Map()
  const keys = new Set(skipKeys || [])
  for (const item of sorted) {
    if (out.length >= limit) break
    if (isHolidayTitle(item.title)) continue
    const key = trackKey(item.artist, item.title)
    if (heard.has(key) || keys.has(key)) continue
    const a = normArtist(item.artist)
    if (artists.has(a)) continue
    // Финальный capArtists режет по ведущему артисту (первому в кредите).
    // Не набираем больше двух треков одной группы: иначе они вылетят из
    // готовой волны, и она станет короче limit.
    const parts = splitArtistName(String(item.artist || ''))
    const leadKey = normArtist(parts.length > 1 ? parts[1] : parts[0] || item.artist)
    if (leadKey && (leads.get(leadKey) || 0) >= 2) continue
    artists.add(a)
    if (leadKey) leads.set(leadKey, (leads.get(leadKey) || 0) + 1)
    keys.add(key)
    out.push(item)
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
  const frontLoad = Number(share) >= 1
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
