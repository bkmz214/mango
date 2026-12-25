// tools/station-eval.mjs — стенд для станций: число вместо «на слух».
//
// Зачем. Станции правились на слух, и это видно в истории: `skip` у «Для
// работы» подбирали, чтобы не совпадало со «Сном»; `strength: 3` у «Вечеринки»
// — чтобы не набирался хардтекк. Каждая правка проверялась ушами и разговорами.
// Стенд даёт ЧИСЛО: правишь — число растёт или падает, а не «кажется, лучше».
//
// Что меряем (по каждой станции, топ-60 выдачи):
//
//   inBand       — доля треков в целевом темповом окне. Это не то же самое,
//                  что фильтр в коде: судья считает окно САМ, с нижней
//                  границей без октавного свёртывания. Иначе он повторил бы
//                  ошибку фильтра и «подтвердил» её.
//   calmLeak     — сколько треков попало в станцию ТОЛЬКО через октавное
//                  свёртывание (60 BPM как 120 при цели 150). Именно эта
//                  величина объясняет «в тренировке попадалась спокойная».
//   p10Bpm       — десятый процентиль абсолютного BPM. Ловит подмену, которую
//                  среднее прячет: половина быстрых не спасает, если низ
//                  выдачи — колыбельные.
//   jaccard      — пересечение с каждой другой станцией. «Сон» и «Работа» не
//                  должны быть копией.
//   offGenre     — доля вне жанрового пула станции. Показывает, как часто
//                  жанровый фильтр снимается и решает только ось.
//   noTempo      — доля без замера темпа. Неизвестность не должна быть
//                  большинством.
//
// Ограничение, названное честно: судья не воспроизводит ось энергии и
// память станции один в один. Он строит профиль из истории так же, как
// `wave-eval`, и подаёт те же параметры в `rankCatalog`. Это проверка
// отбора, а не рендеринга.
//
// Запуск:
//   node tools/station-eval.mjs                     все станции, человекочитаемо
//   node tools/station-eval.mjs --json              машинный вывод
//   node tools/station-eval.mjs --now 2026-12-11    зафиксировать время
//   node tools/station-eval.mjs --top 60            размер выдачи на станцию
// Код возврата 1 — хотя бы один порог нарушен.

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { openCatalog, listWithVectors } from './catalog.mjs'
import { matrixFor, centerVector } from './vector-cache.mjs'
import { buildProfile, rankCatalog, TEMPO_FILTER_BPM } from './wave-catalog.mjs'
import { activityPool, sleepPool } from './station-selection.mjs'
import { calmAxis, heavyAxis, negateAxis, orthogonalAxis, rankedByEnergy, rankedByAxis } from './energy-axis.mjs'
import { ACTIVITIES, tempoBand } from './stations-spec.mjs'
import { trackKey } from './rank.mjs'
import { parseEvalNow } from './wave-eval.mjs'

// --- пороги приёмки -------------------------------------------------------
// Менять только вместе с CONSTRAINTS.md: порог, понижённый молча, — это
// способ «пройти» тест, ничего не починив.
export const LIMITS = {
  /** Доля в целевом темповом окне у станций с темпом. */
  inBand: 0.95,
  /** Утечка через октавное свёртывание — только для станций с темпом. */
  calmLeak: 0.05,
  /** Абсолютный BPM: нижний процентиль. Считается от target * 0.73. */
  p10Factor: 0.73,
  /** Пересечение двух станций по топ-60. */
  jaccard: 0.35,
  /** Доля вне жанрового пула (жанровый фильтр снимается у узких пулов). */
  offGenre: 0.4,
  /** Доля без замера темпа. */
  noTempo: 0.05,
  /**
   * Перекос жанров: доля самого частого жанра в выдаче станции.
   *
   * Замер 2026-12-11, из-за которого метрика появилась: в «Для тренировки»
   * Electronic давал 22 трека из 34, хотя он и был свалочным жанром каталога.
   * Порог 0.6: если шесть из десяти треков — один жанр, станция перестала
   * быть станцией и стала «ещё немного этого жанра».
   */
  topGenreShare: 0.6,
  /**
   * Доля ядра жанров (`core`) в выдаче станции, у которой ядро задано.
   *
   * Ниже 0.3 приоритет не работает: ядро должно быть видно, а не тонуть
   * в добивке. Верхней границы нет — это не квота, а проверка, что приоритет
   * вообще включён.
   */
  coreShare: 0.3,
}

