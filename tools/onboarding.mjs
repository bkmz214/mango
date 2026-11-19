// Холодный старт: кластеры каталога, выбор пользователя, профиль вкуса.
// Чистые функции + CLI, без HTTP. Данные — data/catalog.db, выбор — data/onboarding.json.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openCatalog, listWithVectors } from './catalog.mjs';
import { cosine } from './wave-catalog.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_DB = resolve(HERE, '../data/catalog.db');
const DEFAULT_CHOICE = resolve(HERE, '../data/onboarding.json');

/** Детерминированный ГПСЧ (mulberry32): одинаковый seed — одинаковые центроиды. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function dist(a, b) {
  return 1 - cosine(a, b);
}

function normalize(vec) {
  let n = 0;
  for (const v of vec) n += v * v;
  n = Math.sqrt(n);
  if (n === 0) return vec;
  for (let i = 0; i < vec.length; i += 1) vec[i] /= n;
  return vec;
}

function meanVector(vectors, dim) {
  const acc = new Float32Array(dim);
  if (!vectors.length) return acc;
  for (const v of vectors) {
    const n = Math.min(dim, v.length);
    for (let i = 0; i < n; i += 1) acc[i] += v[i];
  }
  for (let i = 0; i < dim; i += 1) acc[i] /= vectors.length;
  return acc;
}

/**
 * k-means++ на косинусном расстоянии.
 * @returns {{ centroids: Float32Array[], assign: number[] }}
 */
export function kmeansVectors(vectors, k, { seed = 42, iters = 25 } = {}) {
  const pts = (vectors || []).filter((v) => v && v.length);
  if (!pts.length) return { centroids: [], assign: [] };
  const dim = pts[0].length;
  const kk = Math.max(1, Math.min(Math.floor(k) || 1, pts.length));
  const rand = rng(seed);

  // k-means++: первый центр случайный, каждый следующий — с вероятностью ~ D^2.
  const centroids = [Float32Array.from(pts[Math.floor(rand() * pts.length)])];
  const d2 = new Float64Array(pts.length).fill(Infinity);
  while (centroids.length < kk) {
    const last = centroids[centroids.length - 1];
    let total = 0;
    for (let i = 0; i < pts.length; i += 1) {
      const d = dist(pts[i], last);
      if (d * d < d2[i]) d2[i] = d * d;
      total += d2[i];
    }
    if (total <= 0) {
      // Все точки совпали: добираем недостающие центры по индексу.
      centroids.push(Float32Array.from(pts[centroids.length % pts.length]));
      continue;
    }
    let target = rand() * total;
    let pick = pts.length - 1;
    for (let i = 0; i < pts.length; i += 1) {
      target -= d2[i];
      if (target <= 0) { pick = i; break; }
    }
    centroids.push(Float32Array.from(pts[pick]));
  }

  const assign = new Array(pts.length).fill(0);
  for (let it = 0; it < Math.max(1, iters); it += 1) {
    let moved = false;
    for (let i = 0; i < pts.length; i += 1) {
      let best = 0;
      let bestD = Infinity;
      for (let c = 0; c < centroids.length; c += 1) {
        const d = dist(pts[i], centroids[c]);
        if (d < bestD) { bestD = d; best = c; }
      }
      if (assign[i] !== best) { assign[i] = best; moved = true; }
    }

    const buckets = Array.from({ length: centroids.length }, () => []);
    for (let i = 0; i < pts.length; i += 1) buckets[assign[i]].push(i);
    for (let c = 0; c < centroids.length; c += 1) {
      if (!buckets[c].length) continue;
      const next = meanVector(buckets[c].map((i) => pts[i]), dim);
      centroids[c] = next;
    }

    // Пустой кластер забирает самую далёкую от своего центра точку — без случайности.
    for (let c = 0; c < centroids.length; c += 1) {
      if (buckets[c].length) continue;
      let far = -1;
      let farD = -1;
      for (let i = 0; i < pts.length; i += 1) {
        const d = dist(pts[i], centroids[assign[i]]);
        if (d > farD) { farD = d; far = i; }
      }
      if (far < 0) break;
      assign[far] = c;
      moveTo(buckets, assign, far);
      centroids[c] = Float32Array.from(pts[far]);
      moved = true;
    }

    if (!moved) break;
  }

  return { centroids, assign };
}

