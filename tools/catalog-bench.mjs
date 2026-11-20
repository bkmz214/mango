#!/usr/bin/env node
// Замеры Фазы A «глобальных рекомендаций». Только чтение каталога, приложение не трогаем.
//
//   node tools/catalog-bench.mjs embed --n 20 --concurrency 4 [--port 8091]
//   node tools/catalog-bench.mjs rank --n 20000 [--limit 20]
//
// embed — пропускная способность эмбеддера (холодный кэш: запускать инстанс на 8091
//         с пустым EMBEDDER_CACHE, иначе почти всё отдаётся из кэша и инференс не меряется).
// rank  — сколько стоит `listWithVectors` + `rankCatalog` на синтетическом каталоге N треков.
import { DatabaseSync } from 'node:sqlite';
import { copyFileSync, existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openCatalog, listWithVectors } from './catalog.mjs';
import { rankCatalog } from './wave-catalog.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CATALOG = path.join(ROOT, 'data', 'catalog.db');
const TMP = path.join(ROOT, '.tmp');

function arg(args, name, fallback) {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? Number(args[i + 1]) : fallback;
}

function rssMb() {
  return Math.round(process.memoryUsage().rss / 1024 / 1024);
}

async function embedBench({ n, concurrency, port }) {
  const db = openCatalog(CATALOG);
  const rows = db
    .prepare(`SELECT id, artist, title, preview_url FROM tracks WHERE preview_url IS NOT NULL ORDER BY random() LIMIT ?`)
    .all(n);
  db.close();
  if (rows.length < n) throw new Error(`в каталоге только ${rows.length} треков с превью, нужно ${n}`);

  const url = `http://127.0.0.1:${port}/embed`;
  const call = async (row) => {
    const t0 = Date.now();
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: row.preview_url }),
      signal: AbortSignal.timeout(180000),
    });
    const body = await res.json().catch(() => ({}));
    return { ok: res.ok, cached: !!body.cached, seconds: Number(body.seconds ?? 0), wall: (Date.now() - t0) / 1000, err: body.detail };
  };

  // Прогрев: модель грузится на первом запросе (~20-60 с), иначе он попадёт в замер.
  const warm = await call(rows[0]);
  if (!warm.ok) throw new Error(`прогрев не удался: ${warm.err}`);

  const queue = rows.slice(1);
  const results = [];
  let cursor = 0;
  const t0 = Date.now();
  await Promise.all(
    Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
      for (;;) {
        const i = cursor++;
        if (i >= queue.length) return;
        results.push(await call(queue[i]));
      }
    }),
  );
  const elapsed = (Date.now() - t0) / 1000;

  const ok = results.filter((r) => r.ok);
  const cold = ok.filter((r) => !r.cached);
  const med = (xs) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : 0);
  const out = {
    mode: 'embed',
    port,
    concurrency,
    requested: queue.length,
    ok: ok.length,
    failed: results.length - ok.length,
    cachedHits: ok.length - cold.length,
    elapsedSec: Math.round(elapsed * 10) / 10,
    tracksPerMin: Math.round((cold.length / elapsed) * 60 * 10) / 10,
    medianInferSec: med(cold.map((r) => r.seconds)),
    medianWallSec: Math.round(med(cold.map((r) => r.wall)) * 100) / 100,
    overheadSec: Math.round((med(cold.map((r) => r.wall)) - med(cold.map((r) => r.seconds))) * 100) / 100,
    rssMb: rssMb(),
  };
  console.log(JSON.stringify(out, null, 2));
  if (cold.length < 5) {
    console.error('мало холодных замеров (кэш не пуст?) — цифра инференса недостоверна');
    process.exit(1);
  }
}

function rankBench({ n, limit }) {
  mkdirSync(TMP, { recursive: true });
  const benchDb = path.join(TMP, `bench-catalog-${n}.db`);
  if (existsSync(benchDb)) rmSync(benchDb, { force: true });
  copyFileSync(CATALOG, benchDb);

  const db = new DatabaseSync(benchDb);
  const base = db.prepare('SELECT COUNT(*) AS n FROM tracks').get().n;
  // Дублируем только строки С векторами: без них синтетика не наберёт n треков.
  const withVec = Number(db.prepare('SELECT COUNT(*) AS n FROM vectors').get().n);
  const copies = Math.ceil(n / Math.max(1, withVec)) + 1;
  const src = db
    .prepare(
      `SELECT t.id, t.artist, t.title, t.album, t.preview_url, t.cover_url, t.genre, t.tag, t.popularity, t.key, t.added_at, v.dim, v.vec
       FROM tracks t JOIN vectors v ON v.track_id = t.id`,
    )
    .all();
  const insertTrack = db.prepare(
    `INSERT INTO tracks (artist, title, album, preview_url, cover_url, genre, tag, popularity, key, added_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertVec = db.prepare('INSERT INTO vectors (track_id, dim, vec, model, created_at) VALUES (?, ?, ?, ?, ?)');
  const tFill = Date.now();
  db.exec('BEGIN');
  let inserted = 0;
  for (let c = 1; c < copies; c += 1) {
    for (const r of src) {
      if (inserted >= n - base) break;
      const info = insertTrack.run(r.artist, r.title, r.album, r.preview_url, r.cover_url, r.genre, r.tag, r.popularity, `${r.key}#${c}`, r.added_at);
      insertVec.run(info.lastInsertRowid, r.dim, r.vec, 'bench', Date.now());
      inserted += 1;
    }
  }
  db.exec('COMMIT');
  const fillSec = Math.round((Date.now() - tFill) / 100) / 10;
  const rows = db.prepare('SELECT COUNT(*) AS n FROM tracks').get().n;
  const bytes = statSync(benchDb).size;

  const profileBuf = Buffer.from(src[0].vec);
  const profileVec = new Float32Array(profileBuf.buffer, profileBuf.byteOffset, src[0].dim);
  const t1 = Date.now();
  const loaded = listWithVectors(db);
  const loadMs = Date.now() - t1;
  const t2 = Date.now();
  const picked = rankCatalog(db, { profile: { vec: profileVec }, limit });
  const rankMs = Date.now() - t2; // первый вызов: сюда входит построение матрицы
  const t3 = Date.now();
  rankCatalog(db, { profile: { vec: profileVec }, limit });
  const rankWarmMs = Date.now() - t3; // повторный: матрица уже в памяти
  db.close();

  console.log(
    JSON.stringify(
      {
        mode: 'rank',
        tracks: rows,
        fillSec,
        dbSizeMb: Math.round((bytes / 1024 / 1024) * 10) / 10,
        vectorsMb: Math.round((rows * 512 * 4) / 1024 / 1024 * 10) / 10,
        loadRows: loaded.length,
        loadMs,
        rankMs,
        rankWarmMs,
        limit,
        picked: picked.length,
        rssMb: rssMb(),
      },
      null,
      2,
    ),
  );
  if (picked.length !== limit) throw new Error(`rankCatalog вернул ${picked.length} из ${limit}`);
}

async function main() {
  const [mode, ...rest] = process.argv.slice(2);
  if (mode === 'embed') {
    await embedBench({ n: arg(rest, 'n', 20), concurrency: arg(rest, 'concurrency', 2), port: arg(rest, 'port', 8091) });
  } else if (mode === 'rank') {
    rankBench({ n: arg(rest, 'n', 20000), limit: arg(rest, 'limit', 20) });
  } else {
    console.error('usage: node tools/catalog-bench.mjs embed|rank [...]');
    process.exit(2);
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
