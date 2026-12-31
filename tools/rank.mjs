// tools/rank.mjs — вкусовой профиль и MMR-ранжирование для микса.
// Только чистые функции: никакого I/O, всё приходит аргументами.
// Подключается в tools/hub-server.mjs (/listen, /taste/profile, /mix).

import { artistGroupKey } from './artist-affinity.mjs'

export const LISTEN_TYPES = new Set(['start', 'finish', 'skip', 'like', 'dislike'])

// --- скип: «не сегодня», а не «фу» -----------------------------------------
// Одиночный скип почти не трогает вкус: человек мог быть не в настроении, а
// через месяц полюбить трек. Настоящий минус включается только на повторах:
// третий скип одного и того же трека — это уже решение, а не случайность.
//
// Почему это не косметика. На живой истории владельца 62 скипа против 17
// лайков/дослушиваний. При старом весе -0.5 (до -0.7 за ранний скип) центроид
// разворачивался ОТ вкуса: лайкнутые треки падали на 4856-е место из 4896,
// топ-10 волны терял когерентность (cos 0.135 вместо 0.871) и выдавал
// рождественские гимны слушателю хардстайла.
export const SKIP_SOFT = -0.05
// Вес по номеру скипа одного трека: 1-й, 2-й, 3-й и дальше.
export const SKIP_STEPS = [-0.05, -0.2, -0.6]
// Потолок негатива за трек: даже десятый скип не весит как дизлайк (-2).
export const SKIP_FU = -0.8
// Окно, в котором скипы считаются повторными. Позже — это уже новое знакомство.
export const SKIP_WINDOW_DAYS = 45
// Столько скипов разных треков артиста — и его треки сдвигаются на шаг вниз.
export const ARTIST_SKIP_ESCALATE = 4
// Трек, брошенный раньше этого, не считается услышанным.
//
// На живой истории владельца 44 из 62 скипов — раньше 2 секунд: он листал волну
// кнопкой «дальше», а не слушал. Само событие скипа при этом остаётся мягким
// минусом (SKIP_SOFT) — это осознанное решение, «не сегодня». Но start за такой
// трек весит +0.15 и перекрывает минус: выходило +0.10 за трек, которого человек
// не слышал, то есть профиль учился любить то, что пролистали.
// PLOS ONE 2020: 25% треков бросают в первые 5 секунд — это не суждение о треке.
export const SKIP_IGNORE_SEC = 5

// веса событий
export const WEIGHTS = { finish: 1, like: 2, start: 0.15, skip: SKIP_SOFT, dislike: -2 }
// затухание по времени: exp(-ageDays / TAU_DAYS)
export const TAU_DAYS = 21

/**
 * Ключ локальной даты YYYY-MM-DD. Для суточных вещей (сдвиг микса) нужен местный
 * пояс, а не UTC: в UTC+4 toISOString() отдавал вчерашнюю дату до 4 утра,
 * и микс менялся не в полночь, а когда просыпался UTC.
 */
export function localDateKey(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now)
  if (!Number.isFinite(d.getTime())) return ''
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return y + '-' + m + '-' + day
}
// порог «вкус готов»
// Порог готовности вкуса в единицах взвешенного evidence (см. weightedEvidence).
// Один на весь проект: раньше rank.mjs считал сырые события с порогом 5,
// а wave-catalog.mjs — взвешенную сумму с порогом 3, и «готово» означало разное.
export const READY_EVIDENCE = 3
// что считаем «слушал недавно» (не предлагаем)
export const RECENT_DAYS = 14
// MMR: lambda похожести, (1-lambda) — разнообразие
export const MMR_LAMBDA = 0.72
// не больше N треков одного исполнителя
export const MAX_PER_ARTIST = 2

// Дизлайк по треку: артист получает штраф, но не бан. Бан — только когда
// дизлайкнули столько его треков, что дело явно в артисте.
export const ARTIST_DISLIKE_PENALTY = 0.6
export const ARTIST_DISLIKE_BAN = 3
// skip засчитывается только до 30 с
export const SKIP_POS_SEC = 30
// порог cos для «похоже на твой вкус».
// Калибровка по этой библиотеке в центрированном 512-мерном пространстве
// (каталог 4705, профиль из 84 событий): медиана cos кандидата к профилю 0.026,
// максимум по всему каталогу 0.594. Старое 0.96 было снято с 28-мерного
// features.json без центрирования (медиана 0.887) и в новом пространстве
// недостижимо — метка «похоже» не выпадала ни разу.
// 0.45 ≈ верхние 5% каталога: это и есть «явно в вкусе».
export const SIMILAR_HI = 0.45

// --- идентификаторы треков (Navidrome songId / Яндекс ymId) ---
// Настоящий Navidrome-ид: 16+ символов base62 (на практике 22).
export const SONG_ID_RE = /^[A-Za-z0-9_-]{16,}$/
// ymId приходит числом или как "150682736:41767526".
export const YM_ID_RE = /^\d{1,20}(?::\d{1,20})?$/

export function normalizeSongId(v) {
  const s = String(v == null ? '' : v).trim()
  return SONG_ID_RE.test(s) ? s : ''
}

export function normalizeYmId(v) {
  const s = String(v == null ? '' : v).trim()
  return YM_ID_RE.test(s) ? s : ''
}

