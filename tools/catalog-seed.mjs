import { openCatalog, upsertTrack, countTracks } from './catalog.mjs';
import { pathToFileURL } from 'node:url';

const UA = 'MangoMusic/1.0 (+local personal music app)';
const MIN_DURATION = 30;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function defaultFetchJson(url, { attempts = 3 } = {}) {
  let lastErr;
  for (let i = 0; i < attempts; i += 1) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
      if (res.status === 429 || res.status >= 500) {
        await sleep(1000 * (i + 1));
        lastErr = new Error(`HTTP ${res.status}`);
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      lastErr = err;
      await sleep(700 * (i + 1));
    }
  }
  throw lastErr;
}

/** Трек из Deezer годится в каталог, если у него есть превью и он не обрубок. */
export function isUsable(track) {
  return Boolean(track && track.preview && track.duration >= MIN_DURATION && track.readable !== false && track.title && track.artist?.name);
}

/**
 * Ищет треки по списку запросов и складывает годные в каталог.
 * @returns {Promise<{added: number, skipped: number, failed: number}>}
 */
export async function searchSeeds(db, { queries, perQuery = 25, limit = 3000, fetchJson = defaultFetchJson, pauseMs = 200, log = () => {} }) {
  let added = 0;
  let skipped = 0;
  let failed = 0;
  const seen = new Set();

  for (const rawQuery of queries) {
    const q = String(rawQuery || '').trim();
    if (!q) continue;
    if (added >= limit) break;
    let payload;
    try {
      payload = await fetchJson(`https://api.deezer.com/search/track?q=${encodeURIComponent(q)}&limit=${perQuery}`);
    } catch {
      failed += 1;
      continue;
    }
    for (const track of payload?.data || []) {
      if (added >= limit) break;
      if (!isUsable(track)) {
        skipped += 1;
        continue;
      }
      const { inserted } = upsertTrack(db, {
        deezer_id: String(track.id),
        artist: track.artist.name,
        title: track.title,
        album: track.album?.title || null,
        cover_url: track.album?.cover_medium || track.album?.cover || null,
        preview_url: track.preview,
        popularity: track.rank || 0,
      });
      if (inserted) {
        added += 1;
        if (added % 100 === 0) log(`добавлено ${added}`);
      } else {
        skipped += 1;
      }
      seen.add(track.id);
    }
    if (pauseMs) await sleep(pauseMs);
  }
  return { added, skipped, failed };
}

async function main() {
  const { readFileSync } = await import('node:fs');
  const args = process.argv.slice(2);
  const arg = (name, fallback) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : fallback;
  };
  const queriesPath = arg('queries', 'seeds.txt');
  const dbPath = arg('db', 'data/catalog.db');
  const perQuery = Number(arg('per-query', 25));
  const limit = Number(arg('limit', 3000));

  const queries = readFileSync(queriesPath, 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));

  const db = openCatalog(dbPath);
  const before = countTracks(db);
  console.log(`каталог: ${dbPath} (было ${before}), запросов: ${queries.length}`);
  const res = await searchSeeds(db, { queries, perQuery, limit, log: console.log });
  console.log(`итог: +${res.added}, пропущено ${res.skipped}, ошибок ${res.failed}, всего ${countTracks(db)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error('seed failed:', err.message);
    process.exit(1);
  });
}
