/**
 * tools/wave-eval.mjs — офлайн-судья волны.
 *
 * Зачем: «правильная ли логика» нельзя угадать чтением кода, а править на глаз
 * можно бесконечно. Этот модуль даёт ЧИСЛО, которое либо растёт от правки, либо
 * падает. Правка, которая не двигает число, не стоит коммита.
 *
 * Что меряем. Профиль строится по истории, затем для каждого известного трека
 * считается его место в выдаче:
 *
 *   - positives  — лайкнул или дослушал (ratio >= 0.5). Волна обязана их находить.
 *   - negatives  — скипнул. Волна не обязана их прятать (скип = «не сегодня»),
 *                  но ставить их ВЫШЕ позитивов — ошибка.
 *
 * Leave-one-out: события оцениваемого трека выкидываются из профиля. Иначе
 * трек «находит» сам себя, и метрика ничего не значит.
 *
 * Метрики:
 *   hitAt50      — доля позитивов в топ-50. Случайная выдача даёт 50/4896 ≈ 1%.
 *   medianRank   — медианное место позитива (меньше — лучше).
 *   negAbove     — сколько негативов стоит выше медианы позитивов.
 *   lift         — во сколько раз hitAt50 лучше случайного.
 *
 * Ограничение, которое надо помнить: MMR-перестановка и бусты (язык, тренды,
 * соседи) здесь не участвуют — меряется чистая вкусовая релевантность, та
 * часть, которую двигают веса событий. Это намеренно: судья не должен
 * повторять продовый код, иначе он «подтвердит» любую его ошибку.
 */

import { openCatalog, listWithVectors } from './catalog.mjs'
import { matrixFor, centerVector, cosineAt } from './vector-cache.mjs'
import { buildProfile, buildProfiles, rankCatalog } from './wave-catalog.mjs'
import { playedRatio, annotateSkips } from './rank.mjs'
import { deferSkipped } from './wave-local.mjs'

const POSITIVE_RATIO = 0.5
// Доля пула, которая считается «попаданием». 5% — верхний хвост, где живёт вкус.
const TOP_FRAC = 0.05

const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim()
export const keyOf = (artist, title) => norm(artist) + '|' + norm(title)

/** --now принимает как миллисекунды числом, так и строку даты (Date.parse не понимает миллисекунды). */
export function parseEvalNow(raw) {
  if (!raw) return NaN
  const s = String(raw).trim()
  return /^\d+$/.test(s) ? Number(s) : Date.parse(s)
}

// Frozen catalog, chronological history. This measures the ranker, not logged impressions.
export function replayAt(db, events, cutoff, end, opts = {}) {
  const key = e => keyOf(e.artist, e.title)
  const clean = events.filter(e => !e.preview && !e.technical && e.ts > 0 && e.ts < end)
  const train = clean.filter(e => e.ts < cutoff).sort((a,b) => a.ts - b.ts)
  const goals = new Set(clean.filter(e => e.ts >= cutoff && isPositive(e)).map(key))
  const catalog = new Set(matrixFor(db).meta.map(key))
  const settings = { ...opts, now: cutoff }
  const profile = buildProfile(db, train, settings)
  const { profiles } = buildProfiles(db, train, settings)
  // visible: 0 отключает защиту первых мест для сравнения с полным бонусом.
  const candidates = rankCatalog(db, { profile, profiles: profiles.length > 1 ? profiles : null,
    limit: opts.personalQueue ? 30 : 20, salt: 17, playlistBonus: opts.playlistBonus, visible: opts.visible ?? 20 })
  const rows = opts.personalQueue ? deferSkipped(candidates, train, cutoff, true).slice(0, 20) : candidates
  const queue = rows.map(key)
  const skips = new Map(), heard = new Set()
  for (const e of train) {
    const k = key(e)
    if (e.type === 'start') heard.add(k)
    if (isPositive(e)) skips.delete(k)
    if (isNegative(e)) skips.set(k, (skips.get(k) || 0) + 1)
  }
  return { queue, targets: goals.size, available: [...goals].filter(k => catalog.has(k)).length,
    hits: [...goals].filter(k => queue.includes(k)).length, artists: new Set(rows.map(r => norm(r.artist))).size,
    repeats: queue.filter(k => heard.has(k)).length, rejected: queue.filter(k => skips.get(k) >= 2).length }
}

/** Позитив ли это: лайк всегда, дослушивание — только если реально дослушал. */
export function isPositive(ev) {
  const t = String((ev && ev.type) || '')
  if (t === 'like') return true
  if (t !== 'finish') return false
  const r = playedRatio(ev)
  // Без доли считаем дослушиванием: событие finish само по себе это заявляет.
  return r == null || r >= POSITIVE_RATIO
}

