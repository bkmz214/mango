/**
 * Автоматические ограничители вкуса для волны:
 *
 *  - регион/язык/жанр: если в истории, онбординге и плейлистах человека
 *    есть явный положительный сигнал, чужие для него регионы опускаются, а не
 *    запрещаются навсегда; при пустом профиле правил нет;
 *  - жанр: если один жанр человек стабильно пропускает, он получает мягкий
 *    штраф (это работает и там, где язык/регион не определить);
 *  - cooldown артиста: после 2 прослушиваний за сутки или 3 за неделю артист
 *    на время уходит из рекомендаций, но не из плейлистов и библиотеки.
 *
 * Модуль чистый: файлы и сеть приходят вызывающим кодом.
 */

import { eventWeight, trackKey, normStr, playedRatio } from './rank.mjs'
import { artistGroupKey } from './artist-affinity.mjs'
import { normalizeKey } from './catalog.mjs'
import { trackLang } from './lang.mjs'

const DAY = 86400000
const HOUR = 3600000

// Русский и западный (латиница) — база приложения: их не режем, пока человек
// сам не нажал «реже» в настройках. Остальные регионы допустимы только тогда,
// когда они реально есть в его позитивном профиле.
export const DEFAULT_REGIONS = new Set(['ru', 'west'])
export const REGION_PENALTY = 0.12
export const GENRE_PENALTY_MAX = 0.1
export const TASTE_FILTER_MIN_EVIDENCE = 1.5
export const REGION_MIN_SHARE = 0.05
export const REGION_MIN_WEIGHT = 1.5

export const ARTIST_COOLDOWN_PENALTY = 0.28
export const ARTIST_COOLDOWN = {
  shortPlays: 2,
  shortWindowHours: 24,
  shortCooldownHours: 24,
  longPlays: 3,
  longWindowDays: 7,
  longCooldownDays: 3,
}
// Скипы тоже утомляют артиста: 2 разных рано брошенных трека за 6 часов —
// пауза 12 часов. Скип после лайка/дослушивания или после заметного
// прослушивания (>= 25% или >= 20 с) сюда не идёт: это не отказ от артиста.
export const ARTIST_SKIP_COOLDOWN = {
  minSkips: 2,
  windowHours: 6,
  cooldownHours: 12,
}

/**
 * Ключи всех участников кредита: для «A, B & C» — и A, и B, и C.
 * Скип коллаборации — сигнал про каждого соавтора, а не только про первого:
 * «tontrader, Maskid» иначе охлаждал только tontrader, а Maskid продолжал
 * приходить в волну из своих онбординг-затравок.
 */
export function artistCreditKeys(name) {
  const raw = String(name || '').trim()
  if (!raw) return []
  const out = new Set()
  const keysOf = (s) => { const k = artistGroupKey(s); if (k) out.add(k) }
  keysOf(raw)
  const parts = raw.split(/\s*(?:,|&|\bfeat\.?|\bft\.?|\bvs\.?\b|\bx\b|\bwith\b)\s*/i)
    .map((s) => s.trim()).filter((s) => s.length >= 2)
  if (parts.length > 1) for (const p of parts) keysOf(p)
  return [...out]
}

/** Охлаждён ли артист (или любой из соавторов трека) по карте cooldown'ов. */
export function isCooledArtistName(cooldowns, artist) {
  if (!cooldowns || !cooldowns.size) return false
  for (const key of artistCreditKeys(artist)) if (cooldowns.has(key)) return true
  return false
}

// Язык -> регион. Это не про национальность человека, а про музыкальный
// рынок/язык: волна не должна уводить в чужой регион, которого нет в профиле.
const LANG_REGION = {
  ru: 'ru', uk: 'ru', be: 'ru', kk: 'ru',
  hi: 'south_asia', bn: 'south_asia', pa: 'south_asia', gu: 'south_asia',
  or: 'south_asia', ta: 'south_asia', te: 'south_asia', kn: 'south_asia',
  ml: 'south_asia', si: 'south_asia',
  zh: 'east_asia', ja: 'east_asia', ko: 'east_asia',
  ar: 'mena', he: 'mena', fa: 'mena', tr: 'tr',
  es: 'latam', pt: 'latam',
  th: 'sea', vi: 'sea', id: 'sea', ms: 'sea', tl: 'sea',
  en: 'west', de: 'west', fr: 'west', pl: 'west', el: 'west',
}