// songs: [{id, artist, title}] из Navidrome -> Map(норм. artist|title => songId)
export function buildSongIdMap(songs = []) {
  const map = new Map()
  for (const s of songs) {
    if (s?.size === 0) continue
    const id = normalizeSongId(s && s.id)
    if (!id) continue
    const k = trackKey(s.artist, s.title)
    if (k === '|') continue
    if (!map.has(k)) map.set(k, { songId: id, cover: (s && s.coverArt) || '' })
  }
  return map
}

// songId из локальной библиотеки приоритетнее значения из истории
export function resolveSongIds(results = [], map) {
  if (!map || !map.size) return results
  return results.map((r) => {
    const v = map.get(trackKey(r.artist, r.title))
    if (!v) return r
    const exactId = normalizeSongId(r.songId)
    if (exactId) {
      return typeof v !== 'string' && v.songId === exactId && !r.cover && v.cover
        ? { ...r, cover: v.cover }
        : r
    }
    if (typeof v === 'string') return { ...r, songId: v }
    const out = { ...r, songId: v.songId || '' }
    if (v.cover) out.cover = v.cover
    return out
  })
}
export const REASON_TASTE = 'похоже на твой вкус'
export const REASON_NEW = 'новое для тебя'
export const REASON_START = 'старт'

const DAY = 86400000
const round3 = (x) => Math.round(x * 1000) / 1000
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x)
const firstArtist = (s) => String(s || '').split(',')[0].trim()

// --- нормализация ---
export function normStr(s) {
  return String(s == null ? '' : s)
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^a-zа-я0-9]+/g, ' ')
    .trim()
}

export function trackKey(artist, title) {
  return normStr(artist) + '|' + normStr(title)
}

// --- вес события ---
/**
 * Доля прослушивания трека: pos/dur, 0..1. null — данных нет.
 * Это отдельный сигнал: «скипнул на 3%» и «скипнул на 90%» — разные события.
 */
export function playedRatio(ev) {
  const r = ev?.ratio == null ? NaN : Number(ev.ratio)
  if (Number.isFinite(r) && r >= 0) return Math.min(1, r)
  const pos = ev?.pos == null ? NaN : Number(ev.pos)
  const dur = Number(ev && ev.dur)
  if (Number.isFinite(pos) && Number.isFinite(dur) && dur > 0) {
    return Math.min(1, Math.max(0, pos / dur))
  }
  return null
}

/**
 * Вес одного скипа: мягкий на первом, жёсткий на повторах.
 *
 * Повторы считает annotateSkips и кладёт в событие (skipRepeat). События без
 * аннотации (старый журнал, тест) считаются первым скипом.
 */
export function skipWeight(ev) {
  const rep = Math.max(1, Number(ev && ev.skipRepeat) || 1)
  // Артиста скипают пачкой — его треки двигаются на шаг вниз даже при первом скипе.
  const artistBump = Number(ev && ev.artistSkips) >= ARTIST_SKIP_ESCALATE ? 1 : 0
  const idx = Math.min(SKIP_STEPS.length - 1, Math.floor(rep) - 1 + artistBump)
  return Math.max(SKIP_FU, SKIP_STEPS[idx])
}

/**
 * Разметка скипов повторами. Идемпотентна: считает заново, а не накапливает.
 *
 * Отдельный проход нужен потому, что вес события не должен зависеть от порядка
 * журнала, а «сколько раз это уже скипали» — зависит. Сортируем только для
 * счёта; порядок на выходе остаётся прежним.
 */