export function isNegative(ev) {
  return String((ev && ev.type) || '') === 'skip'
}

/**
 * Классификация треков истории: positives / negatives.
 * Один трек может попасть в обе группы (лайкнул, потом скипнул) — так и должно
 * быть: это честно противоречивый сигнал, и он не должен прятаться.
 */
export function splitTracks(events = []) {
  const pos = new Map()
  const neg = new Map()
  for (const ev of annotateSkips(events)) {
    const k = keyOf(ev.artist, ev.title)
    if (k === '|') continue
    if (isPositive(ev)) pos.set(k, (pos.get(k) || 0) + 1)
    if (isNegative(ev)) neg.set(k, (neg.get(k) || 0) + 1)
  }
  return { pos, neg }
}

/**
 * Место каждого трека по вкусу: 0 — самый близкий.
 *
 * Два пула, и мерить их надо отдельно. Волна тянет из каталога, а личные
 * любимые треки владельца живут в локальной библиотеке: на его истории 8 из 10
 * позитивов в каталоге отсутствуют вообще. Одна общая метрика по каталогу
 * показывала бы «вкус не найден» там, где искать негде.
 *
 * @param {object} db
 * @param {Array} events
 * @param {{libVectors?: object, seedVectors?: object, now?: number}} opts
 */
export function rankAll(db, events, { libVectors = null, seedVectors = null, now = Date.now() } = {}) {
  const m = matrixFor(db)
  const profile = buildProfile(db, events, { libVectors, seedVectors, now })
  if (!profile.vec) return null
  // Та же граница, что в rankCatalog: профиль и матрица живут в одном пространстве.
  const cp = centerVector(m, profile.vec) || profile.vec
  const scored = []
  for (let i = 0; i < m.count; i += 1) scored.push({ i, c: cosineAt(m, i, cp) })
  scored.sort((a, b) => b.c - a.c)
  const place = new Map()
  for (let r = 0; r < scored.length; r += 1) place.set(keyOf(m.meta[scored[r].i].artist, m.meta[scored[r].i].title), r)

  // Библиотека: те же 512 измерений, но векторы сырые — центрируем тем же средним,
  // иначе косинусы живут в другом пространстве и сравнение бессмысленно.
  const libPlace = new Map()
  for (const [id, entry] of Object.entries(libVectors || {})) {
    if (!entry || !Array.isArray(entry.vec) || !entry.vec.length) continue
    const v = centerVector(m, Float32Array.from(entry.vec)) || Float32Array.from(entry.vec)
    const c = cosine(cp, v)
    const k = keyOf(entry.artist, entry.title)
    if (!k || k === '|') continue
    libPlace.set(k, { c, id: String(id) })
  }
  const libOrder = [...libPlace.entries()].sort((a, b) => b[1].c - a[1].c)
  const libRank = new Map()
  libOrder.forEach(([k], r) => libRank.set(k, r))

  // libPlace дедуплицирует по artist|title, поэтому размер пула — его, а не
  // число записей в файле (149 записей против 105 уникальных треков).
  return { place, total: m.count, profile, libRank, libTotal: libPlace.size, libPlace }
}

const cosine = (a, b) => {
  if (!a || !b) return 0
  const n = Math.min(a.length, b.length)
  let dot = 0, na = 0, nb = 0
  for (let i = 0; i < n; i += 1) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i] }
  if (na === 0 || nb === 0) return 0
  return dot / Math.sqrt(na * nb)
}

const median = (xs) => {
  if (!xs.length) return null
  const s = xs.slice().sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}

/**
 * Вероятность получить НЕ МЕНЬШЕ `hits` попаданий при случайном порядке.
 *
 * Гипергеометрическое распределение: из пула `n` мест заняты `k` (топ-K),
 * «шаров» `m` (позитивов). Возвращает P(X ≥ hits) — одностороннее p.
 *
 * Направление важно. Значимо «попали чаще случайного», то есть хвост ВВЕРХ.
 * Первая версия считала P(X ≤ hits) и выдавала p=1 на каталоге, где 7 из 10
 * позитивов в топ-237 при ожидании 0.5 — ровно наоборот.
 *
 * Зачем вообще. Без этого «lift 0x» выглядит как сломанный вкус, хотя это шум:
 * замер 2026-12-11 — в библиотеке 8 позитивов из 107, топ-5 из 107. Ожидание
 * при случайном порядке 0.39 попадания, вероятность нуля 67 %. Ноль попаданий
 * там — норма, а не регрессия.
 *
 * Считаем в логарифмах: C(4731, 237) в double не влезает.
 */