// Жанровые подсказки iTunes/Deezer: латинские названия индийских треков
// скриптом не отличить от английских, зато genre/tag обычно говорят правду.
const GENRE_REGION_RULES = [
  { region: 'south_asia', re: /\b(bollywood|indian|hindi|desi|punjabi|filmi|tamil|telugu|bhangra|ghazal|qawwali|garba|bhajan|kirtan|gurbani|south asian|indian classical|indian pop)\b/i },
  { region: 'east_asia', re: /\b(k-pop|j-pop|c-pop|mandopop|cantopop|japanese|korean|chinese|city pop|anime)\b/i },
  { region: 'mena', re: /\b(arabic|khaleeji|persian|turkish|levant|maghreb|middle east)\b/i },
  { region: 'latam', re: /\b(latin|reggaeton|salsa|bachata|cumbia|corrido|bossa|samba|merengue|regional mexicano)\b/i },
  { region: 'africa', re: /\b(afrobeat|afrobeats|amapiano|highlife|afro-pop|south african|nigerian)\b/i },
  { region: 'sea', re: /\b(thai|vietnamese|indonesian|malay|filipino|pinoy)\b/i },
]

export function genreRegion(genre, tag) {
  const text = [genre, tag].filter(Boolean).join(' ').trim()
  if (!text) return ''
  for (const rule of GENRE_REGION_RULES) if (rule.re.test(text)) return rule.region
  return ''
}

export function langRegion(lang) {
  return LANG_REGION[String(lang || '').trim().toLowerCase()] || ''
}

/** Регион трека: явный жанр важнее алфавита (Bollywood с латинским названием). */
export function trackRegion(track = {}) {
  const fromGenre = genreRegion(track.genre, track.tag)
  if (fromGenre) return fromGenre
  return langRegion(trackLang(track.artist, track.title))
}

function catalogIndex(catalogRows) {
  const byId = new Map()
  const byKey = new Map()
  const byArtist = new Map()
  for (const row of Array.isArray(catalogRows) ? catalogRows : []) {
    if (!row || !row.artist || !row.title) continue
    if (row.id != null) byId.set(String(row.id), row)
    byKey.set(normalizeKey(row.artist, row.title), row)
    const key = String(row.artist).trim().toLowerCase()
    if (key) {
      let map = byArtist.get(key)
      if (!map) { map = new Map(); byArtist.set(key, map) }
      const region = trackRegion(row)
      if (region) map.set(region, (map.get(region) || 0) + 1)
    }
  }
  return { byId, byKey, byArtist }
}

function rowFor(index, artist, title, catalogId = null) {
  if (catalogId != null) {
    const hit = index.byId.get(String(catalogId))
    if (hit) return hit
  }
  if (!artist || !title) return null
  return index.byKey.get(normalizeKey(artist, title)) || null
}

const genreKey = (g) => String(g || '').trim().toLowerCase()

/**
 * Стили/жанры, которые человек стабильно пропускает: 2+ негативных события
 * за последние 30 дней и перевес над позитивом, иначе случайный скип
 * превращал бы стиль в запрет; старые скипы не копятся вечно. Ключ — тег
 * (hardstyle/phonk), а не широкий genre (Electronic).
 */
export function learnedGenrePenalties(events = [], catalogRows = [], { minNeg = 2, minShare = 0.6, max = GENRE_PENALTY_MAX, now = Date.now(), windowDays = 30 } = {}) {
  const index = catalogIndex(catalogRows)
  const stats = new Map()
  const cutoff = windowDays > 0 ? now - windowDays * 86400000 : -Infinity
  for (const ev of Array.isArray(events) ? events : []) {
    if (!ev || ev.preview || ev.technical) continue
    const ts = Number(ev.ts)
    if (Number.isFinite(ts) && ts < cutoff) continue
    const w = eventWeight(ev)
    if (!w) continue
    if (w < 0 && ev.type !== 'skip' && !(ev.type === 'dislike' && ev.title)) continue
    const row = rowFor(index, ev.artist, ev.title, ev.catalogId || (String(ev.key || '').startsWith('cat:') ? String(ev.key).slice(4) : null))
    if (!row) continue
    // Стилевой тег важнее широкого жанра: у hardstyle/phonk/hardtekk тег
    // «hardstyle», а genre — общий Electronic/Dance. Раньше скипы хардстайла
    // штрафовали весь Electronic, а конкретный стиль не выучивался вовсе.
    const key = genreKey(row.tag || row.genre)
    if (!key || key === 'unknown' || key === 'other' || key === 'music') continue
    let s = stats.get(key)
    if (!s) { s = { pos: 0, neg: 0, negCount: 0 }; stats.set(key, s) }
    if (w > 0) s.pos += w
    else { s.neg += Math.abs(w); s.negCount += 1 }
  }
  const out = new Map()
  for (const [genre, s] of stats) {
    if (s.negCount < minNeg) continue
    if (s.neg / Math.max(1e-9, s.neg + s.pos) < minShare) continue
    out.set(genre, Math.min(max, 0.02 * s.negCount))
  }
  return out
}