export function annotateSkips(events = [], now = Date.now(), { windowDays = SKIP_WINDOW_DAYS } = {}) {
  const list = Array.isArray(events) ? events : []
  if (!list.length) return list
  const cut = now - Math.max(1, Number(windowDays) || SKIP_WINDOW_DAYS) * DAY
  const order = list.map((_, i) => i).sort((a, b) => (Number(list[a] && list[a].ts) || 0) - (Number(list[b] && list[b].ts) || 0))
  const perTrack = new Map()
  const perArtist = new Map()
  // Последний start по треку: нужен, чтобы обнулить «начал слушать» у трека,
  // который сразу пролистали. Иначе профиль получает +0.15 за неслышанное.
  const lastStart = new Map()
  // Дополнительная пара по key/catalogId: у одного трека соисполнители в журнале
  // пишутся то «A, B», то «A & B» — trackKey при этом разный, старт зависал в +0.15.
  const lastStartId = new Map()
  const idOf = (ev) => {
    const k = String(ev?.key ?? '').trim()
    if (k) return k
    const cid = ev?.catalogId
    return cid != null && cid !== '' ? 'cat:' + cid : ''
  }
  const out = list.slice()
  const forgetStart = (si) => {
    for (const [mk, mi] of lastStart) if (mi === si) lastStart.delete(mk)
    for (const [mk, mi] of lastStartId) if (mi === si) lastStartId.delete(mk)
  }
  for (const i of order) {
    const ev = list[i]
    if (!ev) continue
    const type = String(ev.type || '')
    if (type === 'start') {
      if (ev.preview || ev.technical) continue
      const k = trackKey(ev.artist, ev.title)
      if (k !== '|') lastStart.set(k, i)
      const id = idOf(ev)
      if (id) lastStartId.set(id, i)
      continue
    }
    if (type !== 'skip' && type !== 'finish') continue
    const k = trackKey(ev.artist, ev.title)
    const id = idOf(ev)
    const si = (id ? lastStartId.get(id) : undefined) ?? (k !== '|' ? lastStart.get(k) : undefined)
    if (si != null) {
      out[si] = { ...out[si], resolvedStart: true }
      if (!ev.preview && !ev.technical && type === 'finish' && out[si].selected) out[i] = { ...ev, selected: true }
      forgetStart(si)
    }
    // preview и технический сбой закрывают висящий start выше, но сами не отказ
    // от песни: без минуса, без повторов и без накрутки эскалации артиста.
    if (ev.preview || ev.technical || type === 'finish') continue
    // Сколько реально сыграло до скипа. pos есть всегда у фронта; ratio — у старых
    // журналов и тестов. Нет ни того, ни другого — считаем, что слушали.
    const posSec = Number.isFinite(Number(ev.pos))
      ? Number(ev.pos)
      : (Number.isFinite(Number(ev.ratio)) && Number(ev.dur) > 0 ? Number(ev.ratio) * Number(ev.dur) : null)
    // Скип после половины и так нейтрален (eventWeight = 0) — не пусть он раскачивает
    // общий штраф артиста и повторы трека для следующего настоящего скипа.
    const ratio = playedRatio(ev)
    if ((ratio != null && ratio >= 0.5) || (posSec != null && Number(ev.dur) > 0 && posSec >= Number(ev.dur) / 2)) continue
    // Скип старше окна не усиливает свежий: это уже другое знакомство.
    if ((Number(ev.ts) || 0) < cut) continue
    const a = artistGroupKey(ev.artist)
    const rep = (perTrack.get(k) || 0) + 1
    perTrack.set(k, rep)
    const artistSkips = a ? (perArtist.get(a) || 0) + 1 : 0
    if (a) perArtist.set(a, artistSkips)
    const quick = posSec != null && posSec < SKIP_IGNORE_SEC
    out[i] = { ...ev, skipRepeat: rep, artistSkips, ...(quick ? { quickSkip: true } : {}) }
    if (quick && si != null) out[si].quickSkip = true
  }
  return out
}

function eventWeightBase(ev) {
  const type = String((ev && ev.type) || '')
  // Превью — не прослушивание. Трек длится 4 минуты, а превью 30 секунд, поэтому
  // ratio у него 1.0 и finish получал полный вес 1.0: модель считала, что человек
  // дослушал трек целиком, хотя он слышал тридцатисекундный обрывок. Это портило
  // вкус молча — снаружи выглядело как «рекомендации какие-то не те».
  if (ev && ev.preview) return 0
  if (type === 'skip' && ev.boundedSkip != null) return ev.boundedSkip
  // «Начал слушать» за трек, брошенный в первые секунды, — не сигнал вкуса:
  // иначе быстрый перелистыв волны учит профиль любить пролистанное.
  if (ev?.technical || (type === 'start' && (ev.quickSkip || ev.resolvedStart))) return 0
  const w = WEIGHTS[type]
  if (w == null) return 0
  // Выбрали конкретный трек и не пролистнули: слабый бонус, ниже дослушивания.
  if (type === 'start' && ev.selected === true) return w * 1.5
  const ratio = playedRatio(ev)
  if (type === 'skip') {
    // Дослушал больше половины и переключил — это не скип, сигнала нет.
    if (ratio != null) return ratio >= 0.5 ? 0 : skipWeight(ev)
    // Нет ratio/dur — не гадаем по одному pos: старый поздний скип без
    // длительности весил 0, хотя такой же скип с ratio=0.1 весил −0.05.
    return skipWeight(ev)
  }
  if (type === 'finish') {
    if (ratio != null && ratio < .5) return 0
    const strength = ratio == null ? 1 : ratio < .8 ? ratio * .5 : ratio
    return w * strength * (ev.selected ? 1.25 : 1)
  }
  // like/dislike/start — явные действия или короткий сигнал, доля не уточняет.
  return w
}

export function eventWeight(ev) {
  const base = eventWeightBase(ev)
  if (!base) return base
  const scale = ev && ev.weightScale != null && Number.isFinite(Number(ev.weightScale))
    ? Math.max(0, Math.min(1, Number(ev.weightScale)))
    : 1
  return base * scale
}

/**
 * Скип отменяется, если этот же трек позже дослушали или лайкнули.
 *
 * Зачем: человек пропустил трек, потому что был не в настроении, а через неделю
 * вернулся и дослушал целиком. Раньше минус за скип оставался в профиле навсегда
 * и тянул вкус в сторону от трека, который человеку на самом деле нравится.
 * Смотрим только на более позднее событие: скип после дослушивания — это снова
 * «не сейчас», его не отменяем.
 */
