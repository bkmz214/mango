import fs from 'node:fs';
import http from 'node:http';
import { openCatalog, listMissingVectors, setVector, countWithVectors, countTracks } from './catalog.mjs';
import { pathToFileURL } from 'node:url';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Свободное место на диске, ГБ. Без проверки фон может забить диск под ноль. */
function freeGb() {
  try {
    const st = fs.statfsSync('.');
    return (st.bavail * st.bsize) / (1024 ** 3);
  } catch { return Infinity }
}

/** Состояние эмбеддера: на паузе (идёт воспроизведение) не берём новую работу. */
async function embedderState(serviceUrl) {
  try {
    const r = await fetch(serviceUrl + '/state', { signal: AbortSignal.timeout(5000) });
    return await r.json();
  } catch { return { paused: false } }
}

/** Пачка URL одним запросом: инференс под замком, скачивание в потоках. */
/**
 * POST JSON с общим дедлайном вместо таймаута простоя сокета.
 *
 * Зачем не fetch: у undici есть headersTimeout по умолчанию 300 с, и батч из
 * 50 треков на CPU считается дольше. Запрос обрывался с
 * UND_ERR_HEADERS_TIMEOUT, хотя сервер честно работал, — векторы не доезжали.
 */
function postJson(url, payload, timeoutMs) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const body = JSON.stringify(payload);
    const req = http.request({
      hostname: u.hostname,
      port: u.port || 80,
      path: u.pathname + u.search,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', reject);
    });
    // Дедлайн общий, а не по простою: пока сервер считает, данных в сокете нет.
    const timer = setTimeout(() => req.destroy(new Error('embed-batch: таймаут ' + timeoutMs + ' мс')), timeoutMs);
    req.on('close', () => clearTimeout(timer));
    req.on('error', reject);
    req.end(body);
  });
}

async function embedBatch(urls, serviceUrl) {
  const r = await postJson(serviceUrl + '/embed-batch', { urls, workers: 4 }, 900000);
  if (r.status === 503) return { paused: true, ok: [], failed: [] };
  if (r.status < 200 || r.status >= 300) throw new Error('embed-batch ' + r.status);
  return JSON.parse(r.text);
}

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
export async function embedMissing(db, { batch = 50, concurrency = 2, serviceUrl = 'http://127.0.0.1:8090', model = 'unknown', embed = defaultEmbed, log = () => {}, onProgress = null, maxPausedWaits = 8 }) {
  let done = 0;
  let failed = 0;
  let pausedWaits = 0;

  // Тесты подставляют свой embed: тогда идём поштучно, без HTTP-батча.
  const useBatch = embed === defaultEmbed;
  if (!useBatch) {
    for (;;) {
      const rows = listMissingVectors(db, batch);
      if (rows.length === 0) break;
      let cursor = 0;
      await Promise.all(Array.from({ length: Math.min(concurrency, rows.length) }, async () => {
        for (;;) {
          const idx = cursor++;
          if (idx >= rows.length) return;
          const row = rows[idx];
          try {
            const body = await embed(row.preview_url, serviceUrl, model);
            setVector(db, row.id, body.vec, model === 'unknown' ? body.model || 'unknown' : model);
            done += 1;
            if (onProgress) onProgress(done);
          } catch (err) {
            failed += 1;
            if (/\b422\b/.test(String(err.message))) db.prepare('UPDATE tracks SET preview_url = NULL WHERE id = ?').run(row.id);
            log(`skip ${row.artist} — ${row.title}: ${err.message}`);
          }
        }
      }));
    }
    const rest = Number(db.prepare('SELECT COUNT(*) AS n FROM tracks WHERE preview_url IS NOT NULL AND id NOT IN (SELECT track_id FROM vectors)').get().n);
    return { done, failed, remaining: rest };
  }

  const t0 = Date.now();
  let batchErrors = 0;
  for (;;) {
    const rows = listMissingVectors(db, batch);
    if (rows.length === 0) break;

    const free = freeGb();
    if (free < 2) {
      log(`мало места на диске: ${free.toFixed(1)} ГБ — останавливаюсь`);
      break;
    }

    const st = await embedderState(serviceUrl);
    if (st.paused) {
      // Идёт воспроизведение: уступаем дорогу, не жарим GPU и сеть. Но не вечно:
      // раньше цикл ждал бесконечно, и засев на первом запуске просто висел,
      // если человек слушал музыку. Через maxPausedWaits выходим — остаток
      // досчитает /grow или следующий запуск.
      pausedWaits += 1;
      if (pausedWaits > maxPausedWaits) {
        log('эмбеддер на паузе слишком долго — останавливаюсь, остаток досчитается позже');
        break;
      }
      await sleep(15000);
      continue;
    }
    const urls = rows.map((r) => r.preview_url).filter(Boolean);
    let body;
    try {
      body = await embedBatch(urls, serviceUrl);
    } catch (err) {
      failed += rows.length;
      // fetch failed — это обёртка undici; настоящая причина (ECONNREFUSED,
      // UND_ERR_SOCKET, таймаут) лежит в err.cause и без неё не видна.
      const cause = err && err.cause ? ` (${err.cause.code || err.cause.name || ''}: ${String(err.cause.message || '').slice(0, 120)})` : ''
      log('батч не прошёл: ' + String(err.message).slice(0, 80) + cause + `, urls=${urls.length}`)
      if (++batchErrors >= 3) break;
      await sleep(5000);
      continue;
    }
    if (body.paused) {
      if (++pausedWaits > maxPausedWaits) {
        log('эмбеддер отклоняет пачки слишком долго — останавливаюсь, остаток досчитается позже');
        break;
      }
      await sleep(15000);
      continue;
    }
    pausedWaits = 0;
    batchErrors = 0;

    const byUrl = new Map();
    for (const item of body.ok || []) byUrl.set(item.url, item);
    for (const row of rows) {
      const item = byUrl.get(row.preview_url);
      if (item && Array.isArray(item.vec) && item.vec.length) {
        setVector(db, row.id, item.vec, model === 'unknown' ? item.model || 'unknown' : model);
        done += 1;
        if (onProgress) onProgress(done);
      } else {
        failed += 1;
        const errText = (body.failed || []).find((f) => f.url === row.preview_url)?.error || 'нет вектора';
        // Мёртвое превью гасим навсегда, временный таймаут оставляем на retry.
        if (/\b422\b/.test(errText)) db.prepare('UPDATE tracks SET preview_url = NULL WHERE id = ?').run(row.id);
        log(`skip ${row.artist} — ${row.title}: ${errText}`);
      }
    }
    if ((done + failed) % 25 === 0) {
      const rate = (done + failed) / Math.max(1, (Date.now() - t0) / 60000);
      log(`обработано ${done + failed}, ${rate.toFixed(1)} треков/мин`);
    }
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