/**
 * Построить правило по позитивному профилю: история + онбординг (жанры,
 * артисты, выбранные треки) + плейлисты + явные extraTracks (сид/плейлист).
 * Если данных мало, confident=false — волна работает как раньше.
 */
export function buildTasteFilter({ events = [], choice = null, playlists = [], catalogRows = [], extraTracks = [], weightFn = eventWeight, now = Date.now() } = {}) {
  const index = catalogIndex(catalogRows)
  const weights = new Map()
  const add = (region, w) => {
    if (!region || !(w > 0)) return
    weights.set(region, (weights.get(region) || 0) + w)
  }
  const seenTracks = new Set()

  for (const ev of Array.isArray(events) ? events : []) {
    if (!ev || ev.preview || ev.technical) continue
    const w = Number(weightFn(ev)) || 0
    if (w <= 0) continue
    const row = rowFor(index, ev.artist, ev.title, ev.catalogId || (String(ev.key || '').startsWith('cat:') ? String(ev.key).slice(4) : null))
    add(trackRegion({ artist: ev.artist, title: ev.title, genre: row?.genre, tag: row?.tag }), w)
  }

  const tags = Array.isArray(choice?.tags) ? choice.tags : []
  for (const tag of tags) add(genreRegion(tag), 2)

  const addCatalogId = (id, weight) => {
    const row = index.byId.get(String(id))
    if (!row) return
    add(trackRegion(row), weight)
  }
  for (const id of choice?.trackIds || []) addCatalogId(id, 1.5)
  for (const id of choice?.likedIds || []) addCatalogId(id, 1.5)

  for (const raw of choice?.artists || []) {
    const name = String(raw || '').trim()
    if (!name) continue
    const fromCatalog = index.byArtist.get(name.toLowerCase())
    if (fromCatalog && fromCatalog.size) {
      const count = [...fromCatalog.values()].reduce((a, n) => a + n, 0) || 1
      for (const [region, n] of fromCatalog) add(region, 1.5 * n / count)
    } else {
      add(trackRegion({ artist: name, title: '' }), 1.5)
    }
  }

  const addPlaylist = (pl, weight) => {
    for (const t of pl?.tracks || []) {
      const artist = String(t?.artist || '').trim()
      const title = String(t?.title || '').trim()
      if (!artist || !title) continue
      const key = trackKey(artist, title)
      if (seenTracks.has(key)) continue
      seenTracks.add(key)
      const row = rowFor(index, artist, title)
      add(trackRegion({ artist, title, genre: row?.genre, tag: row?.tag }), weight)
    }
  }
  const playlistIds = new Set((choice?.playlistIds || []).map(String))
  for (const pl of Array.isArray(playlists) ? playlists : []) {
    const weight = playlistIds.has(String(pl?.id)) ? 1.25 : 1
    addPlaylist(pl, weight)
  }

  let extraSeen = 0
  for (const t of Array.isArray(extraTracks) ? extraTracks : []) {
    const artist = String(t?.artist || '').trim()
    const title = String(t?.title || '').trim()
    if (!artist || !title) continue
    const row = rowFor(index, artist, title)
    add(trackRegion({ artist, title, genre: row?.genre || t.genre, tag: row?.tag || t.tag }), 2)
    if (++extraSeen >= 40) break
  }

  const total = [...weights.values()].reduce((a, w) => a + w, 0)
  const confident = total >= TASTE_FILTER_MIN_EVIDENCE
  const allowed = new Set(DEFAULT_REGIONS)
  if (confident) {
    for (const [region, w] of weights) {
      if (w >= REGION_MIN_WEIGHT || w / total >= REGION_MIN_SHARE) allowed.add(region)
    }
  }
  return {
    confident,
    allowed,
    weights,
    total,
    penalty: REGION_PENALTY,
    genrePenalties: learnedGenrePenalties(events, catalogRows, { now }),
  }
}

