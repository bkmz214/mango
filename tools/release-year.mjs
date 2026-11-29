// Год выпуска трека: сначала из базы источника, потом из названия альбома.
//
// Зачем: станции эр («90-е», «2000-е») без года отдали бы пустоту или случайные
// треки. В каталоге года нет вообще, поэтому это отдельный проход, а не поле в /grow.
//
// Порядок источников по надёжности:
//   1. Deezer GET /track/{id} — release_date. Только для настоящих deezer id (196).
//   2. iTunes GET /lookup?id=… — releaseDate. Для deezer_id вида `it:…` (1505),
//      пачкой по 150 id за запрос: 1505 id это 11 запросов, а не 1505.
//   3. Поиск artist+title — для 3030 без id. Медленно и с ошибками (ремксы,
//      переиздания), поэтому только по флагу --search.
//   4. Разбор названия альбома — бесплатно и первым: `(1987)`, `- 1995`,
//      `2003 Remaster`. Его ответ перекрывается настоящим, если тот нашёлся.
import { openCatalog } from './catalog.mjs';

const UA = 'musichub/1.0 (local; release-year backfill)';
const MIN_YEAR = 1950;
const ITUNES_CHUNK = 150;

/** Год из ISO-даты источника: '2001-03-12' -> 2001, мусор -> 0. */
export function yearFromDate(date) {
  const m = /^(\d{4})/.exec(String(date || '').trim());
  if (!m) return 0;
  const y = Number(m[1]);
  return yearOk(y) ? y : 0;
}

function yearOk(y) {
  const now = new Date().getFullYear();
  return Number.isFinite(y) && y >= MIN_YEAR && y <= now + 1;
}

/**
 * Год из названия альбома. Возвращает 0, если года нет или он не похож на год.
 *
 * Порядок шаблонов важен: `(1987)` надёжнее, чем «просто четырёхзначное число»,
 * потому что в названиях бывают «Blade Runner 2049» и «2001: A Space Odyssey».
 * Год вне 1950..сейчас+1 отбрасывается — это номер части, а не год.
 */
export function yearFromAlbum(album) {
  const s = String(album || '');
  if (!s) return 0;
  const pats = [
    /\((\d{4})\)/,                                    // (1987)
    /\[(\d{4})\]/,                                    // [1995]
    /\b(\d{4})\s*(?:remaster|remastered|deluxe|edition|reissue|expanded)\b/i, // 2003 Remaster
    /[-–—]\s*(\d{4})\b/,                              // - 1995
    /\b(19\d{2}|20\d{2})\b/,                          // просто год в названии
  ];
  for (const re of pats) {
    const m = re.exec(s);
    if (!m) continue;
    const y = Number(m[1]);
    if (yearOk(y)) return y;
  }
  return 0;
}

/** Десятилетие: 1995 -> 1990. 0/мусор -> 0. */
export function decadeOf(year) {
  const y = Number(year) || 0;
  if (!yearOk(y)) return 0;
  return Math.floor(y / 10) * 10;
}

/** Подпись десятилетия для полки: 1990 -> '90-е', 2000 -> '2000-е'. */
export function decadeLabel(decade) {
  const d = Number(decade) || 0;
  if (d < 2000) return String(d).slice(2) + '-е';
  return String(d) + '-е';
}

// Порог станции: на выдачу в 24 трека нужно хотя бы вдвое больше, иначе
// «90-е» будет показывать одни и те же 20 треков. Эры с меньшим покрытием
// не показываем вовсе — полка, которая врёт про остальное, хуже её отсутствия.
export const ERA_STATION_MIN = 40;

/**
 * Список станций эр из счётчиков по десятилетиям.
 * @param {Map<number, {n: number, cover?: string}>|Array} counts
 */
