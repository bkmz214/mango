// Граф артистов: рёбра «похожие» из Deezer `/artist/{id}/related`.
// Результат — data/artist-graph.json: узлы по нормализованному имени + рёбра с источником.
//
//   node tools/catalog-graph.mjs --limit 25          пробный прогон
//   node tools/catalog-graph.mjs --all               все артисты каталога
//   node tools/catalog-graph.mjs --all --concurrency 2
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openCatalog, normalizeKey } from './catalog.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CATALOG = path.join(ROOT, 'data', 'catalog.db');
const GRAPH_FILE = path.join(ROOT, 'data', 'artist-graph.json');
const UA = 'MangoMusic/1.0 (local personal app)';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Ключ артиста: normalizeKey склеивает «артист|название», нам нужна левая часть. */
export function artistKey(name) {
  return normalizeKey(name, '').split('|')[0];
}

/** Узел графа по имени артиста: нормализованный ключ, отображаемое имя, id Deezer. */
export function nodeOf(name, deezerId) {
  const key = artistKey(name);
  return { key, name: String(name || '').trim(), deezerId: deezerId || null };
}

/** Добавляет ребро from → to. Возвращает true, если граф изменился. */
export function addEdge(graph, fromName, toName, source, toDeezerId = null) {
  const from = nodeOf(fromName);
  const to = nodeOf(toName, toDeezerId);
  if (!from.key || !to.key || from.key === to.key) return false;
  const fromNode = graph.nodes[from.key] || (graph.nodes[from.key] = { name: from.name, deezerId: from.deezerId, related: {} });
  if (!fromNode.deezerId && from.deezerId) fromNode.deezerId = from.deezerId;
  if (fromNode.related[to.key]) return false;
  fromNode.related[to.key] = { name: to.name, deezerId: to.deezerId, source };
  // Узел-сосед тоже должен существовать: по нему потом идёт сидинг.
  if (!graph.nodes[to.key]) graph.nodes[to.key] = { name: to.name, deezerId: to.deezerId, related: {} };
  return true;
}

/** Соседи узла: [{key, name, deezerId, source}]. */
export function neighbors(graph, name) {
  const key = artistKey(name);
  const node = graph.nodes[key];
  if (!node) return [];
  return Object.entries(node.related).map(([k, v]) => ({ key: k, name: v.name, deezerId: v.deezerId || null, source: v.source }));
}

export function readGraph(file = GRAPH_FILE) {
  try {
    const g = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!g || typeof g !== 'object' || !g.nodes) return { nodes: {} };
    return g;
  } catch { return { nodes: {} } }
}

export function saveGraph(graph, file = GRAPH_FILE) {
  const out = { builtAt: new Date().toISOString(), sources: graph.sources || ['deezer'], nodes: graph.nodes };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(out));
  return out;
}

/**
 * Запрос к Deezer с повтором.
 *
 * Замер на живом API: примерно каждый восьмой запрос падает
 * `UND_ERR_CONNECT_TIMEOUT`, причём соседний вызов того же URL проходит.
 * Без повтора сборка молча теряла артиста: в графе оставался узел с пустым
 * `related`, и сигнал похожести для него не работал никогда. Именно так
 * 8358 узлов из 8988 оказались пустыми.
 */
async function getJson(url, { timeout = 20000, attempts = 3 } = {}) {
  let lastErr = null;
  for (let i = 0; i < attempts; i += 1) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(timeout) });
      if (res.status === 429 || res.status === 403) {
        // Лимит — ждём дольше и пробуем снова, а не считаем артиста провалом.
        lastErr = new Error(`HTTP ${res.status} ${url}`);
        await sleep(1500 * (i + 1));
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
      return await res.json();
    } catch (err) {
      lastErr = err;
      if (i < attempts - 1) await sleep(400 * (i + 1));
    }
  }
  throw lastErr || new Error('нет ответа');
}

export async function deezerFindArtist(name) {
  const j = await getJson(`https://api.deezer.com/search/artist?q=${encodeURIComponent(name)}&limit=1`, { timeout: 15000 });
  const hit = (j.data || [])[0];
  return hit ? { id: hit.id, name: hit.name } : null;
}

export async function deezerRelated(id) {
  const j = await getJson(`https://api.deezer.com/artist/${id}/related?limit=30`, { timeout: 15000 });
  return (j.data || []).map((a) => ({ id: a.id, name: a.name }));
}

