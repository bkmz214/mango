/**
 * Wave 2.0 — чистая политика персональной волны.
 *
 * Что здесь есть, без I/O и без побочных эффектов:
 *   1. Beta-бандит на кластеры вкуса (Thompson sampling, мало данных — приоры
 *      вместо бездумного исследования).
 *   2. Явный план слотов: ядро кластеров, сессия, доля исследования.
 *   3. Сессионный контекст по реальному прослушиванию: частичное прослушивание
 *      — слабое принятие, быстрый скип — отказ от направления (avoidVec).
 *   4. Стабильные id кластеров между запросами (чтобы бандит помнил, что зашло).
 *   5. Сборка выдачи через существующий rankCatalog по одному направлению за раз.
 *
 * Онлайн-добор, локальные треки и лестница деградации остаются в hub-server:
 * политика отвечает только за каталожный слой.
 */
import { artistGroupKey } from './artist-affinity.mjs'
import { trackKey, MAX_PER_ARTIST, playedRatio } from './rank.mjs'
import { cosine, rankCatalog } from './wave-catalog.mjs'
import { matrixFor, centerVector, profileCosine } from './vector-cache.mjs'

export const POLICY_VERSION = 2
export const DAY = 86400000
export const ARM_PRIOR_STRENGTH = 4
export const ARM_HALF_LIFE_DAYS = 14
export const CLUSTER_MATCH_COS = 0.86
export const EXPLORE_MIN_SHARE = 0.08
export const EXPLORE_MAX_SHARE = 0.35
export const AVOID_MAX_COS = 0.55

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
const round4 = (x) => Math.round((Number(x) || 0) * 10000) / 10000