export function eraStationList(counts, { min = ERA_STATION_MIN } = {}) {
  const map = counts instanceof Map ? counts : new Map(Object.entries(counts || {}).map(([k, v]) => [Number(k), v]));
  const out = [];
  for (const decade of [...map.keys()].sort((a, b) => a - b)) {
    const v = map.get(decade) || {};
    const n = Number(v.n) || 0;
    if (!decade || n < min) continue;
    const cover = v.cover || '';
    out.push({
      id: 'era:' + decade,
      name: decadeLabel(decade),
      kind: 'era',
      yearFrom: decade,
      yearTo: decade + 9,
      cover,
      image: cover,
      count: n,
    });
  }
  return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** GET JSON с User-Agent и повтором: без UA Deezer флапает UND_ERR_CONNECT_TIMEOUT. */
export async function fetchJson(url, { timeout = 15000, tries = 3 } = {}) {
  let last;
  for (let i = 0; i < tries; i += 1) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(timeout) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } catch (e) {
      last = e;
      await sleep(500 * (i + 1));
    }
  }
  throw last;
}

/** Год из Deezer по настоящему id трека. */
export async function deezerYear(id, fetchJsonImpl = fetchJson) {
  const j = await fetchJsonImpl('https://api.deezer.com/track/' + encodeURIComponent(String(id)));
  if (!j || j.error) return 0;
  return yearFromDate((j.album && j.album.release_date) || j.release_date || '');
}

/** Год из iTunes по id трека (lookup поддерживает пачку через запятую). */
export async function itunesYears(ids, fetchJsonImpl = fetchJson) {
  const out = new Map();
  const list = [...new Set(ids.map((x) => String(x || '').trim()).filter(Boolean))];
  for (let i = 0; i < list.length; i += ITUNES_CHUNK) {
    const chunk = list.slice(i, i + ITUNES_CHUNK);
    let j = null;
    try {
      j = await fetchJsonImpl('https://itunes.apple.com/lookup?id=' + chunk.join(',') + '&entity=song');
    } catch {
      continue;
    }
    for (const r of (j && j.results) || []) {
      const y = yearFromDate(r.releaseDate);
      if (y && r.trackId) out.set(String(r.trackId), y);
    }
    if (i + ITUNES_CHUNK < list.length) await sleep(300);
  }
  return out;
}

/** Год по поиску artist+title: только для треков без любого id. */
export async function searchYear(artist, title, fetchJsonImpl = fetchJson) {
  const q = (String(artist || '') + ' ' + String(title || '')).trim();
  if (!q) return 0;
  const url = 'https://itunes.apple.com/search?media=music&entity=song&limit=5&term=' + encodeURIComponent(q);
  try {
    const j = await fetchJsonImpl(url);
    const rows = (j && j.results) || [];
    // Сверяем и название, и артиста: у одноимённых треков (ремксы, каверы,
    // переиздания) годы разные, и первый результат без сверки даёт случайный год.
    const want = normTitle(title);
    const wantArtist = normTitle(artist);
    for (const r of rows) {
      if (want && normTitle(r.trackName) !== want) continue;
      const gotArtist = normTitle(r.artistName);
      if (wantArtist && gotArtist && !(gotArtist.includes(wantArtist) || wantArtist.includes(gotArtist))) continue;
      const y = yearFromDate(r.releaseDate);
      if (y) return y;
    }
  } catch { /* нет сети — год остаётся неизвестным */ }
  return 0;
}

/**
 * Год по поиску в Deezer — дешёвый обход лимита iTunes.
 *
 * iTunes отдаёт «Rate limit has been exceeded» уже после ~100 запросов с одного IP,
 * поэтому основной источник поиска — Deezer: у него лимит ~50 запросов в 5 секунд.
 * Год лежит не в треке, а в альбоме, поэтому ответы альбомов кэшируются:
 * на 3000 треков уникальных альбомов около двух тысяч, а не три тысячи.
 */
