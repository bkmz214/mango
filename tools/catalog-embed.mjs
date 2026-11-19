import { openCatalog, listMissingVectors, setVector, countWithVectors, countTracks } from './catalog.mjs';
import { pathToFileURL } from 'node:url';

async function defaultEmbed(previewUrl, serviceUrl, model) {
  const res = await fetch(`${serviceUrl}/embed`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: previewUrl }),
    signal: AbortSignal.timeout(180000),
  });
  if (!res.ok) throw new Error(`embed ${res.status}`);
  const body = await res.json();
  if (!Array.isArray(body.vec) || body.vec.length === 0) throw new Error('embed: пустой вектор');
  return body;
}

/**
 * Досчитывает векторы трекам каталога, у которых их нет.
 * @returns {Promise<{done: number, failed: number, remaining: number}>}
 */
export async function embedMissing(db, { batch = 50, concurrency = 2, serviceUrl = 'http://127.0.0.1:8090', model = 'unknown', embed = defaultEmbed, log = () => {} }) {
  let done = 0;
  let failed = 0;

  for (;;) {
    const rows = listMissingVectors(db, batch);
    if (rows.length === 0) break;

    let cursor = 0;
    const workers = Array.from({ length: Math.min(concurrency, rows.length) }, async () => {
      for (;;) {
        const idx = cursor++;
        if (idx >= rows.length) return;
        const row = rows[idx];
        try {
          const body = await embed(row.preview_url, serviceUrl, model);
          setVector(db, row.id, body.vec, model === 'unknown' ? body.model || 'unknown' : model);
          done += 1;
        } catch (err) {
          failed += 1;
          // Mrtvoe prevo (422) gasim navsegda, a vremennyj taymaut ostavlyaem na retry.
          if (/\b422\b/.test(String(err.message))) db.prepare('UPDATE tracks SET preview_url = NULL WHERE id = ?').run(row.id);
          log(`skip ${row.artist} — ${row.title}: ${err.message}`);
        }
        if ((done + failed) % 25 === 0) log(`обработано ${done + failed}`);
      }
    });
    await Promise.all(workers);
  }

  const remaining = Number(db.prepare('SELECT COUNT(*) AS n FROM tracks WHERE preview_url IS NOT NULL AND id NOT IN (SELECT track_id FROM vectors)').get().n);
  return { done, failed, remaining };
}

async function main() {
  const args = process.argv.slice(2);
  const arg = (name, fallback) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : fallback;
  };
  const dbPath = arg('db', 'data/catalog.db');
  const batch = Number(arg('batch', 50));
  const concurrency = Number(arg('concurrency', 2));
  const serviceUrl = arg('service', 'http://127.0.0.1:8090');
  const model = arg('model', 'OpenMuQ/MuQ-MuLan-large');

  const db = openCatalog(dbPath);
  console.log(`каталог ${dbPath}: треков ${countTracks(db)}, с векторами ${countWithVectors(db)}`);
  try {
    await fetch(`${serviceUrl}/healthz`, { signal: AbortSignal.timeout(5000) });
  } catch {
    console.error(`эмбеддер не отвечает на ${serviceUrl} — запусти embedder/server.py`);
    process.exit(1);
  }
  const res = await embedMissing(db, { batch, concurrency, serviceUrl, model, log: console.log });
  console.log(`готово: +${res.done}, ошибок ${res.failed}, осталось ${res.remaining}, всего с векторами ${countWithVectors(db)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error('embed failed:', err.message);
    process.exit(1);
  });
}