export function feedbackEvents(events, now = Date.now(), session = false) {
  // Pair before removing cancelled skips: a later like must not revive a start.
  let paired = cancelSkips(annotateSkips(events, now))
  // Лайк, за которым сразу пришёл skip того же трека, — это не «не понравился»:
  // на живом журнале так закрывались 10 из 10 лайков (7 чистых за 0.6–14 с).
  // Скип после лайка не должен ни штрафовать трек, ни отменять лайк.
  const likedAt = new Map()
  for (const e of paired) {
    if (!e || e.type !== 'like' || e.preview || e.technical) continue
    const k = trackKey(e.artist, e.title)
    const ts = Number(e.ts) || 0
    if (!likedAt.has(k) || ts < likedAt.get(k)) likedAt.set(k, ts)
  }
  if (likedAt.size) {
    paired = paired.filter((e) => !(e && e.type === 'skip' && !e.preview && !e.technical &&
      likedAt.has(trackKey(e.artist, e.title)) && likedAt.get(trackKey(e.artist, e.title)) <= (Number(e.ts) || 0)))
  }
  if (session) return paired
  const valid = paired.filter(e => e && !e.preview && !e.technical && !(e.type === 'skip' && e.quickSkip))
  const rows = annotateSkips(valid, now)
  // Bound the total penalty per recording, retaining the most recent evidence.
  const spent = new Map()
  const cap = -SKIP_STEPS.reduce((s,w) => s + w, 0)
  const skips = rows.map((e,i) => i).filter(i => rows[i].type === 'skip')
  for (const i of skips.sort((a,b) => rows[b].ts - rows[a].ts)) {
    const e = rows[i]
    const k = trackKey(e.artist, e.title)
    const used = spent.get(k) || 0
    const cost = Math.min(cap - used, -eventWeight(e))
    spent.set(k, used + cost)
    if (cost < -eventWeight(e)) rows[i] = { ...e, boundedSkip: -cost }
  }
  return rows
}

/**
 * Прямой штраф очка за непогашенные скипы (в единицах очка кандидата, 0..maxPenalty).
 *
 * Зачем отдельно от вектора профиля: скипы происходят внутри своего жанра, и
 * вычитание вектора почти не сдвигает их ранг (замер 2026-12-25: медиана позитивов
 * 613, медиана скипнутых 656, 24 из 40 повторно скипнутых — выше медианы позитива).
 * Штраф очка сдвигает трек вниз по рейтингу, но не удаляет из каталога: при
 * нехватке кандидатов он остаётся доступен.
 *
 * Погашенные позже дослушиванием/лайком, быстрые (<5 с) и ограниченные общим
 * потолком скипы уже учтены в feedbackEvents — суммируем только остаток с
 * экспоненциальным затуханием. Форма насыщается: одиночный скип мягко сдвигает
 * трек из головы, повторные — надёжно уводят вниз, но не в бесконечность.
 */
export function skipPenalties(events, now = Date.now(), { decayDays = 14, windowDays = 45, maxPenalty = 0.25, gain = 9, minRepeatPenalty = 0.12 } = {}, prepared = null) {
  const mass = new Map()
  const counts = new Map()
  const decay = decayDays * DAY
  const cut = windowDays * DAY
  for (const e of prepared || feedbackEvents(events || [], now, false)) {
    if (!e || e.type !== 'skip') continue
    const ts = Number(e.ts)
    const age = now - (Number.isFinite(ts) ? ts : now)
    if (!(age >= 0) || age > cut) continue
    const w = e.boundedSkip != null ? e.boundedSkip : -eventWeight(e)
    if (!(w > 0)) continue
    const k = trackKey(e.artist, e.title)
    if (k === '|') continue
    mass.set(k, (mass.get(k) || 0) + w * Math.exp(-age / decay))
    counts.set(k, (counts.get(k) || 0) + 1)
  }
  const out = new Map()
  for (const [k, m] of mass) {
    // Два и более непогашенных скипа за полтора месяца — это уже не «не в настроении»:
    // держим минимальный штраф, даже когда скипы слегка состарились.
    const floor = (counts.get(k) || 0) >= 2 ? minRepeatPenalty : 0
    const pen = Math.max(floor, maxPenalty * (1 - Math.exp(-m * gain)))
    if (pen > 0.001) out.set(k, pen)
  }
  return out
}

/**
 * Усталость от артиста: недавно и много слушал — его треки чуть ниже.
 * Максимум 0.15, чтобы разнообразие не перебивало вкус. Считается по
 * группе «A feat. B» и используется скорером мягко, как добавка к оценке.
 */
export function artistFatigue(events = [], now = Date.now(), prepared = null) {
  const last = new Map()
  const plays = new Map()
  const playedTracks = new Map()
  const dayAgo = now - 24 * 60 * 60 * 1000
  for (const ev of prepared || feedbackEvents(events, now, false)) {
    if (!ev || eventWeight(ev) <= 0) continue
    const key = artistGroupKey(ev.artist)
    if (!key) continue
    const ts = Number(ev.ts) || 0
    if (ts > (last.get(key) || 0)) last.set(key, ts)
    if (ev.type !== 'skip' && ts >= dayAgo) {
      // like + finish одного трека — одно прослушивание, а не два.
      const track = trackKey(ev.artist, ev.title)
      let seen = playedTracks.get(key)
      if (!seen) { seen = new Set(); playedTracks.set(key, seen) }
      if (!seen.has(track)) { seen.add(track); plays.set(key, (plays.get(key) || 0) + 1) }
    }
  }
  const out = new Map()
  for (const [key, ts] of last) {
    const hours = Math.max(0, (now - ts) / 3600000)
    const value = Math.min(0.15, 0.10 * Math.exp(-hours / 72) + 0.02 * Math.min(plays.get(key) || 0, 5))
    if (value > 0.002) out.set(key, Math.round(value * 1000) / 1000)
  }
  return out
}