function moveTo(buckets, assign, idx) {
  for (const b of buckets) {
    const pos = b.indexOf(idx);
    if (pos >= 0) b.splice(pos, 1);
  }
  buckets[assign[idx]].push(idx);
}

/** Основной исполнитель: «A feat. B» -> «A». */
export function primaryArtist(artist) {
  return String(artist || '')
    .split(/\s*(?:,|;|\/|&|\bfeat\.?\b|\bft\.?\b|\bwith\b)\s*/i)[0]
    .trim() || String(artist || '').trim();
}

function clusterLabel(members, n) {
  const counts = new Map();
  for (const m of members) {
    const name = primaryArtist(m.artist);
    if (!name) continue;
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  let best = null;
  let bestCount = 0;
  for (const [name, c] of counts) {
    if (c > bestCount || (c === bestCount && best !== null && name < best)) {
      best = name;
      bestCount = c;
    }
  }
  return best || `Кластер ${n}`;
}

function topCover(members) {
  const counts = new Map();
  for (const m of members) {
    if (!m.cover_url) continue;
    counts.set(m.cover_url, (counts.get(m.cover_url) || 0) + 1);
  }
  let best = null;
  let bestCount = 0;
  for (const [url, c] of counts) {
    if (c > bestCount) { best = url; bestCount = c; }
  }
  return best;
}

function groupsFrom(rows, k, seed) {
  const { assign } = kmeansVectors(rows.map((r) => r.vec), k, { seed });
  const groups = new Map();
  for (let i = 0; i < rows.length; i += 1) {
    const c = assign[i];
    if (!groups.has(c)) groups.set(c, []);
    groups.get(c).push(rows[i]);
  }
  return [...groups.values()];
}

/**
 * Кластеры каталога. id стабилен между перезапусками: минимальный id участника.
 * @returns {Array<{ id: number, label: string, count: number, cover_url: string|null, samples: Array<{id:number,artist:string,title:string}> }>}
 */
export function buildClusters(db, { k = 12, perCluster = 40, seed = 42 } = {}) {
  const rows = listWithVectors(db);
  if (!rows.length) return [];
  const groups = groupsFrom(rows, k, seed);
  return groups
    .map((members) => {
      const sorted = members.slice().sort((a, b) => a.id - b.id);
      const samples = members
        .slice()
        .sort((a, b) => (b.popularity || 0) - (a.popularity || 0) || a.id - b.id)
        .slice(0, Math.max(1, perCluster))
        .map((m) => ({ id: m.id, artist: m.artist, title: m.title }));
      return {
        id: sorted[0].id,
        label: clusterLabel(members, sorted[0].id),
        count: members.length,
        cover_url: topCover(members),
        samples,
      };
    })
    .sort((a, b) => b.count - a.count || a.id - b.id);
}

/** Разбор выбора: числа, строки, мусор — приводим к безопасному виду. */
function normalizeChoice(input) {
  const raw = input && typeof input === 'object' ? input : {};
  const ids = Array.isArray(raw.clusterIds) ? raw.clusterIds : [];
  const artists = Array.isArray(raw.artists) ? raw.artists : [];
  return {
    clusterIds: [...new Set(ids.map(Number).filter((n) => Number.isFinite(n)))],
    artists: [...new Set(artists.map((a) => String(a || '').trim()).filter(Boolean))],
  };
}

export function saveChoice(path, choice) {
  const { clusterIds, artists } = normalizeChoice(choice);
  const payload = { v: 1, clusterIds, artists, ts: Math.floor(Date.now() / 1000) };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return payload;
}

/** @returns {{v:1,clusterIds:number[],artists:string[],ts:number}|null} */
export function readChoice(path) {
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8'));
    if (!raw || typeof raw !== 'object' || raw.v !== 1) return null;
    const { clusterIds, artists } = normalizeChoice(raw);
    return { v: 1, clusterIds, artists, ts: Number(raw.ts) || 0 };
  } catch {
    return null;
  }
}

/**
 * Профиль холодного старта: центроид выбранных кластеров + треки выбранных артистов.
 * clusterIds должны прийти из buildClusters с тем же k (по умолчанию 12).
 * @returns {{ vec: Float32Array|null, evidence: number, clusters: number, artists: number }}
 */