const norm = (s) => String(s == null ? '' : s).toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/g, ' ').trim()

/** Карта темпов из data/tempo.json: {'artist|title': bpm}. */
export function readTempo(file) {
  const out = new Map()
  let raw
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return out
  }
  for (const [key, v] of Object.entries((raw && raw.tracks) || {})) {
    const bpm = Number(v && v.bpm)
    if (!(bpm > 0)) continue
    if (key.startsWith('cat:')) {
      const num = Number(key.slice(4))
      if (Number.isFinite(num)) out.set(num, bpm)
    } else if (key.includes('|')) {
      out.set(key, bpm)
    }
  }
  return out
}

/** BPM трека по переносимому ключу, затем по id — как в сервере. */
export function bpmOf(tempo, row) {
  if (!row) return 0
  const byKey = tempo.get(trackKey(row.artist, row.title))
  if (byKey > 0) return byKey
  const byId = tempo.get(Number(row.id))
  return byId > 0 ? byId : 0
}

/**
 * Приговор судьи по темпу — независимо от фильтра в коде.
 *
 * Три исхода:
 *   'ok'    — в окне по любой октаве, и абсолютный BPM не ниже нижней границы;
 *   'calm'  — попадает ТОЛЬКО удвоением (60 → 120 при цели 150). Это и есть
 *             спокойный трек в станции для тренировки;
 *   'out'   — не попадает вовсе;
 *   'unknown' — темпа нет.
 */
export function judgeTempo(bpm, band) {
  if (!(bpm > 0)) return 'unknown'
  if (!band) return 'ok'
  let best = Infinity
  for (const k of [0.5, 1, 2]) {
    const d = Math.abs(bpm * k - band.target)
    if (d < best) best = d
  }
  if (best > band.tolerance) return 'out'
  // В окне — но каким путём? Если сам BPM ниже нижней границы, значит
  // сработало удвоение: трек медленный, а формально «попал».
  if (bpm < band.minBpm) return 'calm'
  return 'ok'
}

/** Пересечение двух множеств id. */
export function jaccard(a, b) {
  if (!a.length || !b.length) return 0
  const sa = new Set(a)
  let inter = 0
  for (const x of b) if (sa.has(x)) inter += 1
  return inter / (a.length + b.length - inter)
}

/**
 * Ось станции по её названию — та же логика, что в hub-server.
 * @returns {Float32Array|null}
 */
export function axisFor(kind, m) {
  if (!kind) return null
  try {
    if (kind === 'calm') return calmAxis(m)
    if (kind === 'loud') return negateAxis(calmAxis(m))
    if (kind === 'heavy') return heavyAxis(m)
    if (kind === 'party') return orthogonalAxis(negateAxis(calmAxis(m)), heavyAxis(m), { strength: 3 })
  } catch { return null }
  return null
}

/**
 * Треки станции: те же параметры, что подаёт сервер в catalogWave.
 * @returns {{id:string, name:string, rows:object[], tempo:number, genres:string[], axis:string|null}[]}
 */
