#!/usr/bin/env node
/**
 * tools/wave-benchmark.mjs — офлайн-сравнение персональной волны до/после Wave 2.0
 * на реальном журнале прослушиваний (копия live-данных).
 *
 * Меряет три вещи:
 *   1. Ранжирование будущих позитивов (лайк/дослушивание >= 50%) — temporal
 *      out-of-time: профиль строится только по событиям ДО целевого.
 *      Метрики: hit@24, MRR, медианный ранг, lift к случайному.
 *   2. Избегание быстрых скипов: цель — трек, который человек сразу пролистал
 *      (<15%). Чем реже он попадает в топ-24, тем лучше.
 *   3. Форма выдачи: уникальные артисты, внутрисписочный косинус (ниже —
 *      разнообразнее), покрытие направлений (энтропия), пересечение двух
 *      запросов с разными солями (стабильность vs разнообразие).
 *
 * Baseline — текущий путь: buildProfile + buildProfiles (k-means k<=8, merge 0.97)
 * + sessionState/blendSession + rankCatalog. Новый путь — Wave 2.0:
 * buildProfiles (k<=5, merge 0.9) + policySession + rankPolicyWave (квоты
 * кластеров/сессии/исследования + Thompson).
 *
 * Запуск: node tools/wave-benchmark.mjs <data-dir> [--json <out>] [--md <out>]
 * Ничего не пишет в live-данные; читает только переданную копию.
 */
import fs from 'node:fs'
import path from 'node:path'
import { openCatalog, normalizeKey } from './catalog.mjs'
import { buildProfile, buildProfiles, policySessionRows, sessionRows, rankCatalog } from './wave-catalog.mjs'
import { sessionEvents, sessionState, blendSession } from './session-context.mjs'
import { policySession, rankPolicyWave, stableClusters } from './wave-policy.mjs'
import { trackKey, playedRatio, skipPenalties, artistFatigue, feedbackEvents } from './rank.mjs'
import { heardIdsFromEvents } from './wave-exclude.mjs'
import { matrixFor, centerVector, profileCosine, cosinePair } from './vector-cache.mjs'

const LIMIT = 24
const NOVELTY = 0.3
const TUNED = { maxProfiles: 5, minShare: 0.06, mergeCos: 0.9 }

function parseArgs(argv) {
  const out = { dataDir: '', json: '', md: '' }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    if (a === '--json') out.json = argv[++i] || ''
    else if (a === '--md') out.md = argv[++i] || ''
    else if (!out.dataDir) out.dataDir = a
  }
  return out
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return fallback }
}

function median(arr) {
  if (!arr.length) return null
  const s = arr.slice().sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : Math.round(((s[m - 1] + s[m]) / 2) * 10) / 10
}

function entropy(counts) {
  const total = counts.reduce((a, b) => a + b, 0)
  if (!total) return 0
  let h = 0
  for (const c of counts) {
    if (!c) continue
    const p = c / total
    h -= p * Math.log2(p)
  }
  return Math.round(h * 1000) / 1000
}