export function chanceOfAtLeast(hits, n, m, k) {
  if (!(n > 0) || !(m > 0) || !(k > 0)) return 1
  if (!(hits > 0)) return 1 // ноль попаданий не бывает «лучше случайного»
  const logC = (a, b) => {
    if (b < 0 || b > a) return -Infinity
    let s = 0
    for (let i = 1; i <= b; i += 1) s += Math.log(a - b + i) - Math.log(i)
    return s
  }
  const denom = logC(n, k)
  const term = (i) => Math.exp(logC(m, i) + logC(n - m, k - i) - denom)
  // P(X ≥ hits) = 1 − P(X ≤ hits−1). Сумма до hits−1 недлинная: hits ≤ m ≤ 20.
  let below = 0
  for (let i = 0; i < Math.min(hits, m + 1); i += 1) {
    const t = term(i)
    if (Number.isFinite(t)) below += t
  }
  return Math.min(1, Math.max(0, 1 - below))
}

/**
 * Замер. `now` фиксируется аргументом: без этого затухание делает прогон
 * невоспроизводимым, и «стало лучше» может оказаться «стало позже».
 */
export function evaluate(db, events, { topN = 50, now = Date.now(), libVectors = null, seedVectors = null } = {}) {
  const list = Array.isArray(events) ? events : []
  const { pos, neg } = splitTracks(list)
  const opts = { libVectors, seedVectors, now }
  const full = rankAll(db, list, opts)
  if (!full) {
    return { ok: false, error: 'профиля нет: ни одно событие не дало вектор', total: 0 }
  }
  const hit = (ranks, n) => ranks.filter((r) => r != null && r < n).length
  const placeIn = (pool) => (k) => (pool === 'lib' ? full.libRank.get(k) : full.place.get(k))

  // Повторы — отдельный сигнал: первый скип это «не сегодня», третий уже «фу».
  const repeated = new Set()
  for (const ev of annotateSkips(list)) {
    if (String(ev.type) !== 'skip') continue
    if ((Number(ev.skipRepeat) || 1) >= 3) repeated.add(keyOf(ev.artist, ev.title))
  }

  const poolStats = (pool) => {
    const has = placeIn(pool)
    const total = pool === 'lib' ? full.libTotal : full.total
    const posRanks = []
    const negRanks = []
    const repRanks = []
    for (const k of pos.keys()) if (has(k) != null) posRanks.push(has(k))
    for (const k of neg.keys()) if (has(k) != null) negRanks.push(has(k))
    for (const k of repeated) if (has(k) != null) repRanks.push(has(k))
    const medPos = median(posRanks)
    const n = Math.max(1, total)
    // Топ-50 из 149 — это треть пула: доля несравнима с топ-50 из 4896.
    // Поэтому порог — доля пула, а не абсолютное число.
    const k = Math.max(3, Math.round(n * TOP_FRAC))
    const chance = k / n
    const hitRate = posRanks.length ? hit(posRanks, k) / posRanks.length : 0
    const hits = hit(posRanks, k)
    // Одностороннее p: насколько вероятно попасть ТАК ЖЕ ЧАСТО (или чаще)
    // случайно. lift без него не значит ничего: при 8 позитивах из 107 «0x» — норма.
    const p = chanceOfAtLeast(hits, n, posRanks.length, k)
    return {
      pool,
      total,
      topK: k,
      inPool: posRanks.length,
      medianRank: medPos,
      hit: hits,
      hitRate: Math.round(hitRate * 10000) / 10000,
      chance: Math.round(chance * 10000) / 10000,
      lift: chance > 0 ? Math.round((hitRate / chance) * 10) / 10 : null,
      // p > 0.05 — результат неотличим от случайного, и выводов из него делать
      // нельзя. Это не «плохо», это «данных мало».
      p: Math.round(p * 10000) / 10000,
      significant: p <= 0.05,
      negInPool: negRanks.length,
      negMedianRank: median(negRanks),
      // Негатив ВЫШЕ медианы позитива — ошибка только для повторов:
      // один скип любимого жанра это «не сегодня», и он должен оставаться в выдаче.
      repeatedAbove: medPos == null ? 0 : repRanks.filter((r) => r < medPos).length,
      repeatedInPool: repRanks.length,
    }
  }

  // Leave-one-out по позитивам: трек не должен находить сам себя.
  const loo = []
  for (const k of pos.keys()) {
    const inCat = full.place.has(k)
    const inLib = full.libRank.has(k)
    if (!inCat && !inLib) continue
    const kept = list.filter((ev) => keyOf(ev.artist, ev.title) !== k)
    const r = rankAll(db, kept, opts)
    if (!r) continue
    loo.push({
      catalog: inCat && r.place.has(k) ? r.place.get(k) : null,
      library: inLib && r.libRank.has(k) ? r.libRank.get(k) : null,
    })
  }
  // Ключи loo — 'catalog' и 'library'; внутри метрик пул называется 'lib'.
  const looOf = (pool) => {
    const field = pool === 'lib' ? 'library' : pool
    const xs = loo.map((x) => x[field]).filter((x) => x != null)
    const total = pool === 'lib' ? full.libTotal : full.total
    const k = Math.max(3, Math.round(total * TOP_FRAC))
    return { n: xs.length, topK: k, median: median(xs), hit: hit(xs, k) }
  }

  return {
    ok: true,
    total: full.total,
    topN,
    evidence: Math.round((full.profile.evidence || 0) * 100) / 100,
    topArtists: full.profile.topArtists || [],
    catalog: poolStats('catalog'),
    library: poolStats('lib'),
    positivesKnown: pos.size,
    negativesKnown: neg.size,
    repeatedKnown: repeated.size,
    leaveOneOut: { catalog: looOf('catalog'), library: looOf('lib') },
  }
}