export function buildStations(db, { profile, tempo, top = 60, limit = 0 } = {}) {
  const genresHave = new Set(
    db.prepare("SELECT DISTINCT genre FROM tracks WHERE genre IS NOT NULL AND genre <> ''").all()
      .map((r) => String(r.genre).toLowerCase()),
  )
  let m = null
  try { m = matrixFor(db) } catch { m = null }
  const byId = new Map(m?.meta.map(t => [t.id,t.genre]) || [])
  const out = []
  for (const a of ACTIVITIES) {
    const genres = a.genres.filter((g) => genresHave.has(g.toLowerCase()))
    if (!genres.length) continue
    const axisVec = m ? axisFor(a.axis || null, m) : null
    // Hub сохраняет жанровый фильтр даже при небольшом числе кандидатов.
    let skipIds = null
    const skipN = Number(a.skip) || 0
    if (axisVec && skipN > 0 && m) {
      try {
        const edge = (a.axis === 'calm')
          ? rankedByEnergy(m, calmAxis(m), { direction: 'calm', limit: skipN })
          : rankedByAxis(m, axisVec, { limit: skipN })
        skipIds = new Set(edge.map((x) => m.ids[x.i]))
      } catch { skipIds = null }
    }
    const band = tempoBand(a)
    const tempoMults = band ? new Map(tempo) : null
    if (tempoMults) tempoMults.target = band.target
    // Осевая станция ранжируется ОСЬЮ, а не историей: в сервере это
    // `seedVec: axisVec, seedCentered: true`. Стенд обязан повторять этот
    // выбор, иначе все осевые станции меряются общим вкусом и выглядят
    // копией друг друга (первый прогон: «Сон» и «Спокойное» совпали на 100 %).
    const rankProfile = axisVec ? { vec: axisVec, evidence: 1, topArtists: [] } : profile
    let rows = []
    try {
      rows = rankCatalog(db, {
        profile: rankProfile,
        limit: Math.max(2 * top, top + (skipIds ? skipIds.size : 0)),
        genres,
        seedCentered: Boolean(axisVec),
        excludeIds: skipIds || new Set(),
        tempoMults,
        tempoRange: band ? TEMPO_FILTER_BPM : 0,
        // Та же абсолютная граница, что у сервера: стенд обязан подавать
        // ровно те параметры, иначе он меряет не то, что видит человек.
        tempoMinBpm: band ? band.minBpm : 0,
        coreGenres: a.core || null,
        reasonWhenEmpty: 'станция',
      }) || []
    } catch (e) {
      rows = []
    }
    const bpm = t => bpmOf(tempo,t)
    rows = activityPool(rows.map(t => ({ ...t, genre: byId.get(t.id) })), genres, bpm)
    if (a.name === 'Для сна') {
      const eligible = sleepPool(rows, bpm)
      const ids = new Set(eligible.map(t => t.id))
      rows = eligible.concat(sleepPool(m?.meta || [], bpm).filter(t => !ids.has(t.id)))
    }
    out.push({
      id: 'activity:' + a.name,
      name: a.name,
      rows: rows.slice(0, top),
      tempo: band ? band.target : 0,
      genres,
      axis: a.axis || null,
      core: a.core || null,
      genreFilter: true,
    })
  }
  return out
}

/**
 * Замер одной станции.
 *
 * Жанр берётся из карты `genreOf(id)`, а не из строки выдачи: ранжированный
 * путь `rankCatalog` отдаёт объект с другим набором полей, и `row.genre` там
 * отсутствует (замер: без профиля поле есть, с профилем — null). Считать по
 * строке значило бы мерить форму проекции, а не отбор.
 */
export function measureStation(st, tempo, { genreOf }) {
  const band = st.tempo ? { target: st.tempo, tolerance: TEMPO_FILTER_BPM, minBpm: Math.round(st.tempo * LIMITS.p10Factor) } : null
  const counts = { ok: 0, calm: 0, out: 0, unknown: 0 }
  const bpms = []
  let offGenre = 0
  // Перекос жанров и доля ядра: без этих двух чисел приоритет `core`
  // невозможно проверить — он виден только в распределении.
  const byGenre = new Map()
  let coreHit = 0
  let coreKnown = 0
  const core = (st.core || []).map((g) => String(g).toLowerCase())
  for (const r of st.rows) {
    const bpm = bpmOf(tempo, r)
    const v = judgeTempo(bpm, band)
    counts[v] += 1
    if (bpm > 0) bpms.push(bpm)
    const g = String(genreOf(r.id) || '').toLowerCase()
    const inside = g && st.genres.some((want) => {
      const w = String(want).toLowerCase()
      return g === w || g.includes(w) || w.includes(g)
    })
    if (!inside) offGenre += 1
    if (g) byGenre.set(g, (byGenre.get(g) || 0) + 1)
    if (core.length) {
      coreKnown += 1
      if (core.some((w) => g === w || g.includes(w) || w.includes(g))) coreHit += 1
    }
  }
  const n = st.rows.length || 1
  bpms.sort((a, b) => a - b)
  const genreTop = [...byGenre.entries()].sort((a, b) => b[1] - a[1])[0] || null
  return {
    id: st.id,
    name: st.name,
    n: st.rows.length,
    tempo: st.tempo || null,
    axis: st.axis,
    core: core.length ? core : null,
    inBand: band ? (counts.ok / n) : null,
    calmLeak: band ? (counts.calm / n) : null,
    p10Bpm: bpms.length ? bpms[Math.floor(bpms.length * 0.1)] : null,
    medianBpm: bpms.length ? bpms[Math.floor(bpms.length * 0.5)] : null,
    offGenre: offGenre / n,
    noTempo: counts.unknown / n,
    topGenre: genreTop ? genreTop[0] : null,
    topGenreShare: genreTop ? genreTop[1] / n : 0,
    coreShare: coreKnown ? coreHit / coreKnown : null,
    genres: [...byGenre.entries()].sort((a, b) => b[1] - a[1]).map(([g, c]) => g + ' ' + c),
    genreFilter: Boolean(st.genreFilter),
    ids: st.rows.map((r) => r.id),
    counts,
  }
}

