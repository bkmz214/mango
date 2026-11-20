import { normalizeKey, listWithVectors, getVector, openCatalog } from './catalog.mjs';
import { matrixFor, cosineAt, cosinePair } from './vector-cache.mjs'

const WEIGHTS = { finish: 1, like: 2, start: 0.15, skip: -0.5, dislike: -2 };
const DAY = 86400000;

export function cosine(a, b) {
  if (!a || !b) return 0;
  const n = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / Math.sqrt(na * nb);
}

function normalize(vec) {
  let n = 0;
  for (const v of vec) n += v * v;
  n = Math.sqrt(n);
  if (n === 0) return vec;
  for (let i = 0; i < vec.length; i += 1) vec[i] /= n;
  return vec;
}

/**
 * Профиль вкуса: взвешенная сумма векторов прослушанного, с затуханием по времени.
 * Прослушивание локального трека засчитывается, если такой же трек есть в каталоге
 * (совпадение по нормализованному artist+title).
 */
export function buildProfile(db, events, { decayDays = 21, now = Date.now(), libVectors = null } = {}) {
  const byKey = new Map();
  for (const row of listWithVectors(db)) byKey.set(normalizeKey(row.artist, row.title), row.vec);
  // Локальные треки (PC-загрузки, импорт из Яндекса) в каталог не попадают — их векторы
  // лежат в data/library-vectors.json, ключ — songId Navidrome. Ищем по songId, затем по artist+title.
  const libById = new Map();
  const libByKey = new Map();
  for (const [id, entry] of Object.entries(libVectors || {})) {
    if (!entry || !Array.isArray(entry.vec) || !entry.vec.length) continue;
    const v = Float32Array.from(entry.vec);
    libById.set(String(id), v);
    if (entry.artist && entry.title) libByKey.set(normalizeKey(entry.artist, entry.title), v);
  }

  let acc = null;
  let evidence = 0;
  const artists = new Map();

  for (const ev of events || []) {
    const type = ev.type || ev.kind;
    const weight = WEIGHTS[type];
    if (!weight) continue;
    const vec = ev.catalogId
      ? getVector(db, ev.catalogId)
      : byKey.get(normalizeKey(ev.artist, ev.title))
        || (ev.songId ? libById.get(String(ev.songId)) : null)
        || libByKey.get(normalizeKey(ev.artist, ev.title));
    if (!vec) continue;
    if (!acc) acc = new Float32Array(vec.length);
    if (vec.length !== acc.length) continue;
    const ageDays = Math.max(0, (now - (ev.ts || now)) / DAY);
    const decay = Math.exp(-ageDays / decayDays);
    if (type === 'dislike') artists.set(ev.artist, (artists.get(ev.artist) || 0) - 1);
    if (type === 'like') artists.set(ev.artist, (artists.get(ev.artist) || 0) + 1);
    for (let i = 0; i < acc.length; i += 1) acc[i] += vec[i] * weight * decay;
    evidence += Math.abs(weight) * decay;
  }

  const topArtists = [...artists.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name]) => name);
  return { vec: acc ? normalize(acc) : null, evidence: Math.round(evidence * 100) / 100, topArtists };
}

/** Радио от трека: вектор одного трека вместо профиля. */
export function profileFromSeed(db, trackId) {
  const vec = getVector(db, trackId);
  return vec ? { vec: normalize(Float32Array.from(vec)), evidence: 1, topArtists: [] } : null;
}

/**
 * Смешивание холодного профиля с поведением: чем больше evidence, тем выше доля поведения.
 * w = 1 - exp(-evidence / half): 5 прослушиваний ≈ 34%, 12 ≈ 63%, 30 ≈ 92%.
 */
export function blendProfiles(prior, live, { half = 12 } = {}) {
  if (!live || !live.vec) return prior || null;
  if (!prior || !prior.vec) return live;
  const w = 1 - Math.exp(-Math.max(0, live.evidence || 0) / half);
  const dim = prior.vec.length;
  const acc = new Float32Array(dim);
  for (let i = 0; i < dim; i += 1) acc[i] = prior.vec[i] * (1 - w) + (Number(live.vec[i]) || 0) * w;
  return {
    vec: normalize(acc),
    evidence: Math.round(((live.evidence || 0) + (prior.evidence || 0)) * 100) / 100,
    topArtists: live.topArtists || [],
    priorShare: Math.round((1 - w) * 100) / 100,
  };
}