export function cancelSkips(events) {
  const list = events || []
  // Ключ трека -> время последнего полноценного прослушивания.
  const good = new Map()
  for (const ev of list) {
    const type = String((ev && ev.type) || '')
    if (ev?.preview || ev?.technical || (type !== 'finish' && type !== 'like')) continue
    const ratio = playedRatio(ev)
    // «Дослушал» на 20% — это не дослушивание, отменять скип нечем.
    if (type === 'finish' && ratio != null && ratio < 0.5) continue
    const k = trackKey(ev.artist, ev.title)
    if (k === '|') continue
    const ts = Number(ev.ts) || 0
    if (!good.has(k) || good.get(k) < ts) good.set(k, ts)
  }
  if (!good.size) return list
  return list.filter((ev) => {
    if (String((ev && ev.type) || '') !== 'skip') return true
    const k = trackKey(ev.artist, ev.title)
    const ts = good.get(k)
    return !(ts != null && ts > (Number(ev.ts) || 0))
  })
}

/**
 * Evidence — единая мера «сколько у нас сигнала о вкусе».
 * Взвешенная сумма с затуханием, а не сырой счётчик: двадцать «начал слушать»
 * не должны весить столько же, сколько двадцать дослушиваний, а вчерашний
 * лайк — столько же, сколько лайк месяц назад.
 *
 * Считает по всем событиям с ненулевым весом. Вызывающий, который знает,
 * для каких событий есть вектор, должен копить evidence сам (см. buildProfile) —
 * иначе профиль выглядит готовым, хотя векторов нет.
 */
export function weightedEvidence(events = [], now = Date.now()) {
  let sum = 0
  for (const ev of feedbackEvents(events, now)) {
    const w = eventWeight(ev)
    if (!w) continue
    // Знак не важен: дизлайк — тоже знание о вкусе. Со знаковой суммой
    // десять лайков и десять дизлайков давали evidence 0, то есть «данных нет».
    sum += Math.abs(w) * timeDecay(ev.ts, now)
  }
  return sum
}

export function ageDays(ts, now = Date.now()) {
  const t = Number(ts)
  if (!Number.isFinite(t)) return 0
  return Math.max(0, (now - t) / DAY)
}

export function timeDecay(ts, now = Date.now()) {
  return Math.exp(-ageDays(ts, now) / TAU_DAYS)
}

// --- векторы ---
export function dot(a, b) {
  let d = 0
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) d += a[i] * b[i]
  return d
}

export function l2norm(v) {
  let n = 0
  for (let i = 0; i < v.length; i++) n += v[i] * v[i]
  n = Math.sqrt(n)
  if (!(n > 1e-9)) return null
  const out = new Array(v.length)
  for (let i = 0; i < v.length; i++) out[i] = v[i] / n
  return out
}

export function cosine(a, b) {
  if (!a || !b || !a.length || !b.length) return 0
  const n = Math.min(a.length, b.length)
  let d = 0, na = 0, nb = 0
  for (let i = 0; i < n; i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i] }
  if (!(na > 0) || !(nb > 0)) return 0
  return d / Math.sqrt(na * nb)
}

// --- индекс features: нормализованный artist|title -> трек ---
export function buildFeatureIndex(features) {
  const map = new Map()
  for (const [rawKey, row] of Object.entries(features || {})) {
    // Вектор может быть и Float32Array: /mix кладёт центрированные векторы прямо из матрицы.
    const vec = row && (Array.isArray(row.v) || ArrayBuffer.isView(row.v)) ? row.v : null
    if (!vec || !vec.length) continue
    const item = {
      key: String(rawKey),
      artist: row.artist || '',
      title: row.title || '',
      file: row.file || '',
      songId: normalizeSongId(row.songId),
      v: vec,
    }
    const nk = trackKey(item.artist, item.title)
    if (!map.has(nk)) map.set(nk, item)
    const raw = String(rawKey).toLowerCase()
    if (!map.has(raw)) map.set(raw, item)
  }
  return map
}

// --- профиль вкуса ---
export function buildProfile(events, index, now = Date.now()) {
  let sum = null
  let evidence = 0
  let matched = 0
  const list = feedbackEvents(events, now)
  for (const ev of list) {
    const w = eventWeight(ev)
    if (!w) continue
    const row = index.get(trackKey(ev.artist, ev.title)) || index.get(String((ev && ev.key) || '').toLowerCase())
    if (!row) continue
    matched++
    if (!sum) sum = new Array(row.v.length).fill(0)
    const k = w * timeDecay(ev.ts, now)
    // evidence копим только по событиям, которые реально дали вектор:
    // сто прослушиваний без эмбеддингов не должны выглядеть как готовый вкус.
    // Модуль веса: дизлайк — тоже сигнал, он не должен гасить лайк.
    evidence += Math.abs(k)
    for (let i = 0; i < sum.length; i++) sum[i] += k * (row.v[i] || 0)
  }
  return { v: sum ? l2norm(sum) : null, evidence, matched, events: list.length }
}

// --- статистика по исполнителям (для /taste/profile) ---
export function artistStats(events, now = Date.now()) {
  const m = new Map()
  for (const ev of feedbackEvents(events, now)) {
    const name = firstArtist(ev && ev.artist)
    if (!name) continue
    const k = artistGroupKey(ev.artist)
    if (!k) continue
    const cur = m.get(k) || { name, weight: 0, plays: 0 }
    const w = eventWeight(ev)
    if (w) cur.weight += w * timeDecay(ev.ts, now)
    if (ev.type === 'finish' || ev.type === 'start') cur.plays++
    m.set(k, cur)
  }
  return m
}