/** Короткий человеческий вердикт — чтобы число не приходилось толковать самому. */
export function verdict(r) {
  if (!r || !r.ok) return 'замер невозможен: ' + ((r && r.error) || 'нет данных')
  const out = []
  for (const p of [r.catalog, r.library]) {
    const name = p.pool === 'lib' ? 'библиотека' : 'каталог'
    if (!p.inPool) { out.push(name + ': позитивов нет'); continue }
    const share = p.medianRank == null ? null : p.medianRank / Math.max(1, p.total)
    let mood
    if (share == null) mood = 'нет данных'
    else if (share < 0.05) mood = 'вкус найден'
    else if (share > 0.5) mood = 'ВКУС ПОТЕРЯН'
    else mood = 'слабо'
    out.push(name + ': ' + mood + ' (медиана ' + p.medianRank + ' из ' + p.total + ', топ-' + Math.round(share * 100) + '%)')
  }
  const hint = []
  for (const p of [r.catalog, r.library]) {
    if (!p.inPool) continue
    const name = p.pool === 'lib' ? 'библиотека' : 'каталог'
    // lift без значимости — обманка: «0x» при 8 позитивах это шум, а не
    // сломанный вкус. Поэтому незначащий результат называем прямо.
    const tail = p.significant
      ? 'lift ' + p.lift + 'x, p=' + p.p + ')'
      : 'p=' + p.p + ' — НЕОТЛИЧИМО ОТ СЛУЧАЙНОГО, выводов не делать)'
    hint.push(name + ' ' + p.hit + '/' + p.inPool + ' в топ-' + p.topK + ' (случайно ' + (p.chance * 100).toFixed(1) + '%, ' + tail)
  }
  if (r.repeatedKnown) hint.push('повторных скипов ' + r.repeatedKnown + ', из них выше медианы позитива: ' + (r.catalog.repeatedAbove + r.library.repeatedAbove))
  return out.join(' · ') + (hint.length ? ' | ' + hint.join('; ') : '')
}

// --- CLI ------------------------------------------------------------------
// node tools/wave-eval.mjs [--events data/listen.json] [--db data/catalog.db]
// Печатает замер и вердикт. `now` можно зафиксировать: --now 2026-11-29
if (process.argv[1] && process.argv[1].endsWith('wave-eval.mjs')) {
  const { readFileSync } = await import('node:fs')
  const arg = (name, def) => {
    const i = process.argv.indexOf('--' + name)
    return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : def
  }
  const eventsPath = arg('events', 'data/listen.json')
  const dbPath = arg('db', 'data/catalog.db')
  const nowRaw = arg('now', '')
  const now = nowRaw ? parseEvalNow(nowRaw) : Date.now()
  const raw = JSON.parse(readFileSync(eventsPath, 'utf8'))
  const events = Array.isArray(raw) ? raw : (raw.events || [])
  const db = openCatalog(dbPath)
  const readJson = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')) } catch { return null } }
  const libVectors = readJson(arg('lib', 'data/library-vectors.json'))
  const seedVectors = readJson(arg('seed', 'data/seed-vectors.json'))
  const r = evaluate(db, events, { now: Number.isFinite(now) ? now : Date.now(), libVectors, seedVectors })
  console.log(JSON.stringify(r, null, 2))
  console.log('\n' + verdict(r))
}