/** Полный прогон: станции + метрики + пересечения + нарушения порогов. */
export function evaluate(db, events, { now = Date.now(), tempo = new Map(), top = 60, libVectors = null, seedVectors = null } = {}) {
  let profile = null
  try {
    profile = buildProfile(db, events, { libVectors, seedVectors, now })
  } catch { profile = null }
  const stations = buildStations(db, { profile, tempo, top })
  // Жанр по id: строки выдачи не всегда несут это поле (см. measureStation).
  const genreById = new Map()
  try {
    for (const r of db.prepare('SELECT id, genre FROM tracks').all()) genreById.set(r.id, r.genre)
  } catch { /* каталог без жанров — метрика offGenre станет 100 %, и это видно */ }
  const genreOf = (id) => genreById.get(id) || ''
  const rows = stations.map((st) => measureStation(st, tempo, { genreOf }))
  // Пересечения: худшая пара по каждой станции.
  for (const r of rows) {
    let worst = null
    for (const o of rows) {
      if (o.id === r.id) continue
      const j = jaccard(r.ids, o.ids)
      if (!worst || j > worst.j) worst = { name: o.name, j }
    }
    r.maxJaccard = worst ? worst.j : 0
    r.maxJaccardWith = worst ? worst.name : null
  }
  const fails = []
  for (const r of rows) {
    if (!r.n) fails.push(`${r.name}: нет подходящих треков в каталоге`)
    const band = r.tempo ? { target: r.tempo } : null
    if (r.inBand !== null && r.inBand < LIMITS.inBand) {
      fails.push(`${r.name}: в темповом окне ${(r.inBand * 100).toFixed(0)} % < ${(LIMITS.inBand * 100).toFixed(0)} %`)
    }
    if (r.calmLeak !== null && r.calmLeak > LIMITS.calmLeak) {
      fails.push(`${r.name}: спокойных через октаву ${(r.calmLeak * 100).toFixed(0)} % > ${(LIMITS.calmLeak * 100).toFixed(0)} %`)
    }
    if (r.p10Bpm !== null && band) {
      const floor = Math.round(band.target * LIMITS.p10Factor)
      if (r.p10Bpm < floor) fails.push(`${r.name}: p10 темпа ${r.p10Bpm.toFixed(0)} < ${floor} BPM`)
    }
    if (r.offGenre > LIMITS.offGenre && r.genreFilter) {
      fails.push(`${r.name}: вне жанрового пула ${(r.offGenre * 100).toFixed(0)} % > ${(LIMITS.offGenre * 100).toFixed(0)} %`)
    }
    if (r.noTempo > LIMITS.noTempo) {
      fails.push(`${r.name}: без темпа ${(r.noTempo * 100).toFixed(0)} % > ${(LIMITS.noTempo * 100).toFixed(0)} %`)
    }
    if (r.maxJaccard > LIMITS.jaccard) {
      fails.push(`${r.name}: пересечение с «${r.maxJaccardWith}» ${(r.maxJaccard * 100).toFixed(0)} % > ${(LIMITS.jaccard * 100).toFixed(0)} %`)
    }
    // Перекос: станцию съел жанр, которого в её замысле нет.
    //
    // «Тяжёлое» из одного Hardcore — это правильно, а не перекос: ядро
    // станции и есть хардкор. Поэтому метрика срабатывает только когда
    // верхний жанр НЕ входит в ядро. У станций без ядра проверять нечего:
    // их состав задан осью или замыслом, а не списком жанров.
    const topIsCore = r.core && r.core.some((w) => {
      const t = String(r.topGenre || '')
      return t === w || t.includes(w) || w.includes(t)
    })
    if (r.genreFilter && r.core && !topIsCore && r.topGenreShare > LIMITS.topGenreShare) {
      fails.push(`${r.name}: жанр «${r.topGenre}» (не из ядра) занял ${(r.topGenreShare * 100).toFixed(0)} % > ${(LIMITS.topGenreShare * 100).toFixed(0)} %`)
    }
    if (r.coreShare !== null && r.coreShare < LIMITS.coreShare) {
      fails.push(`${r.name}: ядро жанров дало ${(r.coreShare * 100).toFixed(0)} % < ${(LIMITS.coreShare * 100).toFixed(0)} %`)
    }
  }
  return { stations: rows, fails, ok: fails.length === 0, top, limits: LIMITS, at: new Date(now).toISOString() }
}