/**
 * Стили и артисты, которые человек реально дослушивает/лайкает, но на другом
 * языке. Нужно, чтобы авто-язык не отрезал любимый хардстайл у того, кто в
 * основном слушает русское: доминирующий язык ведёт волну, а позитивные
 * исключения остаются доступны.
 */
export function positiveOtherTaste(events = [], catalogRows = [], dominant = '', { weightFn = eventWeight, now = Date.now(), windowDays = 90 } = {}) {
  const index = catalogIndex(catalogRows)
  const tags = new Set()
  const artists = new Set()
  const want = String(dominant || '').toLowerCase()
  if (!want) return { tags, artists }
  const cutoff = now - windowDays * 86400000
  for (const ev of Array.isArray(events) ? events : []) {
    if (!ev || ev.preview || ev.technical) continue
    const ts = Number(ev.ts)
    if (Number.isFinite(ts) && ts < cutoff) continue
    const w = Number(weightFn(ev)) || 0
    if (!(w > 0)) continue
    const lang = trackLang(ev.artist, ev.title)
    if (!lang || lang === want) continue
    const row = rowFor(index, ev.artist, ev.title, ev.catalogId || (String(ev.key || '').startsWith('cat:') ? String(ev.key).slice(4) : null))
    const tag = genreKey((row && (row.tag || row.genre)) || '')
    if (tag) tags.add(tag)
    const ag = artistGroupKey(ev.artist)
    if (ag) artists.add(ag)
  }
  return { tags, artists }
}

/** Штраф к оценке каталожного трека (0 — не трогать). */
export function tasteFilterPenalty(filter, track = {}) {
  if (!filter) return 0
  let penalty = 0
  // Штрафы учатся по тегу (hardstyle, phonk), а genre у таких треков общий
  // Electronic/Dance. Проверяем оба ключа и складываем, не превышая потолок:
  // иначе скип хардстайла снова бил бы по всему Electronic или не бил вовсе.
  if (filter.genrePenalties?.size) {
    const tag = genreKey(track.tag)
    const genre = genreKey(track.genre)
    let learned = (tag && filter.genrePenalties.get(tag)) || 0
    if (genre && genre !== tag) learned += filter.genrePenalties.get(genre) || 0
    if (learned > 0) penalty += Math.min(GENRE_PENALTY_MAX, learned)
  }
  if (filter.confident) {
    const region = trackRegion(track)
    if (region && !filter.allowed.has(region)) penalty += filter.penalty || REGION_PENALTY
  }
  return penalty
}

/** Онлайн-кандидат чужого региона/нелюбимого жанра не тащим в очередь. */
export function tasteFilterBlocks(filter, track = {}) {
  return tasteFilterPenalty(filter, track) > 0
}

/**
 * Активные cooldown'ы артистов. Положительным считается только реальное
 * прослушивание (finish/like с весом > 0); превью, техсбои и быстрые скипы
 * не считаются. Одно и то же прослушивание (лайк + finish) дедуплицируется.
 */