export function tasteProfile(events = [], now = Date.now()) {
  const stats = [...artistStats(events, now).values()]
    // Нулевой вклад — превью, быстрый скип, технический сбой — не значит,
    // что человек слушает этого артиста. Иначе один клик по полке делал
    // артиста «любимым» и приносил все его новые релизы.
    .filter((x) => x.weight > 0)
    .sort((a, b) => b.weight - a.weight || b.plays - a.plays || (a.name < b.name ? -1 : 1))
    .slice(0, 8)
    .map((x) => ({ name: x.name, weight: round3(x.weight), plays: x.plays }))
  let last = 0
  for (const ev of events) { const t = Number(ev && ev.ts); if (Number.isFinite(t) && t > last) last = t }
  const evidence = weightedEvidence(events, now)
  return {
    // Та же мера, что у волны и микса: взвешенная сумма с затуханием.
    evidence: round3(evidence),
    events: events.length,
    ready: evidence >= READY_EVIDENCE,
    topArtists: stats,
    updatedAt: new Date(last || now).toISOString(),
  }
}

// --- что слушали недавно ---
export function listenedRecently(events = [], now = Date.now(), days = RECENT_DAYS) {
  const set = new Set()
  const cut = now - days * DAY
  for (const ev of events) {
    if (ev.type !== 'start' && ev.type !== 'finish') continue
    const ts = Number(ev.ts)
    if (Number.isFinite(ts) && ts < cut) continue
    set.add(trackKey(ev.artist, ev.title))
  }
  return set
}

// --- кого дизлайкнули ---
export function dislikedArtists(events = [], dislikes = []) {
  const set = new Set()
  const push = (a) => { const n = normStr(firstArtist(a)); if (n) set.add(n) }
  for (const d of dislikes || []) push(d && d.artist)
  for (const ev of events) if (ev.type === 'dislike') push(ev.artist)
  return set
}

// --- что именно дизлайкнули: трек, а не артист ---
/**
 * Дизлайк — это про трек. Банить артиста целиком нельзя: у него могут быть
 * другие хорошие вещи, и один случайный дизлайк вырезал бы весь каталог артиста.
 */
export function dislikedTracks(events = [], dislikes = []) {
  const set = new Set()
  const push = (a, t) => { const k = trackKey(a, t); if (k && k !== '|') set.add(k) }
  for (const d of dislikes || []) push(d && d.artist, d && d.title)
  for (const ev of events) if (ev.type === 'dislike') push(ev.artist, ev.title)
  return set
}

/** Сколько треков артиста дизлайкнули: много — значит дело в артисте, а не в треке. */
export function dislikedArtistCounts(events = [], dislikes = []) {
  const m = new Map()
  const push = (a) => { const n = artistGroupKey(a); if (n) m.set(n, (m.get(n) || 0) + 1) }
  for (const d of dislikes || []) push(d && d.artist)
  for (const ev of events) if (ev.type === 'dislike') push(ev.artist)
  return m
}

/**
 * Ручные дизлайки (data/dislikes.json) → события журнала.
 *
 * Зачем: ручной дизлайк раньше жил только в фильтре выдачи и не попадал в
 * профиль вкуса вообще. Пользователь говорил «не надо этого артиста», выдача
 * это соблюдала, а центроид вкуса оставался прежним — и алгоритм продолжал
 * подсовывать похожих. Здесь дизлайк получает тот же вес, что и событие
 * dislike (-2, см. WEIGHTS), а знак и затухание применяют уже
 * buildProfile/buildProfiles.
 *
 * ts берётся из записи, если он сохранён, иначе — now: свежий дизлайк должен
 * весить больше старого, как и любое другое событие.
 */
export function manualDislikeEvents(dislikes = [], now = Date.now()) {
  const out = []
  for (const d of dislikes || []) {
    if (!d || !d.artist) continue
    const ts = Number(d.ts || d.at || 0)
    out.push({
      type: 'dislike',
      artist: d.artist,
      title: d.title || '',
      ts: Number.isFinite(ts) && ts > 0 ? ts : now,
      manual: true,
    })
  }
  return out
}

/** Журнал + ручные дизлайки. Одна точка, чтобы не забыть в новом месте. */
export function withManualDislikes(events = [], dislikes = [], now = Date.now()) {
  const extra = manualDislikeEvents(dislikes, now)
  return extra.length ? [...(events || []), ...extra] : (events || [])
}

// --- songId/ymId, встречавшиеся в истории (только валидные) ---
export function knownIds(events = []) {
  const m = new Map()
  for (const ev of events) {
    const songId = normalizeSongId(ev && ev.songId)
    const ymId = normalizeYmId(ev && ev.ymId)
    if (!songId && !ymId) continue
    const k = trackKey(ev.artist, ev.title)
    const cur = m.get(k) || {}
    m.set(k, { songId: cur.songId || songId, ymId: cur.ymId || ymId })
  }
  return m
}

// --- основной ранкер ---
/**
 * Суточный сдвиг: микс должен меняться раз в день, а не на каждом запросе.
 * Детерминированная хэш-добавка к score, на порядок меньше вкусовой разницы,
 * поэтому она тасует только близкие по вкусу треки.
 */