export async function runBenchmark(dataDir, log = () => {}) {
  const catFile = fs.existsSync(path.join(dataDir, 'catalog.db'))
    ? path.join(dataDir, 'catalog.db')
    : path.join(dataDir, 'catalog-seed.db')
  if (!fs.existsSync(catFile)) throw new Error('каталог не найден: ' + catFile)
  const db = openCatalog(catFile)
  const libVectors = readJson(path.join(dataDir, 'library-vectors.json'), null)
  const seedVectors = readJson(path.join(dataDir, 'seed-vectors.json'), null)
  const rawEvents = readJson(path.join(dataDir, 'listen.json'), { events: [] }).events || []
  const clean = rawEvents
    .map((e, i) => ({ e, i }))
    .filter(({ e }) => e && !e.preview && !e.technical)
    .sort((a, b) => (Number(a.e.ts) || 0) - (Number(b.e.ts) || 0) || a.i - b.i)
    .map(({ e }) => e)
  const matrix = matrixFor(db)
  const idIndex = new Map(matrix.meta.map((r, i) => [Number(r.id), i]))
  const keyToId = new Map()
  for (const row of matrix.meta) keyToId.set(normalizeKey(row.artist, row.title), Number(row.id))
  const resolveId = (ev) => {
    if (!ev) return 0
    const n = Number(ev.catalogId)
    if (Number.isFinite(n) && n > 0) return n
    const key = String(ev.key || '')
    if (key.startsWith('cat:')) return Number(key.slice(4)) || 0
    return keyToId.get(normalizeKey(ev.artist, ev.title)) || 0
  }
  const opts = { libVectors, seedVectors }
  const tStart = Date.now()

  const makeCommon = (train, now) => {
    const feedback = feedbackEvents(train, now, false)
    return {
      excludeIds: new Set(),
      perArtist: 2,
      artistTuning: new Map(),
      tasteFilter: null,
      artistCooldown: null,
      skipPenalties: skipPenalties(train, now, {}, feedback),
      artistFatigue: artistFatigue(train, now, feedback),
    }
  }
  const oldQueue = (train, now, extra = {}) => {
    const profileBase = buildProfile(db, train, { ...opts, now })
    const built = buildProfiles(db, train, { ...opts, now })
    let profiles = built.profiles && built.profiles.length > 1 ? built.profiles : null
    let profile = profileBase
    const sesEvents = sessionEvents(train, now)
    let ses = null
    if (sesEvents.length) {
      const rows = sessionRows(db, sesEvents, { ...opts, now })
      ses = sessionState(rows, now)
      if (ses && ses.vec && ses.weight > 0) {
        profile = blendSession(profile, ses)
        if (profiles) {
          profiles = profiles.map((p) => {
            const b = blendSession(p, ses)
            return b && b.vec ? { ...p, vec: b.vec } : p
          })
        }
      }
    }
    return rankCatalog(db, {
      ...makeCommon(train, now), ...extra,
      profile, profiles, prior: null, tasteGuard: true,
      closeStart: extra.closeStart ?? 3, limit: LIMIT, visible: LIMIT,
      novelty: NOVELTY, salt: 17, playlistBonus: null, trends: null, trendBoost: 0, affinity: null,
    }).slice(0, LIMIT)
  }
  const newQueue = (train, now, extra = {}) => {
    const built = buildProfiles(db, train, { ...opts, now, ...TUNED })
    const clusters = built.profiles || []
    let ps = null
    const sesEvents = sessionEvents(train, now)
    if (sesEvents.length) {
      const rows = policySessionRows(db, sesEvents, { ...opts, now })
      const likedKeys = new Set(train.filter((e) => e.type === 'like' && !e.preview && !e.technical).map((e) => trackKey(e.artist, e.title)))
      ps = policySession(rows, { now, likedKeys })
    }
    let avoidVec = ps && ps.avoidVec ? ps.avoidVec : null
    if (!avoidVec) {
      try {
        const liked = new Set(train.filter((e) => e.type === 'like').map((e) => trackKey(e.artist, e.title)))
        const skips = train.filter((e) => {
          if (e.type !== 'skip' || e.preview || e.technical) return false
          if (now - (Number(e.ts) || now) > 21 * 86400000) return false
          if (liked.has(trackKey(e.artist, e.title))) return false
          const r = playedRatio(e)
          return r != null && r < 0.2
        })
        if (skips.length >= 2) {
          const p = buildProfile(db, skips.map((e) => ({ ...e, type: 'like' })), { ...opts, now })
          if (p && p.vec) avoidVec = p.vec
        }
      } catch { avoidVec = null }
    }
    const state = { arms: {}, clusters: [], nextClusterId: 1 }
    const res = rankPolicyWave({
      db, clusters, session: ps, avoidVec, state,
      baseOptions: { ...makeCommon(train, now), ...extra, profile: null, profiles: null, prior: null },
      salt: 17, novelty: NOVELTY, limit: LIMIT, now,
    })
    return { rows: res.rows.slice(0, LIMIT), policy: res.summary, state }
  }

  // ── 1. Out-of-time позитивы ──────────────────────────────────────────────
  log('1/3 temporal positives…')
  const positives = []
  for (const ev of clean) {
    const isPos = ev.type === 'like' || (ev.type === 'finish' && (playedRatio(ev) ?? 1) >= 0.5)
    if (!isPos) continue
    const targetId = resolveId(ev)
    if (!targetId || !idIndex.has(targetId)) continue
    const train = clean.filter((e) => Number(e.ts) < Number(ev.ts))
    if (train.length < 6) continue
    positives.push({ ev, targetId, train, now: Number(ev.ts) })
  }
  const posOld = { hits: 0, ranks: [], hits10: 0 }
  const posNew = { hits: 0, ranks: [], hits10: 0 }
  const posRows = []
  for (const p of positives) {
    const oldRows = oldQueue(p.train, p.now)
    const newRows = newQueue(p.train, p.now).rows
    const rankOf = (rows) => {
      const i = rows.findIndex((r) => Number(r.id) === p.targetId)
      return i < 0 ? 0 : i + 1
    }
    const ro = rankOf(oldRows)
    const rn = rankOf(newRows)
    if (ro) { posOld.hits++; posOld.ranks.push(ro); if (ro <= 10) posOld.hits10++ }
    if (rn) { posNew.hits++; posNew.ranks.push(rn); if (rn <= 10) posNew.hits10++ }
    posRows.push({
      at: new Date(p.now).toISOString().slice(11, 19),
      artist: p.ev.artist, title: p.ev.title,
      oldRank: ro || null, newRank: rn || null,
    })
  }
  const catalogSize = matrix.count
  const chance = LIMIT / Math.max(1, catalogSize)
  const summarizeHits = (r) => ({
    n: positives.length,
    hit24: r.hits,
    hit24Rate: positives.length ? Math.round((r.hits / positives.length) * 1000) / 10 : null,
    hit10: r.hits10,
    mrr24: positives.length ? Math.round(r.ranks.reduce((s, x) => s + 1 / x, 0) / positives.length * 1000) / 1000 : 0,
    medianRank: median(r.ranks),
    lift: r.hits ? Math.round((r.hits / positives.length) / chance * 10) / 10 : 0,
  })

  // ── 2. Быстрые скипы ────────────────────────────────────────────────────
  log('2/3 quick-skip targets…')
  const quickTargets = []
  for (let idx = 0; idx < clean.length; idx += 1) {
    const ev = clean[idx]
    if (ev.type !== 'skip' || ev.preview || ev.technical) continue
    const ratio = playedRatio(ev)
    if (ratio == null || ratio >= 0.15) continue
    const targetId = resolveId(ev)
    if (!targetId || !idIndex.has(targetId)) continue
    // Отсекаем старт этого же проигрывания, чтобы модель не «угадывала» уже начатый трек.
    const key = trackKey(ev.artist, ev.title)
    let startTs = Number(ev.ts) || 0
    for (let j = idx - 1; j >= 0; j -= 1) {
      const x = clean[j]
      if (Number(x.ts) < startTs - 2 * 3600 * 1000) break
      if (x.type === 'start' && trackKey(x.artist, x.title) === key) { startTs = Number(x.ts) || startTs; break }
    }
    const train = clean.filter((e) => Number(e.ts) < startTs)
    if (train.length < 10) continue
    quickTargets.push({ ev, targetId, train, now: startTs })
  }
  // Чтобы прогон не был бесконечным на больших логах, но не терял репрезентативность:
  // при >60 целях берём равномерную сетку по времени.
  const maxQuick = 60
  const sampledQuick = quickTargets.length > maxQuick
    ? quickTargets.filter((_, i) => i % Math.ceil(quickTargets.length / maxQuick) === 0)
    : quickTargets
  const quickOld = { hits: 0, ranks: [] }
  const quickNew = { hits: 0, ranks: [] }
  for (const q of sampledQuick) {
    const oldRows = oldQueue(q.train, q.now)
    const newRows = newQueue(q.train, q.now).rows
    const rankOf = (rows) => {
      const i = rows.findIndex((r) => Number(r.id) === q.targetId)
      return i < 0 ? 0 : i + 1
    }
    const ro = rankOf(oldRows)
    const rn = rankOf(newRows)
    if (ro) { quickOld.hits++; quickOld.ranks.push(ro) }
    if (rn) { quickNew.hits++; quickNew.ranks.push(rn) }
  }
  const quickN = sampledQuick.length
  const summarizeQuick = (r) => ({
    n: quickN,
    badHits24: r.hits,
    badHitRate: quickN ? Math.round((r.hits / quickN) * 1000) / 10 : null,
    medianRankWhenHit: median(r.ranks),
  })

  // ── 3. Форма полной выдачи и разнообразие ───────────────────────────────
  log('3/3 full-wave shape…')
  const fullNow = (Number(clean[clean.length - 1]?.ts) || Date.now()) + 1000
  const heard = heardIdsFromEvents(clean, { now: fullNow, days: 14, resolveId })
  const oldFull = oldQueue(clean, fullNow, { excludeIds: heard, salt: 17 })
  const newFullRes = newQueue(clean, fullNow, { excludeIds: heard })
  const newFull = newFullRes.rows
  const oldFull99 = oldQueue(clean, fullNow, { excludeIds: heard, salt: 99 })
  // Для второго запроса нового пути меняем соль; state нужен тот же, чтобы
  // id кластеров и руки бандита были стабильны.
  const builtFull = buildProfiles(db, clean, { ...opts, now: fullNow, ...TUNED })
  const policySesFull = (() => {
    const sesEvents = sessionEvents(clean, fullNow)
    if (!sesEvents.length) return null
    const rows = policySessionRows(db, sesEvents, { ...opts, now: fullNow })
    const likedKeys = new Set(clean.filter((e) => e.type === 'like').map((e) => trackKey(e.artist, e.title)))
    return policySession(rows, { now: fullNow, likedKeys })
  })()
  const stateFull = { arms: {}, clusters: [], nextClusterId: 1 }
  const newFull99 = rankPolicyWave({
    db, clusters: builtFull.profiles, session: policySesFull, state: stateFull,
    baseOptions: { ...makeCommon(clean, fullNow), excludeIds: heard, perArtist: 2, artistTuning: new Map(), prior: null },
    salt: 99, novelty: NOVELTY, limit: LIMIT, now: fullNow,
  }).rows.slice(0, LIMIT)

  const avgPairCos = (rows) => {
    const idx = rows.map((r) => idIndex.get(Number(r.id))).filter((i) => i != null)
    if (idx.length < 2) return null
    let sum = 0
    let n = 0
    for (let i = 0; i < idx.length; i += 1) {
      for (let j = i + 1; j < idx.length; j += 1) {
        sum += cosinePair(matrix, idx[i], idx[j])
        n += 1
      }
    }
    return Math.round((sum / n) * 1000) / 1000
  }
  const clusterOfRows = (rows, clusters) => {
    const centered = clusters.map((c) => {
      const v = centerVector(matrix, c.vec) || c.vec
      return { id: c.id, sim: profileCosine(matrix, v) }
    })
    const counts = new Map()
    for (const r of rows) {
      const idx = idIndex.get(Number(r.id))
      if (idx == null) continue
      let best = null
      let bestSim = -Infinity
      for (const c of centered) {
        const s = c.sim(idx)
        if (s > bestSim) { bestSim = s; best = c.id }
      }
      if (best) counts.set(best, (counts.get(best) || 0) + 1)
    }
    return counts
  }
  const shared = new Set(newFull.map((r) => Number(r.id))).size
  const shape = (rows, other, clusters) => {
    const counts = clusterOfRows(rows, clusters)
    const list = [...counts.values()]
    const ids = new Set(rows.map((r) => Number(r.id)))
    const overlap = other ? rows.filter((r) => new Set(other.map((x) => Number(x.id))).has(Number(r.id))).length : null
    return {
      uniqueTracks: ids.size,
      uniqueArtists: new Set(rows.map((r) => String(r.artist || '').toLowerCase())).size,
      avgPairCosine: avgPairCos(rows),
      clusterCounts: Object.fromEntries([...counts.entries()].sort((a, b) => b[1] - a[1])),
      clusterEntropy: entropy(list),
      clustersCovered: list.length,
      heardRepeats: rows.filter((r) => heard.has(Number(r.id))).length,
      overlapWithOtherSalt: overlap,
    }
  }
  const tunedClusters = stableClusters(builtFull.profiles, { clusters: [], nextClusterId: 1 }, fullNow)
  const shapeOld = shape(oldFull, oldFull99, tunedClusters)
  const shapeNew = shape(newFull, newFull99, tunedClusters)
  const result = {
    generatedAt: new Date().toISOString(),
    dataDir,
    catalogSize,
    cleanEvents: clean.length,
    rawEvents: rawEvents.length,
    clusters: {
      old: buildProfiles(db, clean, { ...opts, now: fullNow }).profiles.map((p) => ({ share: p.share, evidence: p.evidence })),
      new: tunedClusters.map((c) => ({ id: c.id, share: c.share, evidence: c.evidence })),
    },
    positives: { n: positives.length, old: summarizeHits(posOld), new: summarizeHits(posNew), details: posRows },
    quickSkips: { total: quickTargets.length, sampled: quickN, old: summarizeQuick(quickOld), new: summarizeQuick(quickNew) },
    shape: { old: shapeOld, new: shapeNew },
    policy: { plan: newFullRes.policy.plan, session: newFullRes.policy.session },
    elapsedMs: Date.now() - tStart,
  }
  db.close()
  return result
}