export function buildOnboardingProfile(db, choice, { k = 12, seed = 42 } = {}) {
  const { clusterIds, artists } = normalizeChoice(choice);
  const empty = { vec: null, evidence: 0, clusters: 0, artists: 0 };
  if (!clusterIds.length && !artists.length) return empty;

  const rows = listWithVectors(db);
  if (!rows.length) return empty;
  const dim = rows[0].vec.length;

  // Кластеры: id — минимальный id участника, поэтому находим группу по нему.
  const clusterVecs = [];
  let usedClusters = 0;
  let clusterTrackCount = 0;
  if (clusterIds.length) {
    const wanted = new Set(clusterIds);
    for (const members of groupsFrom(rows, k, seed)) {
      const id = Math.min(...members.map((m) => m.id));
      if (!wanted.has(id)) continue;
      usedClusters += 1;
      clusterTrackCount += members.length;
      clusterVecs.push(normalize(meanVector(members.map((m) => m.vec), dim)));
    }
  }

  // Артисты: сравнение без учёта регистра, по полному имени и по основному.
  const artistVecs = [];
  let artistTrackCount = 0;
  if (artists.length) {
    const wanted = new Set(artists.map((a) => a.toLowerCase()));
    const hits = rows.filter((r) => {
      const full = String(r.artist || '').toLowerCase().trim();
      const primary = primaryArtist(r.artist).toLowerCase();
      return wanted.has(full) || wanted.has(primary);
    });
    if (hits.length) {
      artistVecs.push(normalize(meanVector(hits.map((r) => r.vec), dim)));
      artistTrackCount = hits.length;
    }
  }

  if (!clusterVecs.length && !artistVecs.length) {
    return { ...empty, clusters: usedClusters };
  }

  const acc = new Float32Array(dim);
  const add = (vec, weight) => {
    for (let i = 0; i < dim; i += 1) acc[i] += vec[i] * weight;
  };
  // Веса: по одному голосу на кластер и на группу артистов (артисты чуть весомее).
  if (clusterVecs.length) add(normalize(meanVector(clusterVecs, dim)), clusterVecs.length);
  if (artistVecs.length) add(artistVecs[0], artistVecs.length * 1.5);

  const vec = normalize(acc);

  return {
    vec: vec.some((v) => v !== 0) ? vec : null,
    evidence: clusterTrackCount + artistTrackCount,
    clusters: usedClusters,
    artists: artistVecs.length ? artists.length : 0,
  };
}


// ---------------------------------------------------------------------------
// CLI: node tools/onboarding.mjs clusters|save|read|profile …
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    opts[key] = next && !next.startsWith('--') ? (i += 1, next) : true;
  }
  return opts;
}

async function main() {
  const [cmd = 'clusters', ...rest] = process.argv.slice(2);
  const opts = parseArgs(rest);
  const dbPath = resolve(process.cwd(), String(opts.db || DEFAULT_DB));
  const choicePath = resolve(process.cwd(), String(opts.choice || DEFAULT_CHOICE));

  if (cmd === 'clusters') {
    const db = openCatalog(dbPath);
    try {
      const list = buildClusters(db, { k: Number(opts.k) || 12, perCluster: Number(opts.perCluster) || 40 });
      console.log(JSON.stringify(list, null, 2));
    } finally {
      db.close();
    }
    return;
  }

  if (cmd === 'save') {
    const clusterIds = String(opts.clusters || '').split(',').map(Number).filter(Number.isFinite);
    const artists = String(opts.artists || '').split(',').map((s) => s.trim()).filter(Boolean);
    console.log(JSON.stringify(saveChoice(choicePath, { clusterIds, artists })));
    return;
  }

  if (cmd === 'read') {
    console.log(JSON.stringify(readChoice(choicePath)));
    return;
  }

  if (cmd === 'profile') {
    const choice = readChoice(choicePath);
    const db = openCatalog(dbPath);
    try {
      const p = buildOnboardingProfile(db, choice, { k: Number(opts.k) || 12 });
      console.log(JSON.stringify({
        evidence: p.evidence,
        clusters: p.clusters,
        artists: p.artists,
        dim: p.vec ? p.vec.length : 0,
      }));
    } finally {
      db.close();
    }
    return;
  }

  console.error(`Неизвестная команда: ${cmd}. Доступно: clusters, save, read, profile`);
  process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main().catch((e) => {
    console.error(e?.message || e);
    process.exitCode = 1;
  });
}