function dayJitter(key, salt) {
  if (!salt) return 0
  const s = salt + '|' + String(key || '')
  let h = 2166136261
  for (let i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
  return (((h >>> 0) % 1000) / 1000) * 0.02
}

const DAY_MS = 24 * 60 * 60 * 1000

/** Подпись десятилетия: 1990 -> '90-е'. Та же форма, что у станций эр. */
function decadeLabel(decade) {
  const d = Number(decade) || 0
  if (!d) return ''
  return d < 2000 ? String(d).slice(2) + '-е' : String(d) + '-е'
}

/**
 * «Почему этот трек» — конкретика вместо ярлыка «похоже на твой вкус».
 *
 * Ни один из 18 разобранных плееров не объясняет рекомендацию, а жалоба
 * «непонятно, откуда это» есть в каждом втором треде. Данные для объяснения у
 * нас уже посчитаны — здесь они просто собираются в один объект.
 *
 * Возвращает null, если объяснять нечем: UI обязан это уважать и не
 * выдумывать текст, иначе получится враньё про «слушал 12 раз».
 */
export function buildWhy({ sim = 0, plays = 0, lastTrack = 0, lastArtist = 0, dislikes = 0, trend = 0, lang = '', langLabel = '', affinity = 0, year = 0, decade = 0, now = Date.now() } = {}) {
  const s = Number(sim)
  if (!Number.isFinite(s)) return null
  const days = (ts) => (Number.isFinite(Number(ts)) && Number(ts) > 0 ? Math.floor((now - Number(ts)) / DAY_MS) : null)
  const lastPlayedDays = days(lastTrack)
  const artistLastDays = days(lastArtist)
  // plays = null — «неизвестно», а не «ноль». У каталожных треков истории
  // прослушиваний под рукой нет, и написать «ещё не играл» значило бы соврать.
  const playsUnknown = plays === null || plays === undefined
  const p = playsUnknown ? null : (Number(plays) || 0)
  const kind = p === 0 ? 'new' : s >= SIMILAR_HI ? 'taste' : 'near'
  const trendW = Number(trend) || 0
  const affinityW = Number(affinity) || 0
  // Текст собираем здесь, а не в UI: иначе каждый экран придумает свою
  // формулировку и они разойдутся.
  const parts = []
  if (Number.isFinite(s) && s > 0) parts.push('совпадение с профилем ' + (Math.round(s * 100) / 100).toFixed(2))
  if (p === 0) parts.push('ещё не играл')
  else if (p != null && lastPlayedDays != null) parts.push('слушал ' + p + ' раз, последний ' + (lastPlayedDays === 0 ? 'сегодня' : lastPlayedDays + ' дн. назад'))
  else if (p != null) parts.push('слушал ' + p + ' раз')
  // Дальше — сигналы, которые поднимают трек поверх чистого косинуса. Человек
  // видит, ЧЕМ именно волна его подняла: трендом, языком или соседом по графу.
  if (trendW > 0) parts.push('сейчас в топе чартов')
  // «на русский» — неверный падеж, а таблицу склонений заводить ради одной фразы
  // незачем: подпись с двоеточием читается верно для любого языка, включая иврит.
  if (lang && langLabel) parts.push('язык твоего профиля: ' + String(langLabel).toLowerCase())
  if (affinityW > 0) parts.push('артист рядом с теми, кого ты слушаешь')
  // Год — сигнал диапазона, а не возраста: подпись говорит, что трек попал
  // в эпоху, которую человек слушает чаще каталога, и не обещает большего.
  const yearN = Number(year) || 0
  const decadeN = Number(decade) || 0
  if (decadeN) parts.push('твои годы: ' + decadeLabel(decadeN))
  if (artistLastDays != null && (lastPlayedDays == null || artistLastDays < lastPlayedDays)) {
    parts.push('артист был ' + (artistLastDays === 0 ? 'сегодня' : artistLastDays + ' дн. назад'))
  }
  if (dislikes > 0) parts.push('дизлайков артиста: ' + dislikes)
  return {
    kind,
    similarity: Math.round(s * 1000) / 1000,
    plays: p,
    lastPlayedDays,
    artistLastDays,
    artistDislikes: Number(dislikes) || 0,
    // Новые сигналы отдаём отдельными полями, а не только текстом: UI может
    // показать их значками, не разбирая строку.
    trend: trendW,
    // Год и десятилетие: 0 — сигнала нет (трек без года или год не выделялся).
    year: yearN,
    decade: decadeN,
    lang: String(lang || ''),
    affinity: Math.round(affinityW * 1000) / 1000,
    text: parts.join(' · '),
  }
}

export function rankMix({ events = [], features = {}, dislikes = [], now = Date.now(), limit = 20, profile: externalProfile = null, daySalt = '' } = {}) {
  const lim = Math.max(1, Math.min(100, Number(limit) || 20))
  const index = buildFeatureIndex(features)
  // Профиль может прийти извне: /mix считает его по каталогу (512-мерные векторы),
  // а локальный индекс содержит только 49 файлов с диска. Иначе evidence считался бы
  // лишь по тем событиям, чьи треки попали в индекс, и расходился с /wave в разы.
  const profile = externalProfile && externalProfile.v ? externalProfile : buildProfile(events, index, now)
  const ready = profile.evidence >= READY_EVIDENCE
  const recent = listenedRecently(events, now)
  const badTracks = dislikedTracks(events, dislikes)
  const artistDislikes = dislikedArtistCounts(events, dislikes)
  // Артист уходит из выдачи только если дизлайкнули несколько его треков.
  const badArtists = new Set([...artistDislikes].filter(([, n]) => n >= ARTIST_DISLIKE_BAN).map(([a]) => a))
  // Явный ручной дизлайк артиста (scope:'artist') — жёсткий бан сразу.
  for (const d of dislikes || []) {
    if (!d || d.scope !== 'artist') continue
    const a = artistGroupKey(d.artist)
    if (a) badArtists.add(a)
  }
  const feedback = feedbackEvents(events, now, false)
  const pens = skipPenalties(events, now, {}, feedback)
  const fatigue = artistFatigue(events, now, feedback)
  const stats = artistStats(events, now)
  const ids = knownIds(events)
  // Для объяснения: когда артист и трек звучали последний раз.
  const lastByArtist = new Map()
  const lastByTrack = new Map()
  for (const ev of events || []) {
    const t = Number(ev && ev.ts)
    if (!Number.isFinite(t) || t <= 0) continue
    const an = artistGroupKey(ev.artist)
    if (an && t > (lastByArtist.get(an) || 0)) lastByArtist.set(an, t)
    const tk = trackKey(ev.artist, ev.title)
    if (tk && tk !== '|' && t > (lastByTrack.get(tk) || 0)) lastByTrack.set(tk, t)
  }

  const build = (dropRecent) => {
    const pool = []
    const seen = new Set()
    for (const row of index.values()) {
      const k = trackKey(row.artist, row.title)
      if (seen.has(k)) continue
      seen.add(k)
      if (!dropRecent && recent.has(k)) continue
      const a = artistGroupKey(row.artist)
      // Дизлайк бьёт по конкретному треку, а не по всему артисту.
      if (badTracks.has(k)) continue
      if (a && badArtists.has(a)) continue
      const st = stats.get(a)
      pool.push({ ...row, key: k, artistNorm: a, plays: st ? st.plays : 0 })
    }
    return pool
  }

  let pool = build(false)
  let relaxedRecent = false
  if (!pool.length) { pool = build(true); relaxedRecent = true }

  const base = pool.map((row) => ({ row, sim: profile.v ? cosine(profile.v, row.v) : 0 }))
  let left = base.slice()
  const used = new Map() // artistNorm -> count
  const selected = []

  let cap = MAX_PER_ARTIST
  while (selected.length < lim && left.length) {
    let best = null
    let bestScore = -Infinity
    let blocked = false
    for (const cand of left) {
      const cnt = cand.row.artistNorm ? (used.get(cand.row.artistNorm) || 0) : 0
      if (cand.row.artistNorm && cnt >= cap) { blocked = true; continue }
      let maxCos = 0
      for (const s of selected) {
        const c = cosine(cand.row.v, s.v)
        if (c > maxCos) maxCos = c
      }
      const div = 1 - clamp01(maxCos)
      const novelty = cand.row.plays === 0 ? 1 : 0
      // Дизлайкнутый артист остаётся в пуле, но заметно ниже: один дизлайк
      // трека не должен вырезать весь каталог артиста.
      const penalized = cand.row.artistNorm && artistDislikes.has(cand.row.artistNorm)
      const penalty = penalized ? ARTIST_DISLIKE_PENALTY : 1
      // готовый вкус: MMR с профилем; стартовый набор: только разнообразие
      const score = (ready && profile.v
        ? MMR_LAMBDA * cand.sim + (1 - MMR_LAMBDA) * div
        : (1 - MMR_LAMBDA) * div + 0.01 * novelty) * penalty + dayJitter(cand.row.key, daySalt)
        - (pens.get(cand.row.key) || 0) - (fatigue.get(cand.row.artistNorm) || 0)
      if (score > bestScore) { bestScore = score; best = cand }
    }
    if (!best) {
      if (blocked && cap < 6) { cap++; continue }
      break
    }
    const reason = !(ready && profile.v)
      ? REASON_START
      : (best.sim >= SIMILAR_HI ? REASON_TASTE : REASON_NEW)
    const id = ids.get(best.row.key) || {}
    const item = { artist: best.row.artist, title: best.row.title }
    // songId из индекса важнее истории: у трека на диске он есть всегда,
    // а в событиях его может не быть (трек ни разу не играл).
    const songId = normalizeSongId(best.row.songId) || id.songId || ''
    if (songId) item.songId = songId
    if (id.ymId) item.ymId = id.ymId
    if (best.row.file) item.file = best.row.file
    item.score = round3(bestScore)
    item.reason = reason
    // Конкретика для «почему этот трек»: цифры, а не ярлык.
    item.why = buildWhy({
      sim: best.sim,
      plays: best.row.plays,
      lastTrack: lastByTrack.get(best.row.key),
      lastArtist: best.row.artistNorm ? lastByArtist.get(best.row.artistNorm) : 0,
      dislikes: best.row.artistNorm ? (artistDislikes.get(best.row.artistNorm) || 0) : 0,
      now,
    })
    selected.push({ ...item, v: best.row.v, sim: best.sim })
    const a = best.row.artistNorm
    if (a) used.set(a, (used.get(a) || 0) + 1)
    left = left.filter((c) => c !== best)
  }

  return {
    ready: ready && !!profile.v,
    evidence: profile.evidence,
    matched: profile.matched,
    relaxedRecent,
    results: selected.map(({ v, sim, ...rest }) => rest),
  }
}