export async function deezerSearchYear(artist, title, { albumYears, fetchJsonImpl = fetchJson } = {}) {
  const want = normTitle(title);
  const wantArtist = normTitle(artist);
  if (!want) return 0;
  // Простой q=artist title, а НЕ artist:"X" track:"Y".
  // Расширенный синтаксис Deezer в /search молча отдаёт 0 результатов:
  // проверено на пяти треках, у которых обычный запрос находит всё.
  const q = (String(artist || '') + ' ' + String(title || '')).trim();
  const url = 'https://api.deezer.com/search?limit=5&q=' + encodeURIComponent(q);
  let j = null;
  try { j = await fetchJsonImpl(url); } catch { return 0; }
  const rows = (j && j.data) || [];
  for (const r of rows) {
    if (!r || !r.album) continue;
    // Сверяем и название, и артиста: одноимённые треки (ремксы, каверы,
    // переиздания) дают разные годы, и первый результат без сверки — лотерея.
    if (normTitle(r.title) !== want) continue;
    const gotArtist = normTitle(r.artist && r.artist.name);
    if (wantArtist && gotArtist && !(gotArtist.includes(wantArtist) || wantArtist.includes(gotArtist))) continue;
    const albumId = String(r.album.id || '');
    if (!albumId) continue;
    let y = albumYears ? albumYears.get(albumId) : undefined;
    if (y === undefined) {
      try {
        const al = await fetchJsonImpl('https://api.deezer.com/album/' + albumId);
        y = yearFromDate((al && al.release_date) || '');
      } catch { y = 0; }
      if (albumYears) albumYears.set(albumId, y);
    }
    if (y) return y;
  }
  return 0;
}