export function artistCooldowns(events = [], {
  now = Date.now(),
  shortPlays = ARTIST_COOLDOWN.shortPlays,
  shortWindowHours = ARTIST_COOLDOWN.shortWindowHours,
  shortCooldownHours = ARTIST_COOLDOWN.shortCooldownHours,
  longPlays = ARTIST_COOLDOWN.longPlays,
  longWindowDays = ARTIST_COOLDOWN.longWindowDays,
  longCooldownDays = ARTIST_COOLDOWN.longCooldownDays,
} = {}) {
  const plays = new Map()
  for (const ev of Array.isArray(events) ? events : []) {
    if (!ev || ev.preview || ev.technical) continue
    const type = String(ev.type || '')
    if (type !== 'finish' && type !== 'like') continue
    const artist = String(ev.artist || '').trim()
    const title = String(ev.title || '').trim()
    if (!artist || !title) continue
    const ts = Number(ev.ts) || 0
    if (!(ts > 0) || ts > now) continue
    if (eventWeight(ev) <= 0) continue
    const key = artistGroupKey(artist)
    if (!key) continue
    const day = Math.floor(ts / DAY)
    const playKey = key + '|' + normStr(title) + '|' + day
    let byPlay = plays.get(key)
    if (!byPlay) { byPlay = new Map(); plays.set(key, byPlay) }
    // Лайк и finish одного трека в один день — одно прослушивание.
    if (!byPlay.has(playKey) || byPlay.get(playKey) < ts) byPlay.set(playKey, ts)
  }
  const shortMs = Math.max(1, shortWindowHours) * HOUR
  const longMs = Math.max(1, longWindowDays) * DAY
  const out = new Map()
  for (const [key, byPlay] of plays) {
    const times = [...byPlay.values()].sort((a, b) => a - b)
    const last = times[times.length - 1]
    const shortCount = times.filter((ts) => ts >= now - shortMs).length
    const longCount = times.filter((ts) => ts >= now - longMs).length
    let until = 0
    let rule = ''
    if (shortCount >= shortPlays) {
      until = last + shortCooldownHours * HOUR
      rule = 'short'
    }
    if (longCount >= longPlays) {
      const longUntil = last + longCooldownDays * DAY
      if (longUntil > until) { until = longUntil; rule = 'long' }
    }
    if (until > now) out.set(key, { until, rule, plays: longCount, shortPlays: shortCount, last })
  }
  return out
}

/** Готовая карта «ключ артиста -> штраф к оценке волны». */
export function artistCooldownPenalties(events = [], opts = {}) {
  const { penalty = ARTIST_COOLDOWN_PENALTY, ...rest } = opts
  const out = new Map()
  for (const key of artistCooldowns(events, rest).keys()) out.set(key, penalty)
  return out
}

/**
 * Cooldown артиста по скипам: если за окно набралось `minSkips` разных
 * скипнутых треков, артист не рекомендуется `cooldownHours` часов от
 * последнего скипа. Один и тот же трек, скипнутый дважды, считается один раз.
 */
export function skippedArtistCooldowns(events = [], {
  now = Date.now(),
  minSkips = ARTIST_SKIP_COOLDOWN.minSkips,
  windowHours = ARTIST_SKIP_COOLDOWN.windowHours,
  cooldownHours = ARTIST_SKIP_COOLDOWN.cooldownHours,
} = {}) {
  const winMs = Math.max(1, Number(windowHours) || 0) * HOUR
  const likedOrFinished = new Set()
  for (const ev of Array.isArray(events) ? events : []) {
    if (!ev || ev.preview || ev.technical) continue
    const type = String(ev.type || '')
    if (type !== 'like' && type !== 'finish') continue
    const k = trackKey(ev.artist, ev.title)
    if (k !== '|') likedOrFinished.add(k)
  }
  const byArtist = new Map()
  for (const ev of Array.isArray(events) ? events : []) {
    if (!ev || ev.preview || ev.technical) continue
    if (String(ev.type || '') !== 'skip') continue
    const artist = String(ev.artist || '').trim()
    const titleKey = normStr(ev.title || '')
    if (!artist || !titleKey) continue
    if (likedOrFinished.has(trackKey(ev.artist, ev.title))) continue
    const ratio = playedRatio(ev)
    const pos = Number(ev.pos)
    if ((ratio != null && ratio >= 0.25) || (Number.isFinite(pos) && pos >= 20)) continue
    const ts = Number(ev.ts) || 0
    if (!(ts > 0) || ts > now) continue
    for (const key of artistCreditKeys(artist)) {
      let byTrack = byArtist.get(key)
      if (!byTrack) { byTrack = new Map(); byArtist.set(key, byTrack) }
      const prev = byTrack.get(titleKey)
      if (prev == null || ts > prev) byTrack.set(titleKey, ts)
    }
  }
  const out = new Map()
  for (const [key, byTrack] of byArtist) {
    const recent = [...byTrack.values()].filter((ts) => ts >= now - winMs).sort((a, b) => a - b)
    if (recent.length < Math.max(1, Number(minSkips) || 0)) continue
    const last = recent[recent.length - 1]
    const until = last + Math.max(1, Number(cooldownHours) || 0) * HOUR
    if (until > now) out.set(key, { until, skips: recent.length, rule: 'skips' })
  }
  return out
}
