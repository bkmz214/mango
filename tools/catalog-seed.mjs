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
        await sleep(1200 * (i + 1));
        lastErr = new Error(`HTTP ${res.status}`);
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      lastErr = err;
      await sleep(800 * (i + 1));
    }
  }
  throw lastErr;
}

/**
 * Трек из iTunes годится, если объявлена длительность >= 30 с и есть превью.
 * iTunes отдаёт 30-секундные m4a — они и нужны эмбеддеру.
 */
export function isUsable(track) {
  const ms = Number(track?.trackTimeMillis || 0);
  return Boolean(track && track.previewUrl && ms >= MIN_DURATION * 1000 && track.trackName && track.artistName);
}

/** 100x100 обложку меняем на 600x600 — тот же CDN, другой размер. */
export function coverUrl(track) {
  const url = track?.artworkUrl100;
  return url ? url.replace('/100x100bb', '/600x600bb') : null;
}

/**
 * Ищет треки в iTunes по списку запросов и складывает годные в каталог.
 * @returns {Promise<{added: number, skipped: number, failed: number}>}
 */
export async function searchSeeds(db, { queries, perQuery = 25, limit = 3000, fetchJson = defaultFetchJson, pauseMs = 250, log = () => {} }) {
  let added = 0;
  let skipped = 0;
  let failed = 0;

  for (const rawQuery of queries) {
    const q = String(rawQuery || '').trim();
    if (!q) continue;
    if (added >= limit) break;
    let payload;
    try {
      payload = await fetchJson(`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&entity=song&limit=${perQuery}&country=US`);
    } catch {
      failed += 1;
      continue;
    }
    for (const track of payload?.results || []) {
      if (added >= limit) break;
      if (!isUsable(track)) {
        skipped += 1;
        continue;
      }
      const { inserted } = upsertTrack(db, {
        deezer_id: `it:${track.trackId}`,
        artist: track.artistName,
        title: track.trackName,
        album: track.collectionName || null,
        cover_url: coverUrl(track),
        genre: track.primaryGenreName || null,
        tag: q,
        preview_url: track.previewUrl,
        duration: Number(track.trackTimeMillis) / 1000,
        // Длительность в мс — не популярность; шкала популярности 0–100, нейтрально 0.
        popularity: 0,
      });
      if (inserted) {
        added += 1;
        if (added % 100 === 0) log(`добавлено ${added}`);
      } else {
        skipped += 1;
      }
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