/** Детерминированный ГПСЧ: одна соль — один и тот же план и бандит. */
export function mulberry32(seed) {
  let a = (Number(seed) >>> 0) || 1
  return function next() {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function gaussian(rng) {
  let u = 0
  let v = 0
  while (u === 0) u = rng()
  while (v === 0) v = rng()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

/** Gamma(alpha, 1), в том числе для alpha < 1. */
function gammaSample(alpha, rng) {
  if (!(alpha > 0)) return 0
  if (alpha < 1) return gammaSample(alpha + 1, rng) * Math.pow(rng(), 1 / alpha)
  const d = alpha - 1 / 3
  const c = 1 / Math.sqrt(9 * d)
  for (;;) {
    let x
    let v
    do {
      x = gaussian(rng)
      v = 1 + c * x
    } while (v <= 0)
    v = v * v * v
    const u = rng()
    if (u < 1 - 0.0331 * x * x * x * x) return d * v
    if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v
  }
}

export function sampleBeta(a, b, rng) {
  const aa = Math.max(0.01, Number(a) || 0.01)
  const bb = Math.max(0.01, Number(b) || 0.01)
  const g1 = gammaSample(aa, rng)
  const g2 = gammaSample(bb, rng)
  return g1 + g2 > 0 ? g1 / (g1 + g2) : aa / (aa + bb)
}

/** Ключ руки бандита: источник × корзина × кластер. */
export function armKeyFor({ clusterId = 'other', bucket = 'core', source = 'catalog' } = {}) {
  return `${String(source || 'catalog').slice(0, 12)}:${String(bucket || 'core').slice(0, 16)}:${String(clusterId || 'other').slice(0, 24)}`
}

function armCounts(arm, now) {
  if (!arm) return { s: 0, f: 0 }
  const ageDays = Math.max(0, (Number(now) - (Number(arm.t) || Number(now))) / DAY)
  const gamma = Math.pow(0.5, ageDays / ARM_HALF_LIFE_DAYS)
  return { s: Math.max(0, Number(arm.s) || 0) * gamma, f: Math.max(0, Number(arm.f) || 0) * gamma }
}

/** Апостериор Beta для руки: приор силы ARM_PRIOR_STRENGTH плюс затухшие исходы. */
export function armPosterior(arm, priorMean, now = Date.now()) {
  const mean = clamp(Number(priorMean) || 0.3, 0.03, 0.97)
  const { s, f } = armCounts(arm, now)
  return {
    a: mean * ARM_PRIOR_STRENGTH + s,
    b: (1 - mean) * ARM_PRIOR_STRENGTH + f,
  }
}

export function sampleArm(arms, armKey, priorMean, rng, now = Date.now()) {
  const arm = arms && arms[armKey]
  const post = armPosterior(arm, priorMean, now)
  return sampleBeta(post.a, post.b, rng)
}

/** Обновление руки награды reward ∈ [0,1]; старые исходы затухают. */
export function updateArm(arms, armKey, priorMean, reward, now = Date.now()) {
  if (!arms || !armKey) return null
  const r = clamp(Number(reward) || 0, 0, 1)
  const prev = arms[armKey]
  const { s, f } = armCounts(prev, now)
  const next = { s: round4(s + r), f: round4(f + (1 - r)), t: Number(now) || Date.now() }
  arms[armKey] = next
  return next
}

/** Награда одного события для бандита. null — событие не является исходом. */
export function rewardForEvent(ev) {
  if (!ev || ev.preview || ev.technical) return null
  const type = String(ev.type || '')
  if (type === 'like') return 1
  if (type === 'finish') {
    const r = playedRatio(ev)
    return r == null || r >= 0.5 ? 1 : null
  }
  if (type === 'skip') {
    // Если трек лайкнут раньше, skip — это автопереход, а не «не понравился».
    if (ev.afterLike) return null
    const r = playedRatio(ev)
    if (r == null) return null
    if (r >= 0.5) return null
    if (r <= 0.15) return 0
    return 0.25
  }
  return null
}

/** Округлые доли ядра по кластерам: минимум 1, потолок топ-кластера 45% при 3+ направлениях. */
function clusterQuotas(clusters, nCore, arms = {}, now = Date.now()) {
  const sorted = clusters.slice().sort((a, b) => (b.share || 0) - (a.share || 0))
  if (!sorted.length || nCore <= 0) return []
  if (nCore <= sorted.length) {
    return sorted.slice(0, nCore).map((c) => ({ id: c.id, count: 1, share: c.share || 0 }))
  }
  const entries = sorted.map((c) => {
    const share = Math.max(0, Number(c.share) || 0)
    // Доля вкуса задаёт базу, а накопленный исход ядра слегка двигает её:
    // направление, которое стабильно скипают, уступает место другим.
    let factor = 1
    const arm = arms && arms[armKeyFor({ clusterId: c.id, bucket: 'core', source: 'catalog' })]
    if (arm) {
      const post = armPosterior(arm, Math.max(0.1, share || 0.3), now)
      factor = clamp(0.6 + 0.8 * (post.a / (post.a + post.b)), 0.55, 1.45)
    }
    return {
      id: c.id,
      share,
      weight: Math.pow(Math.max(0.0001, share), 0.7) * factor,
      count: 1,
    }
  })
  const maxTop = sorted.length > 1 && nCore >= 4
    ? Math.max(2, Math.floor(nCore * (sorted.length >= 3 ? 0.45 : 0.55)))
    : nCore
  let left = nCore - entries.length
  while (left > 0) {
    let best = null
    let bestScore = -1
    for (const e of entries) {
      const isTop = e.id === sorted[0].id
      if (isTop && e.count >= maxTop) continue
      const score = e.weight / (e.count + 1)
      if (score > bestScore) {
        bestScore = score
        best = e
      }
    }
    if (!best) break
    best.count += 1
    left -= 1
  }
  // Если из-за потолка остались слоты — раздаём по кругу, кроме переполненного топа.
  while (left > 0) {
    for (const e of entries) {
      if (left <= 0) break
      if (e.id === sorted[0].id && entries.length > 1) continue
      e.count += 1
      left -= 1
    }
    if (entries.length === 1) break
  }
  return entries.map((e) => ({ id: e.id, count: e.count, share: e.share }))
}

/**
 * План слотов. Возвращает ordered-последовательность слотов:
 * core-кластеры блоками, сессия и exploration — в явных позициях после первых трёх.
 */
export function planSlots({ limit = 24, clusters = [], session = null, state = null, novelty = 0, salt = 0, now = Date.now() } = {}) {
  const lim = Math.max(1, Math.floor(Number(limit) || 24))
  const cs = (Array.isArray(clusters) ? clusters : [])
    .filter((c) => c && c.id && c.vec)
    .slice()
    .sort((a, b) => (b.share || 0) - (a.share || 0))
  if (!cs.length) {
    return { ordered: [], clusters: [], nCore: 0, nSession: 0, nExplore: 0, exploreShare: 0, quotas: [] }
  }
  const nv = clamp(Number(novelty) || 0, 0, 1)
  const exploreShare = clamp(EXPLORE_MIN_SHARE + nv * 0.25, EXPLORE_MIN_SHARE, EXPLORE_MAX_SHARE)
  let nExplore = lim >= 3 ? Math.min(Math.floor(lim * EXPLORE_MAX_SHARE), Math.max(1, Math.round(lim * exploreShare))) : 0
  let nSession = session && session.active && session.vec && session.weight > 0 && lim >= 4
    ? Math.min(Math.floor(lim * 0.25), Math.max(1, Math.round(lim * 0.12)))
    : 0
  if (nExplore + nSession > lim - 1) {
    const over = nExplore + nSession - (lim - 1)
    const cutExplore = Math.min(nExplore, Math.ceil(over / 2))
    nExplore -= cutExplore
    nSession = Math.min(nSession, lim - 1 - nExplore)
  }
  const arms = (state && state.arms) || {}
  const nCore = Math.max(0, lim - nExplore - nSession)
  const quotas = clusterQuotas(cs, nCore, arms, now)
  const rng = mulberry32((Number(salt) || 0) * 2654435761 + Math.floor((Number(now) || 0) / DAY) * 40503 + 17)
  const shareById = new Map(cs.map((c) => [c.id, Math.max(0.03, Number(c.share) || 0)]))

  // Ядро: первый круг — по одному из каждого кластера (топ-3 гарантируют
  // разнообразие в голове), дальше блоки по 2 у сильного и по 1–2 у остальных.
  const left = new Map(quotas.map((q) => [q.id, q.count]))
  const core = []
  const pushCluster = (id) => {
    if ((left.get(id) || 0) <= 0) return false
    left.set(id, left.get(id) - 1)
    core.push({
      kind: 'cluster', clusterId: id, bucket: 'core',
      armKey: armKeyFor({ clusterId: id, bucket: 'core', source: 'catalog' }),
    })
    return true
  }
  // Первый круг: по одному слоту каждому кластеру с квотой.
  for (const q of quotas) if (core.length < nCore) pushCluster(q.id)
  while (core.length < nCore) {
    let any = false
    for (const q of quotas) {
      if (core.length >= nCore) break
      const top = q.id === quotas[0].id
      const block = top ? 2 : (q.count >= 3 ? 2 : 1)
      for (let k = 0; k < block && core.length < nCore; k += 1) {
        if (pushCluster(q.id)) any = true
      }
    }
    if (!any) break
  }

  // Exploration: Thompson по рукам кластеров; приор — доля кластера.
  const explore = []
  for (let i = 0; i < nExplore; i += 1) {
    let bestId = cs[i % cs.length].id
    let bestSample = -1
    for (const c of cs) {
      const s = sampleArm(arms, armKeyFor({ clusterId: c.id, bucket: 'explore', source: 'catalog' }),
        shareById.get(c.id) || 0.2, rng, now)
      // Не ставим два exploration подряд в один и тот же кластер.
      const prev = explore.length ? explore[explore.length - 1].clusterId : null
      if (c.id === prev && cs.length > 1) continue
      if (s > bestSample) {
        bestSample = s
        bestId = c.id
      }
    }
    explore.push({
      kind: 'explore', clusterId: bestId, bucket: 'explore',
      armKey: armKeyFor({ clusterId: bestId, bucket: 'explore', source: 'catalog' }),
    })
  }

  const sessionSpecs = []
  for (let i = 0; i < nSession; i += 1) {
    sessionSpecs.push({
      kind: 'session', clusterId: 'session', bucket: 'session',
      armKey: armKeyFor({ clusterId: 'session', bucket: 'session', source: 'catalog' }),
    })
  }
  const nonCore = []
  while (sessionSpecs.length || explore.length) {
    if (sessionSpecs.length) nonCore.push(sessionSpecs.shift())
    if (explore.length) nonCore.push(explore.shift())
  }
  const insertAt = new Map()
  if (nonCore.length) {
    const step = Math.max(2, Math.floor(lim / (nonCore.length + 1)))
    let pos = Math.min(3, lim - 1)
    for (const spec of nonCore) {
      while (pos < lim && insertAt.has(pos)) pos += 1
      if (pos >= lim) {
        // Места в хвосте кончились — вставляем в последний свободный слот.
        pos = lim - 1
        while (pos >= 0 && insertAt.has(pos)) pos -= 1
      }
      if (pos < 0) break
      insertAt.set(pos, spec)
      pos += step
    }
  }
  const ordered = []
  let ci = 0
  for (let i = 0; i < lim; i += 1) {
    if (insertAt.has(i)) ordered.push(insertAt.get(i))
    else if (ci < core.length) ordered.push(core[ci++])
  }
  // Если core короче lim из-за округлений — добиваем оставшимися спецификациями.
  while (ordered.length < lim && nonCore.length) ordered.push(nonCore.shift())
  return {
    ordered,
    clusters: cs.map((c) => ({ id: c.id, share: c.share || 0 })),
    nCore,
    nSession,
    nExplore,
    exploreShare: round4(exploreShare),
    quotas: quotas.map((q) => ({ id: q.id, count: q.count })),
  }
}

function secondsOf(ev) {
  if (!ev) return null
  const pos = Number(ev.pos)
  if (Number.isFinite(pos) && pos >= 0) return pos
  const dur = Number(ev.dur)
  if (Number.isFinite(dur) && dur > 0 && Number.isFinite(Number(ev.ratio))) return Number(ev.ratio) * dur
  return null
}

/**
 * Сессия по реальным событиям. В отличие от session-context принимает
 * частичное прослушивание (>=12 с) как слабое принятие, а быстрый скип
 * собирает в отдельный avoidVec, не смешивая его с центроидом вкуса.
 *
 * rows — из policySessionRows (включая нулевые по весу старты/скипы).
 */
export function policySession(rows = [], { now = Date.now(), likedKeys = null, tauMs = 20 * 60 * 1000 } = {}) {
  const list = (Array.isArray(rows) ? rows : [])
    .filter((r) => r && r.vec && r.vec.length && Number.isFinite(Number(r.ts)))
    .slice()
    .sort((a, b) => Number(a.ts) - Number(b.ts))
  const empty = {
    active: false, vec: null, weight: 0, coherence: 0, accepted: 0,
    strong: 0, weak: 0, quickSkips: 0, rejected: 0, rejectMass: 0,
    avoidVec: null, lastStartVec: null, tracks: 0,
  }
  if (!list.length) return empty
  const dim = list[0].vec.length
  const liked = likedKeys instanceof Set ? likedKeys : new Set()
  const byTrack = new Map()
  for (const r of list) {
    if (!r.vec || r.vec.length !== dim) continue
    const key = r.track || trackKey(r.artist, r.title)
    if (!byTrack.has(key)) byTrack.set(key, [])
    byTrack.get(key).push(r)
  }
  const accepted = [] // {row, weight}
  const rejected = [] // {row}
  let lastStart = null
  for (const [key, seq] of byTrack) {
    // Лайк когда-либо в этой сессии отменяет штраф за последующий скип:
    // на живом журнале так закрывались 10 из 10 лайков (save-and-skip).
    const wasLiked = liked.has(key) || seq.some((x) => x.type === 'like')
    for (const r of seq) {
      const type = String(r.type || '')
      if (type === 'start') {
        lastStart = r
        // Каждый исход считаем один раз — на самом событии like/finish/skip,
        // иначе старт и следующий за ним лайк удваивали принятие.
        continue
      } else if (type === 'like') {
        accepted.push({ row: r, weight: 1, strong: true })
      } else if (type === 'finish') {
        const ratio = playedRatio(r)
        if (ratio == null || ratio >= 0.5) accepted.push({ row: r, weight: 0.9, strong: true })
      } else if (type === 'skip') {
        if (wasLiked) continue
        const sec = secondsOf(r)
        const dur = Number(r.dur) || 0
        const ratio = dur > 0 && sec != null ? sec / dur : (Number.isFinite(Number(r.ratio)) ? Number(r.ratio) : null)
        const partial = !r.quickSkip && ((sec != null && sec >= 12) || (ratio != null && ratio >= 0.2))
        if (partial) {
          // Дослушал заметный кусок (>=12 с / >=20%), но переключил —
          // слабое принятие, а не полноценный лайк и не отказ.
          accepted.push({ row: r, weight: 0.35, strong: false })
        } else {
          rejected.push({ row: r })
        }
      }
    }
  }
  const acc = new Float32Array(dim)
  let evidence = 0
  let strong = 0
  let weak = 0
  for (const a of accepted) {
    const age = Math.max(0, now - Number(a.row.ts))
    const decay = Math.exp(-age / Math.max(1, tauMs))
    const w = a.weight * decay
    if (!w) continue
    for (let d = 0; d < dim; d += 1) acc[d] += (Number(a.row.vec[d]) || 0) * w
    evidence += w
    if (a.strong) strong += 1
    else weak += 1
  }
  const away = new Float32Array(dim)
  let rejectMass = 0
  for (const rj of rejected) {
    const age = Math.max(0, now - Number(rj.row.ts))
    const decay = Math.exp(-age / Math.max(1, tauMs))
    if (!decay) continue
    for (let d = 0; d < dim; d += 1) away[d] += (Number(rj.row.vec[d]) || 0) * decay
    rejectMass += decay
  }
  const normalize = (arr) => {
    let n = 0
    for (let d = 0; d < dim; d += 1) n += arr[d] * arr[d]
    if (!(n > 1e-12)) return null
    const inv = 1 / Math.sqrt(n)
    const out = new Float32Array(dim)
    for (let d = 0; d < dim; d += 1) out[d] = arr[d] * inv
    return out
  }
  const avoidVec = normalize(away)
  const lastStartVec = lastStart ? Array.from(lastStart.vec) : null
  if (!accepted.length) {
    return { ...empty, quickSkips: rejected.length, rejected: rejected.length, rejectMass: round4(rejectMass), avoidVec, lastStartVec, tracks: list.length }
  }
  let coherence = 0
  const cen = normalize(acc)
  if (cen && accepted.length >= 2) {
    let sum = 0
    for (const a of accepted) sum += Math.max(0, Math.min(1, cosine(cen, a.row.vec)))
    coherence = sum / accepted.length
  }
  // Отказ от направления: если быстрых скипов много относительно принятого,
  // сдвигаем сессионный вектор, но не больше 35% его длины. При одном лайке
  // и пяти скипах прежние 60% могли увести сессию от единственного
  // понравившегося трека.
  let steered = false
  if (avoidVec && rejected.length && rejectMass > evidence * 0.25) {
    const k = Math.min(0.35, rejectMass / Math.max(1e-6, rejectMass + evidence))
    // cosine(acc, away) положителен, если отвергнутое похоже на принятое:
    // вычитаем проекцию, а не слепо тянем в «анти-направление».
    let dot = 0
    let awayNorm2 = 0
    for (let d = 0; d < dim; d += 1) {
      dot += acc[d] * avoidVec[d]
      awayNorm2 += avoidVec[d] * avoidVec[d]
    }
    const proj = awayNorm2 > 1e-9 ? (dot / awayNorm2) * k : 0
    if (proj > 0) {
      for (let d = 0; d < dim; d += 1) acc[d] -= avoidVec[d] * proj
      steered = true
    }
  }
  const vec = normalize(acc)
  const dominance = evidence / Math.max(1e-6, evidence + rejectMass)
  // Один сильный лайк — уже достаточный якорь для сессии, даже если человек
  // много пролистывает: на живом профиле 1 лайк и 3–5 скипов иначе выключали
  // сессию целиком. Для слабых принятий (без лайка/дослушивания) порог выше.
  const dominanceFloor = strong >= 1 ? 0.08 : 0.2
  const active = Boolean(vec) && (strong >= 1 || weak >= 2) && dominance >= dominanceFloor
  const volume = Math.min(1, (accepted.length + (strong >= 2 ? 1 : 0)) / 4)
  const weight = active
    ? round4(Math.min(0.75, (0.3 + 0.12 * accepted.length) * (0.6 + 0.4 * coherence) * Math.max(0.35, dominance)))
    : 0
  return {
    active,
    vec,
    weight,
    coherence: round4(coherence),
    accepted: accepted.length,
    strong,
    weak,
    quickSkips: rejected.length,
    rejected: rejected.length,
    rejectMass: round4(rejectMass),
    steered,
    avoidVec,
    lastStartVec,
    tracks: list.length,
    volume: round4(volume),
  }
}

/** Стабильные id кластеров между запросами: бандит помнит направление, а не индекс. */
export function stableClusters(clusters = [], state = {}, now = Date.now()) {
  const st = state && typeof state === 'object' ? state : {}
  if (!Array.isArray(st.clusters)) st.clusters = []
  if (!Number.isFinite(Number(st.nextClusterId))) {
    st.nextClusterId = st.clusters.reduce((m, c) => {
      const n = Number(String(c.id || '').replace(/[^0-9]/g, ''))
      return Number.isFinite(n) ? Math.max(m, n) : m
    }, 0) + 1
  }
  const prev = st.clusters.slice()
  const used = new Set()
  const out = (Array.isArray(clusters) ? clusters : [])
    .filter((c) => c && c.vec && c.vec.length)
    .slice()
    .sort((a, b) => (b.share || 0) - (a.share || 0))
    .map((c) => {
      let hit = null
      let best = 0
      for (const old of prev) {
        if (used.has(old.id) || !old.vec || old.vec.length !== c.vec.length) continue
        const sim = cosine(old.vec, c.vec)
        if (sim > best) {
          best = sim
          hit = old
        }
      }
      let id
      let isNew = false
      if (hit && best >= CLUSTER_MATCH_COS) {
        id = hit.id
        used.add(id)
      } else {
        id = 'c' + st.nextClusterId++
        isNew = true
      }
      return {
        ...c,
        id,
        isNew,
        vec: Array.from(c.vec).map((x) => Math.round((Number(x) || 0) * 1e5) / 1e5),
        share: Math.max(0, Number(c.share) || 0),
        evidence: round4(c.evidence),
        topArtists: Array.isArray(c.topArtists) ? c.topArtists : [],
      }
    })
  // Доли нормализуем в одном месте: playlistDirections возвращал сумму весов
  // (76.6 / 29.2 / …), и бандит получал приоры рук, зажатые к 0.97 у всех.
  // Нормализация сохраняет пропорции, но делает share честной долей 0..1.
  const totalShare = out.reduce((sum, c) => sum + Math.max(0, Number(c.share) || 0), 0)
  if (out.length) {
    if (totalShare > 0) {
      for (const c of out) c.share = round4(Math.max(0, Number(c.share) || 0) / totalShare)
      const residual = round4(1 - out.reduce((sum, c) => sum + c.share, 0))
      if (residual) {
        const top = out.reduce((best, c) => (c.share > best.share ? c : best), out[0])
        top.share = round4(Math.max(0, top.share + residual))
      }
    } else {
      const equal = round4(1 / out.length)
      for (const c of out) c.share = equal
      out[out.length - 1].share = round4(1 - equal * (out.length - 1))
    }
  }
  st.clusters = out.map(({ id, vec, share, evidence, topArtists, updatedAt }) => ({
    id, vec, share, evidence, topArtists, updatedAt: updatedAt || now,
  }))
  return out
}

const idIndexCache = new WeakMap()

function matrixIdIndex(matrix) {
  let map = idIndexCache.get(matrix)
  if (!map) {
    map = new Map()
    for (let i = 0; i < matrix.meta.length; i += 1) map.set(Number(matrix.meta[i].id), i)
    idIndexCache.set(matrix, map)
  }
  return map
}

/**
 * Собрать персональную волну по плану слотов. Каждое направление ранжируется
 * существующим rankCatalog отдельно (tasteGuard по своему центроиду), поэтому
 * слабый кластер не получает треки «около среднего», а exploration берёт
 * соседние треки того же направления, а не случайный хвост каталога.
 */
export function rankPolicyWave({ db, baseOptions = {}, clusters = [], session = null, avoidVec = null, state = {}, salt = 0, novelty = 0, limit = 24, now = Date.now() } = {}) {
  const matrix = matrixFor(db)
  const lim = Math.max(1, Math.floor(Number(limit) || 24))
  const prepared = stableClusters(clusters, state, now)
  if (!prepared.length) return { rows: [], summary: { v: POLICY_VERSION, clusters: [], plan: null } }
  const plan = planSlots({ limit: lim, clusters: prepared, session, state, novelty, salt, now })
  const poolSize = Math.max(lim * 3, 48)
  const idIndex = matrixIdIndex(matrix)
  const perArtist = Math.max(1, Number(baseOptions.perArtist) || MAX_PER_ARTIST)
  const avoid = avoidVec && avoidVec.length === matrix.dim
    ? profileCosine(matrix, centerVector(matrix, avoidVec) || avoidVec)
    : null
  // Окна вкуса для локальной подмешки: тот же порог, что у rankBase с
  // tasteGuard (max(0.2, best−0.3)), иначе локальные треки перестают
  // проходить фильтр «рядом с направлением» при новом пути ранжирования.
  const tasteWindows = []
  const clusterSims = new Map()
  for (const c of prepared) {
    let centered = baseOptions.seedCentered ? c.vec : centerVector(matrix, c.vec)
    if (!centered) centered = c.vec
    try {
      const sim = profileCosine(matrix, centered)
      clusterSims.set(c.id, sim)
      let best = 0
      for (let i = 0; i < matrix.count; i += 1) {
        const s = sim(i)
        if (s > best) best = s
      }
      tasteWindows.push({ vec: centered, minimum: Math.max(0.2, best - 0.3) })
    } catch { /* окно не критично для каталожного слоя */ }
  }
  const base = {
    ...baseOptions,
    profiles: null,
    prior: null,
    closeStart: 0,
    visible: poolSize,
    limit: poolSize,
    playlistBonus: null,
    trends: null,
    trendBoost: 0,
    affinity: null,
    novelty: 0,
    // Соль передаётся и в ранжирование направлений: раньше salt влиял только
    // на план слотов, и «Обновить» показывало те же core-треки каталога.
    salt: Number(salt) || 0,
  }
  const run = (profile, over = {}) => {
    try {
      return rankCatalog(db, { ...base, profile, ...over }) || []
    } catch {
      return []
    }
  }
  const pools = new Map()
  for (const c of prepared) {
    const quota = plan.quotas.find((q) => q.id === c.id)?.count || 0
    const exploreSelected = plan.ordered.some((s) => s.kind === 'explore' && s.clusterId === c.id)
    const sim = clusterSims.get(c.id)
    const broadRows = (exploreSelected || quota === 0)
      ? run(c.vec, { tasteGuard: false, minSimilarity: null })
        // Exploration — соседнее внутри направления, а не произвольный хвост:
        // если из-за exclude направление исчерпано, не подменяем его чужим.
        .filter((item) => {
          const mi = idIndex.get(Number(item.id))
          return sim && mi != null && sim(mi) >= 0.2
        })
      : []
    pools.set(c.id, {
      quota,
      core: run(c.vec, { tasteGuard: true }),
      broad: broadRows,
      coreCursor: { i: 0 },
      broadCursor: { i: 0 },
    })
  }
  // Сессия всегда сырые векторы (collectEvents): центрируем её в rankCatalog,
  // даже если кластеры коллекции уже пришли центрированными (seedCentered).
  const sessionRows = session && session.active && session.vec
    ? run(session.vec, { tasteGuard: true, seedCentered: false, limit: Math.max(8, plan.nSession * 4), visible: Math.max(8, plan.nSession * 4) })
    : []
  if (sessionRows.length) pools.set('session', { quota: plan.nSession, core: sessionRows, broad: [], coreCursor: { i: 0 }, broadCursor: { i: 0 } })

  const usedIds = new Set()
  const usedKeys = new Set()
  const artistCounts = new Map()
  const picked = []
  let lastArtist = ''

  const canTake = (item) => {
    if (!item) return false
    if (usedIds.has(item.id)) return false
    const key = trackKey(item.artist, item.title)
    if (usedKeys.has(key)) return false
    const ag = artistGroupKey(item.artist)
    if (ag && (artistCounts.get(ag) || 0) >= perArtist) return false
    return true
  }
  const take = (item, spec) => {
    const key = trackKey(item.artist, item.title)
    const ag = artistGroupKey(item.artist)
    const mode = spec.kind === 'session' ? 'session' : spec.kind === 'explore' ? 'explore' : 'core'
    const reason = mode === 'session' ? 'под текущий настрой'
      : mode === 'explore' ? 'новое направление' : 'твоё направление'
    usedIds.add(item.id)
    usedKeys.add(key)
    if (ag) artistCounts.set(ag, (artistCounts.get(ag) || 0) + 1)
    lastArtist = ag || ''
    picked.push({
      ...item,
      reason,
      why: item.why && typeof item.why === 'object' ? { ...item.why, mode } : item.why,
      arm: {
        clusterId: spec.clusterId === 'session' ? 'session' : spec.clusterId,
        bucket: spec.kind === 'cluster' ? 'core' : spec.kind,
        source: 'catalog',
        explore: spec.kind !== 'cluster',
        armKey: spec.armKey,
      },
    })
  }
  const pickFrom = (list, cursor, { startAt = 0, kind = 'core', clusterId = null, applyAvoid = false } = {}) => {
    if (!Array.isArray(list) || !list.length) return null
    const start = Math.max(0, Math.max(startAt, Number(cursor.i) || 0)) % list.length
    let avoidFallback = null
    for (let pass = 0; pass < 2; pass += 1) {
      for (let step = 0; step < list.length; step += 1) {
        const i = (start + step) % list.length
        const item = list[i]
        if (!canTake(item)) continue
        const ag = artistGroupKey(item.artist)
        // В первом проходе не ставим одного артиста дважды подряд, если есть выбор.
        if (pass === 0 && ag && ag === lastArtist && list.length > 1) continue
        const mi = idIndex.get(Number(item.id))
        // Штраф по отвергнутому направлению — только для exploration:
        // 66% быстрых скипов на живом журнале делают avoid-вектор похожим
        // на сам вкус, и применять его к ядру значило бы выкидывать любимое.
        const av = applyAvoid && avoid && mi != null ? avoid(mi) : null
        if (pass === 0 && av != null && av > AVOID_MAX_COS) {
          if (!avoidFallback) avoidFallback = { item, i }
          continue
        }
        if (pass === 0) cursor.i = (i + 1) % list.length
        return item
      }
    }
    if (avoidFallback) return avoidFallback.item
    return null
  }

  const takeFromPool = (clusterId, kind, specOverride = null) => {
    const pool = pools.get(clusterId)
    if (!pool) return false
    const list = kind === 'explore' ? pool.broad : pool.core
    const kindLabel = pool === pools.get('session') ? 'session' : kind
    const cursor = kind === 'explore' ? pool.broadCursor : pool.coreCursor
    const startAt = kind === 'explore' ? Math.min(list.length - 1, Math.max(pool.quota || 1, 3)) : 0
    const item = pickFrom(list, cursor, { startAt, kind, clusterId, applyAvoid: kind === 'explore' })
    if (!item) return false
    const spec = specOverride || {
      kind: kindLabel,
      clusterId: clusterId === 'session' ? 'session' : clusterId,
      bucket: kindLabel === 'core' && clusterId !== 'session' ? 'core' : kindLabel,
      armKey: armKeyFor({
        clusterId: clusterId === 'session' ? 'session' : clusterId,
        bucket: clusterId === 'session' ? 'session' : kindLabel,
        source: 'catalog',
      }),
    }
    take(item, spec)
    return true
  }

  for (const spec of plan.ordered) {
    if (picked.length >= lim) break
    if (spec.kind === 'session') {
      if (!takeFromPool('session', 'core', spec)) {
        // Сессии не хватило — берём ядро сильнейшего кластера.
        for (const c of prepared) {
          if (takeFromPool(c.id, 'core')) break
        }
      }
      continue
    }
    if (!takeFromPool(spec.clusterId, spec.kind === 'explore' ? 'explore' : 'core', spec)) {
      // Exploration конкретного кластера кончился — берём широкий слой
      // следующего по весу направления (или его ядро).
      let done = false
      for (const c of prepared) {
        if (takeFromPool(c.id, spec.kind === 'explore' ? 'explore' : 'core')) { done = true; break }
      }
      if (!done) {
        for (const c of prepared) if (takeFromPool(c.id, 'core')) break
      }
    }
  }

  // Добивка, если план не заполнился: ядро всех кластеров, затем их широкий слой.
  if (picked.length < lim) {
    for (const c of prepared) {
      while (picked.length < lim && takeFromPool(c.id, 'core')) { /* добивка ядра */ }
    }
  }
  if (picked.length < lim) {
    for (const c of prepared) {
      const pool = pools.get(c.id)
      if (pool && !pool.broad.length) {
        const sim = clusterSims.get(c.id)
        pool.broad = run(c.vec, { tasteGuard: false, minSimilarity: null }).filter((item) => {
          const mi = idIndex.get(Number(item.id))
          return sim && mi != null && sim(mi) >= 0.2
        })
      }
      while (picked.length < lim && takeFromPool(c.id, 'explore', {
        kind: 'explore', clusterId: c.id, bucket: 'explore',
        armKey: armKeyFor({ clusterId: c.id, bucket: 'explore', source: 'catalog' }),
      })) { /* добивка широкого слоя */ }
    }
  }

  return {
    // Первые три слота — ядро разных направлений. Помечаем их как открытие,
    // чтобы локальная подмешка (keep = openingSize) не считала всю политическую
    // волну «открытием» и не отключалась целиком.
    rows: picked.slice(0, lim).map((row, index) => (index < 3 ? { ...row, closeOpening: true } : row)),
    tasteWindows,
    summary: {
      v: POLICY_VERSION,
      clusters: prepared.map((c) => ({ id: c.id, share: c.share, evidence: c.evidence, artists: c.topArtists, isNew: c.isNew })),
      plan: {
        nCore: plan.nCore,
        nSession: plan.nSession,
        nExplore: plan.nExplore,
        exploreShare: plan.exploreShare,
        quotas: plan.quotas,
        ordered: plan.ordered.map((s) => ({ kind: s.kind, clusterId: s.clusterId, bucket: s.bucket, armKey: s.armKey })),
      },
      session: session && session.vec
        ? { active: Boolean(session.active), weight: session.weight, coherence: session.coherence, accepted: session.accepted, quickSkips: session.quickSkips, steered: Boolean(session.steered) }
        : null,
      filled: picked.length,
    },
  }
}