/** Человекочитаемая сводка. */
export function report(r) {
  const lines = []
  const pad = (s, n) => String(s).padEnd(n)
  lines.push(pad('станция', 16) + pad('n', 5) + pad('в окне', 9) + pad('спокойн.', 10) + pad('p10 BPM', 9) + pad('медиана', 9) + pad('вне жанра', 11) + pad('без темпа', 10) + pad('топ-жанр', 10) + pad('ядро', 7) + 'пересеч.')
  for (const s of r.stations) {
    const pct = (x) => (x === null ? '—' : (x * 100).toFixed(0) + ' %')
    lines.push(
      pad(s.name, 16) + pad(s.n, 5) + pad(pct(s.inBand), 9) + pad(pct(s.calmLeak), 10)
      + pad(s.p10Bpm === null ? '—' : s.p10Bpm.toFixed(0), 9)
      + pad(s.medianBpm === null ? '—' : s.medianBpm.toFixed(0), 9)
      + pad(pct(s.offGenre), 11) + pad(pct(s.noTempo), 10)
      + pad(pct(s.topGenreShare), 10) + pad(pct(s.coreShare), 7)
      + (s.maxJaccardWith ? (s.maxJaccard * 100).toFixed(0) + ' % с «' + s.maxJaccardWith + '»' : '—'),
    )
  }
  // Распределение жанров — под таблицей: без него непонятно, чем именно
  // станция набита, а «топ-жанр 60 %» этого не показывает.
  lines.push('')
  for (const s of r.stations) {
    if (s.genres && s.genres.length) lines.push('  ' + pad(s.name, 16) + s.genres.join(', '))
  }
  lines.push('')
  if (r.ok) lines.push('вердикт: все станции в допуске')
  else {
    lines.push('вердикт: нарушено ' + r.fails.length)
    for (const f of r.fails) lines.push('  ✗ ' + f)
  }
  return lines.join('\n')
}

// --- CLI ------------------------------------------------------------------
if (process.argv[1] && process.argv[1].endsWith('station-eval.mjs')) {
  const arg = (name, def) => {
    const i = process.argv.indexOf('--' + name)
    return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : def
  }
  const dbPath = arg('db', 'data/catalog.db')
  const eventsPath = arg('events', 'data/listen.json')
  const tempoPath = arg('tempo', 'data/tempo.json')
  const top = Number(arg('top', '60')) || 60
  const nowRaw = arg('now', '')
  const now = nowRaw ? parseEvalNow(nowRaw) : Date.now()
  const readJson = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')) } catch { return null } }
  const raw = readJson(eventsPath)
  const events = Array.isArray(raw) ? raw : ((raw && raw.events) || [])
  const db = openCatalog(dbPath)
  const tempo = readTempo(tempoPath)
  const r = evaluate(db, events, {
    now: Number.isFinite(now) ? now : Date.now(),
    tempo,
    top,
    libVectors: readJson(arg('lib', 'data/library-vectors.json')),
    seedVectors: readJson(arg('seed', 'data/seed-vectors.json')),
  })
  if (process.argv.includes('--json')) {
    const slim = { ...r, stations: r.stations.map(({ ids, ...rest }) => rest) }
    console.log(JSON.stringify(slim, null, 2))
  } else {
    console.log(report(r))
  }
  process.exit(r.ok ? 0 : 1)
}