export function normTitle(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/\s*[([].*?[)\]]\s*/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Разбор `it:123` -> '123'. Настоящий deezer id -> ''. */
export function itunesIdOf(deezerId) {
  const s = String(deezerId || '');
  const m = /^it:(\d+)$/.exec(s);
  return m ? m[1] : '';
}

export function deezerIdOf(deezerId) {
  const s = String(deezerId || '');
  return /^\d+$/.test(s) ? s : '';
}

/**
 * Проходы бэкфилла по базе. Каждый проход идемпотентен: пишет только туда,
 * где год ещё 0, поэтому прогон можно прерывать и запускать заново.
 */
export async function backfill(db, {
  album = true, deezer = true, itunes = true, search = false, searchSource = 'deezer',
  limit = 0, concurrency = 4, log = () => {},
} = {}) {
  const stats = { album: 0, deezer: 0, itunes: 0, search: 0, failed: 0 };
  const setYear = db.prepare('UPDATE tracks SET release_year = ? WHERE id = ? AND (release_year IS NULL OR release_year = 0)');
  const write = (id, y, bucket) => {
    if (!y) return false;
    const r = setYear.run(y, id);
    if (Number(r.changes) > 0) { stats[bucket] += 1; return true; }
    return false;
  };

  if (album) {
    const rows = db.prepare("SELECT id, album FROM tracks WHERE (release_year IS NULL OR release_year = 0) AND album IS NOT NULL AND album <> ''").all();
    for (const r of rows) write(r.id, yearFromAlbum(r.album), 'album');
    log(`альбом: +${stats.album}`);
  }

  if (deezer) {
    let rows = db.prepare("SELECT id, deezer_id FROM tracks WHERE (release_year IS NULL OR release_year = 0) AND deezer_id IS NOT NULL AND deezer_id <> ''").all()
      .map((r) => ({ id: r.id, dz: deezerIdOf(r.deezer_id) }))
      .filter((r) => r.dz);
    if (limit) rows = rows.slice(0, limit);
    let done = 0;
    const queue = rows.slice();
    async function worker() {
      for (;;) {
        const r = queue.shift();
        if (!r) return;
        try {
          write(r.id, await deezerYear(r.dz), 'deezer');
        } catch { stats.failed += 1; }
        done += 1;
        if (done % 50 === 0) log(`deezer: ${done}/${rows.length}, +${stats.deezer}`);
      }
    }
    await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
    log(`deezer: +${stats.deezer}`);
  }

  if (itunes) {
    const rows = db.prepare("SELECT id, deezer_id FROM tracks WHERE (release_year IS NULL OR release_year = 0) AND deezer_id LIKE 'it:%'").all();
    const byItunes = new Map();
    for (const r of rows) {
      const it = itunesIdOf(r.deezer_id);
      if (!it) continue;
      if (!byItunes.has(it)) byItunes.set(it, []);
      byItunes.get(it).push(r.id);
    }
    const years = await itunesYears([...byItunes.keys()]);
    for (const [it, ids] of byItunes) {
      const y = years.get(it);
      if (!y) continue;
      for (const id of ids) write(id, y, 'itunes');
    }
    log(`itunes: +${stats.itunes}`);
  }

  if (search) {
    let rows = db.prepare("SELECT id, artist, title FROM tracks WHERE (release_year IS NULL OR release_year = 0)").all();
    if (limit) rows = rows.slice(0, limit);
    const albumYears = new Map();
    const useDeezer = searchSource !== 'itunes';
    let done = 0;
    const queue = rows.slice();
    async function worker() {
      for (;;) {
        const r = queue.shift();
        if (!r) return;
        try {
          const y = useDeezer
            ? await deezerSearchYear(r.artist, r.title, { albumYears })
            : await searchYear(r.artist, r.title);
          write(r.id, y, 'search');
        } catch { stats.failed += 1; }
        done += 1;
        if (done % 200 === 0) log(`поиск: ${done}/${rows.length}, +${stats.search}, альбомов в кэше ${albumYears.size}`);
        await sleep(useDeezer ? 60 : 120);
      }
    }
    await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
    log(`поиск: +${stats.search}`);
  }

  return stats;
}

/** Покрытие годами — то, что надо смотреть перед станциями эр. */
export function yearCoverage(db) {
  const total = Number(db.prepare('SELECT COUNT(*) AS n FROM tracks').get().n) || 0;
  const withYear = Number(db.prepare('SELECT COUNT(*) AS n FROM tracks WHERE release_year > 0').get().n) || 0;
  const byDecade = new Map();
  for (const r of db.prepare('SELECT (release_year / 10) * 10 AS d, COUNT(*) AS n FROM tracks WHERE release_year > 0 GROUP BY d ORDER BY d').all()) {
    byDecade.set(Number(r.d), { n: Number(r.n) });
  }
  return { total, withYear, share: total ? withYear / total : 0, byDecade };
}

const isMain = process.argv[1] && process.argv[1].endsWith('release-year.mjs');
if (isMain) {
  const args = new Set(process.argv.slice(2));
  const num = (name, def) => {
    const i = process.argv.indexOf(name);
    return i > 0 && process.argv[i + 1] ? Number(process.argv[i + 1]) : def;
  };
  const dbPath = (() => {
    const i = process.argv.indexOf('--db');
    return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : 'data/catalog.db';
  })();
  const db = openCatalog(dbPath);
  try {
    if (args.has('--stats')) {
      console.log(JSON.stringify({ ...yearCoverage(db), byDecade: Object.fromEntries(yearCoverage(db).byDecade) }, null, 2));
    } else {
      const only = args.has('--album') || args.has('--deezer') || args.has('--itunes') || args.has('--search');
      const opts = {
        album: !only || args.has('--album'),
        deezer: !only || args.has('--deezer'),
        itunes: !only || args.has('--itunes'),
        search: args.has('--search'),
        searchSource: (() => { const i = process.argv.indexOf('--search-source'); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : 'deezer'; })(),
        limit: num('--limit', 0),
        concurrency: num('--concurrency', 4),
        log: (m) => console.log(m),
      };
      if (args.has('--dry')) {
        const rows = db.prepare("SELECT album FROM tracks WHERE (release_year IS NULL OR release_year = 0) AND album IS NOT NULL AND album <> ''").all();
        const hits = rows.filter((r) => yearFromAlbum(r.album));
        console.log(`альбом: нашлось бы ${hits.length} из ${rows.length}`);
      } else {
        const stats = await backfill(db, opts);
        console.log('итог:', JSON.stringify(stats));
        const cov = yearCoverage(db);
        console.log(`покрытие: ${cov.withYear}/${cov.total} (${Math.round(cov.share * 100)}%)`);
        console.log('по десятилетиям:', Object.fromEntries(cov.byDecade));
      }
    }
  } finally {
    db.close?.();
  }
}