/**
 * Первый исполнитель из кредита.
 *
 * В каталоге артист — это строка кредита: «21 Savage & Metro Boomin»,
 * «A, B & C», «X feat. Y». Deezer по такой строке артиста не находит, и узел
 * оставался без рёбер. Ищем по первому имени, а рёбра пишем на полный кредит —
 * волна ключует треки именно полной строкой, ей нужен узел на неё.
 */
export function firstCredit(name) {
  const s = String(name || '')
    .split(/[,&]|\sfeat\.?\s|\sft\.?\s|\sx\s|\svs\.?\s/i)[0]
    .trim();
  return s && s !== String(name || '').trim() ? s : null;
}

/** Список артистов каталога (без дублей по нормализованному ключу). */
export function catalogArtists(db) {
  const rows = db.prepare('SELECT artist, COUNT(*) AS n FROM tracks GROUP BY artist ORDER BY n DESC').all();
  const seen = new Set();
  const out = [];
  for (const r of rows) {
    const key = artistKey(r.artist);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ name: r.artist, key, tracks: r.n });
  }
  return out;
}

async function main() {
  const args = process.argv.slice(2);
  const num = (name, fb) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? Number(args[i + 1]) : fb;
  };
  const all = args.includes('--all');
  // Второй проход по дырам: не трогаем артистов, у которых рёбра уже есть.
  const onlyMissing = args.includes('--only-missing');
  const limit = all ? Infinity : num('limit', 25);
  const concurrency = num('concurrency', 3);
  const pause = num('pause', 250); // без паузы Deezer отдаёт 403/429

  const db = openCatalog(CATALOG);
  const artists = catalogArtists(db);
  db.close();
  // Уже собранное не теряем: докатываем в новый граф, рёбра обновим.
  const prev = readGraph();
  const hasEdges = (key) => {
    const n = prev.nodes && prev.nodes[key];
    return Boolean(n && n.related && Object.keys(n.related).length);
  };
  const pending = onlyMissing ? artists.filter((a) => !hasEdges(a.key)) : artists;
  const batch = pending.slice(0, limit);
  console.log(`артистов в каталоге: ${artists.length}, без рёбер: ${artists.length - (artists.length - pending.length)}, обрабатываю: ${batch.length}`);

  const graph = { nodes: {}, sources: ['deezer'] };
  let done = 0;
  let failed = 0;
  let edges = 0;
  let cursor = 0;

  const worker = async () => {
    for (;;) {
      const i = cursor++;
      if (i >= batch.length) return;
      const artist = batch[i];
      try {
        let found = await deezerFindArtist(artist.name);
        await sleep(pause);
        // Кредит из нескольких имён Deezer не знает — пробуем первого.
        if (!found) {
          const first = firstCredit(artist.name);
          if (first) {
            found = await deezerFindArtist(first);
            await sleep(pause);
          }
        }
        if (!found) { failed += 1; continue }
        const related = await deezerRelated(found.id);
        await sleep(pause);
        for (const rel of related) if (addEdge(graph, artist.name, rel.name, 'deezer', rel.id)) edges += 1;
        done += 1;
      } catch (err) {
        failed += 1;
        console.log(`skip ${artist.name}: ${String(err.message).slice(0, 80)}`);
      }
      if ((done + failed) % 10 === 0) console.log(`обработано ${done + failed}/${batch.length}, рёбер ${edges}`);
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, batch.length) }, worker));

  // Рёбра для артистов, которых не было в этом прогоне, переносим из прошлого графа.
  for (const [key, node] of Object.entries(prev.nodes || {})) {
    const fresh = graph.nodes[key];
    if (!fresh) { graph.nodes[key] = node; continue }
    for (const [toKey, rel] of Object.entries(node.related || {})) {
      if (!fresh.related[toKey]) fresh.related[toKey] = rel;
    }
  }

  const saved = saveGraph(graph);
  const nodes = Object.keys(saved.nodes).length;
  const total = Object.values(saved.nodes).reduce((a, n) => a + Object.keys(n.related).length, 0);
  console.log(`готово: узлов ${nodes}, рёбер ${total} (в этом прогоне +${edges}), без пары ${failed}, файл ${GRAPH_FILE}`);
}

if (process.argv[1] && process.argv[1].endsWith('catalog-graph.mjs')) {
  main().catch((err) => { console.error(err.message); process.exit(1) });
}