function pct(x) {
  return x == null ? '—' : `${x}%`
}

export function renderMarkdown(r) {
  const lines = []
  lines.push('# Wave 2.0 — бенчмарк до/после на реальном журнале')
  lines.push('')
  lines.push(`Дата: ${r.generatedAt} · каталог: ${r.catalogSize} треков · чистых событий: ${r.cleanEvents} · время прогона: ${(r.elapsedMs / 1000).toFixed(1)} с`)
  lines.push('')
  lines.push('## 1. Out-of-time позитивы (лайк / дослушивание ≥ 50%)')
  lines.push('')
  lines.push('Профиль строится только по событиям до целевого; цель — каталожный трек. heard-фильтр отключён у обоих путей, чтобы мерить именно ранжирование предпочтений.')
  lines.push('')
  lines.push('| Метрика | До (текущий путь) | После (Wave 2.0) |')
  lines.push('|---|---|---|')
  lines.push(`| Позитивов в оценке | ${r.positives.old.n} | ${r.positives.new.n} |`)
  lines.push(`| Hit@24 | ${r.positives.old.hit24}/${r.positives.old.n} (${pct(r.positives.old.hit24Rate)}) | ${r.positives.new.hit24}/${r.positives.new.n} (${pct(r.positives.new.hit24Rate)}) |`)
  lines.push(`| Hit@10 | ${r.positives.old.hit10}/${r.positives.old.n} | ${r.positives.new.hit10}/${r.positives.new.n} |`)
  lines.push(`| MRR@24 | ${r.positives.old.mrr24} | ${r.positives.new.mrr24} |`)
  lines.push(`| Медианный ранг попадания | ${r.positives.old.medianRank ?? '—'} | ${r.positives.new.medianRank ?? '—'} |`)
  lines.push(`| Lift к случайному | ${r.positives.old.lift}× | ${r.positives.new.lift}× |`)
  lines.push('')
  lines.push('| Время | Трек | До | После |')
  lines.push('|---|---|---|---|')
  for (const d of r.positives.details) lines.push(`| ${d.at} | ${d.artist} — ${d.title} | ${d.oldRank ?? '—'} | ${d.newRank ?? '—'} |`)
  lines.push('')
  lines.push('## 2. Быстрые скипы (<15% трека) как анти-цель')
  lines.push('')
  lines.push('Для каждого скипа профиль строится до старта этого трека; чем реже трек, который человек сразу пролистал, попадает в топ-24 — тем лучше.')
  lines.push('')
  lines.push('| Метрика | До | После |')
  lines.push('|---|---|---|')
  lines.push(`| Целей (всего / в выборке) | ${r.quickSkips.total} / ${r.quickSkips.sampled} | ${r.quickSkips.total} / ${r.quickSkips.sampled} |`)
  lines.push(`| Попаданий в топ-24 | ${r.quickSkips.old.badHits24}/${r.quickSkips.sampled} (${pct(r.quickSkips.old.badHitRate)}) | ${r.quickSkips.new.badHits24}/${r.quickSkips.sampled} (${pct(r.quickSkips.new.badHitRate)}) |`)
  lines.push(`| Медианный ранг при попадании | ${r.quickSkips.old.medianRankWhenHit ?? '—'} | ${r.quickSkips.new.medianRankWhenHit ?? '—'} |`)
  lines.push('')
  lines.push('## 3. Форма выдачи (полный профиль, top-24)')
  lines.push('')
  lines.push('| Метрика | До | После |')
  lines.push('|---|---|---|')
  lines.push(`| Уникальных треков | ${r.shape.old.uniqueTracks} | ${r.shape.new.uniqueTracks} |`)
  lines.push(`| Уникальных артистов | ${r.shape.old.uniqueArtists} | ${r.shape.new.uniqueArtists} |`)
  lines.push(`| Средний косинус внутри списка (ниже — разнообразнее) | ${r.shape.old.avgPairCosine} | ${r.shape.new.avgPairCosine} |`)
  lines.push(`| Покрыто направлений | ${r.shape.old.clustersCovered}/${r.clusters.new.length} | ${r.shape.new.clustersCovered}/${r.clusters.new.length} |`)
  lines.push(`| Энтропия направлений | ${r.shape.old.clusterEntropy} | ${r.shape.new.clusterEntropy} |`)
  lines.push(`| Повторы из heard-14д | ${r.shape.old.heardRepeats} | ${r.shape.new.heardRepeats} |`)
  lines.push(`| Пересечение двух запросов с разными солями (из 24) | ${r.shape.old.overlapWithOtherSalt} | ${r.shape.new.overlapWithOtherSalt} |`)
  lines.push('')
  lines.push('## План новой волны')
  lines.push('')
  lines.push(`- Кластеры: ${r.clusters.new.map((c) => `${c.id} ${(c.share * 100).toFixed(0)}%`).join(', ')}`)
  lines.push(`- Ядро/сессия/исследование: ${r.policy.plan.nCore}/${r.policy.plan.nSession}/${r.policy.plan.nExplore} (доля исследования ${Math.round(r.policy.plan.exploreShare * 100)}%)`)
  lines.push(`- Квоты: ${r.policy.plan.quotas.map((q) => `${q.id}:${q.count}`).join(', ')}`)
  lines.push('')
  lines.push('## Ограничения')
  lines.push('')
  lines.push('- Позитивов мало (реальный журнал владельца), поэтому hit@24 имеет широкую статистическую погрешность; важнее направление изменения и MRR/ранг.')
  lines.push('- Онлайн-добор и локальная подмешка в оффлайн-прогоне отключены: сравнивается каталожный слой.')
  lines.push('- Быстрые скипы — неоднозначный сигнал; анти-цель измеряет только «не показывать то, что человек уже пролистал через несколько секунд», а не вкус в целом.')
  lines.push('')
  return lines.join('\n')
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/').replace(/^\//, '')}` || process.argv[1]?.endsWith('wave-benchmark.mjs')) {
  const args = parseArgs(process.argv.slice(2))
  if (!args.dataDir) {
    console.error('Использование: node tools/wave-benchmark.mjs <data-dir> [--json out] [--md out]')
    process.exit(2)
  }
  runBenchmark(args.dataDir, (m) => console.error('[bench] ' + m)).then((r) => {
    const md = renderMarkdown(r)
    if (args.json) { fs.mkdirSync(path.dirname(args.json), { recursive: true }); fs.writeFileSync(args.json, JSON.stringify(r, null, 2)) }
    if (args.md) { fs.mkdirSync(path.dirname(args.md), { recursive: true }); fs.writeFileSync(args.md, md) }
    console.log(md)
  }).catch((e) => { console.error(e.stack || e); process.exit(1) })
}