/**
 * Ранжирование каталога: близость к профилю + штраф за похожесть на уже выбранное (MMR),
 * не больше perArtist треков на исполнителя.
 */
export function rankCatalog(db, { profile, limit = 20, perArtist = 2, excludeIds = new Set(), listenWindowDays = 14, reasonWhenEmpty = 'старт' }) {
  const profileVec = profile && profile.vec ? profile.vec : profile
  // Одна плоская матрица на каталог вместо чтения всех строк на каждый запрос:
  // раньше это давало 571 МБ RSS и 518 мс на 50k.
  const m = matrixFor(db)
  const n = m.count
  if (!n) return []

  if (!profile) {
    // Без профиля порядка нет: отдаём детерминированную выборку, а не «популярность»,
    // которой в каталоге на самом деле нет.
    return m.meta
      .map((row, i) => ({ row, h: (row.id * 2654435761) % 4294967296, i }))
      .sort((a, b) => a.h - b.h)
      .slice(0, limit)
      .map(({ row }) => ({ ...row, score: 0, reason: reasonWhenEmpty }))
  }

  const base = new Float32Array(n)
  const order = []
  for (let i = 0; i < n; i += 1) {
    if (excludeIds.has(m.ids[i])) { base[i] = Infinity; continue }
    base[i] = cosineAt(m, i, profileVec)
    order.push(i)
  }
  order.sort((a, b) => base[b] - base[a])

  // Предфильтр: MMR по всему каталогу — O(N · limit² · 512), на 50k это ~12 с (замер Фазы A).
  const shortlist = Math.max(limit * 25, 500)
  const pool = order.length > shortlist ? order.slice(0, shortlist) : order

  const chosen = []
  const artistCount = new Map()

  while (chosen.length < limit && pool.length > 0) {
    let bestPos = -1
    let bestScore = -Infinity
    for (let p = 0; p < pool.length; p += 1) {
      const i = pool[p]
      const cand = m.meta[i]
      if ((artistCount.get(cand.artist) || 0) >= perArtist) continue
      let maxSim = 0
      for (let c = 0; c < chosen.length; c += 1) {
        const sim = cosinePair(m, i, chosen[c].i)
        if (sim > maxSim) maxSim = sim
      }
      const score = 0.75 * base[i] + 0.25 * (1 - maxSim)
      if (score > bestScore) { bestScore = score; bestPos = p }
    }
    if (bestPos === -1) break
    const picked = pool.splice(bestPos, 1)[0]
    const row = m.meta[picked]
    artistCount.set(row.artist, (artistCount.get(row.artist) || 0) + 1)
    chosen.push({
      i: picked,
      item: {
        id: row.id,
        deezer_id: row.deezer_id,
        artist: row.artist,
        title: row.title,
        album: row.album,
        preview_url: row.preview_url,
        cover_url: row.cover_url,
        score: Math.round(bestScore * 1000) / 1000,
      },
    })
  }

  // Метка — по месту в выдаче, а не по абсолютному косинусу: у MuQ значения сжаты,
  // и порог 0.6 срабатывал у двух третей каталога.
  const total = chosen.length
  return chosen.map(({ item }, i) => {
    const share = total > 1 ? i / (total - 1) : 0
    return { ...item, reason: share <= 1 / 3 ? 'похоже на твой вкус' : share <= 2 / 3 ? 'рядом с твоим вкусом' : 'новое для тебя' }
  })
}

/** Слушанное за последние N дней и дизлайкнутое — не повторять. */
export function exclusionSet(events, { days = 14, now = Date.now() } = {}) {
  const set = new Set();
  for (const ev of events || []) {
    const isRecent = now - (ev.ts || 0) < days * DAY;
    const disliked = ev.type === 'dislike' || ev.kind === 'dislike';
    if (!isRecent && !disliked) continue;
    if (ev.catalogId) set.add(ev.catalogId);
  }
  return set;
}
