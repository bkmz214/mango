import { DatabaseSync } from 'node:sqlite'
import { ensureTrackColumns } from './schema.mjs';

const NOISE = /\b(feat|ft|prod|remaster|remastered|remastere|version|edit|official|audio|lyrics|lyric|live|mono|stereo)\b/g;

function catalogKey(artist, title, legacy = false) {
  const norm = (s, recording = false) =>
    String(s || '')
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/\(([^)]*)\)|\[([^\]]*)\]/g, (_, round, square) => {
        const tag = (round ?? square).trim();
        if (!recording || /^(?:(?:feat|ft|prod)\b.*|(?:\d{4}\s+)?remaster(?:ed)?(?:\s+\d{4})?|(?:official\s+)?(?:music video|video|audio|lyrics?))$/.test(tag)) return ' ';
        return ` ${tag} `;
      })
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(recording ? /\b(feat|ft|prod|remaster|remastered|remastere|official|audio|lyrics?|mono|stereo)\b/g : NOISE, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  return `${norm(artist)}|${norm(title, !legacy)}`;
}

export function normalizeKey(artist, title) {
  return catalogKey(artist, title);
}

// В старой базе ключ без скобок может быть занят другой версией.
// Проверяем исходное название и используем только индексированные запросы.
function lookupRecording(db, artist, title) {
  const key = normalizeKey(artist, title);
  const query = db.prepare('SELECT id, artist, title, album, cover_url, preview_url FROM tracks WHERE key = ?');
  const exact = query.get(key);
  const matches = row => row && normalizeKey(row.artist, row.title) === key;
  if (matches(exact)) return { key, row: exact };
  const legacy = catalogKey(artist, title, true);
  const base = catalogKey(artist, String(title).split(/\s+[-–—]\s+/)[0], true);
  for (const candidate of new Set([legacy, base])) {
    if (candidate === key) continue;
    const old = query.get(candidate);
    if (matches(old)) return { key: candidate, row: old };
  }
  if (!exact) return { key, row: null };
  const alternate = `${key}|recording`;
  return { key: alternate, row: query.get(alternate) || null };
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS tracks (
  id INTEGER PRIMARY KEY,
  deezer_id TEXT UNIQUE,
  artist TEXT NOT NULL,
  title TEXT NOT NULL,
  album TEXT,
  preview_url TEXT,
  cover_url TEXT,
  genre TEXT,
  tag TEXT,
  popularity INTEGER DEFAULT 0,
  key TEXT UNIQUE NOT NULL,
  added_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS vectors (
  track_id INTEGER PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
  dim INTEGER NOT NULL,
  vec BLOB NOT NULL,
  model TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS tracks_key_idx ON tracks(key);
`;

/** Открывает (и при первом вызове создаёт) каталог. */
export function openCatalog(path) {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA synchronous = NORMAL');
  db.exec(SCHEMA);
  // Колонки, добавленные после первого релиза. Тот же список применяет миграция
  // версии 1 в tools/schema.mjs — здесь он нужен для базы, созданной с нуля.
  ensureTrackColumns(db);
  return db;
}

/**
 * Добавляет трек, если такого ключа ещё нет.
 * @returns {{ id: number, inserted: boolean }}
 */
export function upsertTrack(db, { deezer_id = null, artist, title, album = null, preview_url = null, cover_url = null, genre = null, tag = null, popularity = 0, release_year = null, duration = null }) {
  const seconds = Number.isFinite(duration) && duration > 0 ? duration : null;
  const source = findByDeezerId(db, deezer_id);
  if (source && normalizeKey(source.artist, source.title) !== normalizeKey(artist, title)) {
    return { id: source.id, inserted: false };
  }
  const { key, row: found } = source ? { row: source } : lookupRecording(db, artist, title);
  if (found) {
    db.prepare('UPDATE tracks SET preview_url = COALESCE(?, preview_url), cover_url = COALESCE(?, cover_url), genre = COALESCE(?, genre), tag = COALESCE(?, tag), popularity = MAX(popularity, ?), release_year = COALESCE(?, release_year), duration = COALESCE(?, duration) WHERE id = ?')
      .run(preview_url, cover_url, genre, tag, popularity, release_year, source ? seconds : null, found.id)
    return { id: found.id, inserted: false };
  }
  const now = Math.floor(Date.now() / 1000);
  const info = db
    .prepare('INSERT INTO tracks (deezer_id, artist, title, album, preview_url, cover_url, genre, tag, popularity, key, added_at, release_year, duration) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(deezer_id, artist, title, album, preview_url, cover_url, genre, tag, popularity, key, now, Number(release_year) || 0, seconds);
  return { id: Number(info.lastInsertRowid), inserted: true };
}

/** Год выпуска: 0 — неизвестен. Ставится бэкфиллом (tools/release-year.mjs). */
export function setReleaseYear(db, trackId, year) {
  const y = Math.floor(Number(year) || 0);
  if (y < 1900 || y > 2100) return false;
  db.prepare('UPDATE tracks SET release_year = ? WHERE id = ?').run(y, trackId);
  return true;
}

export function setVector(db, trackId, vec, model = 'unknown') {
  const f32 = vec instanceof Float32Array ? vec : Float32Array.from(vec);
  const buf = Buffer.from(f32.buffer, f32.byteOffset, f32.byteLength);
  db.prepare(
    `INSERT INTO vectors (track_id, dim, vec, model, created_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(track_id) DO UPDATE SET dim = excluded.dim, vec = excluded.vec, model = excluded.model, created_at = excluded.created_at`,
  ).run(trackId, f32.length, buf, model, Math.floor(Date.now() / 1000));
}

/** @returns {Float32Array|null} */
const vectorStatements = new WeakMap();
function vectorStatement(db) {
  let stmt = vectorStatements.get(db);
  if (!stmt) {
    stmt = db.prepare('SELECT dim, vec FROM vectors WHERE track_id = ?');
    vectorStatements.set(db, stmt);
  }
  return stmt;
}

export function getVector(db, trackId) {
  const row = vectorStatement(db).get(trackId);
  if (!row) return null;
  const buf = Buffer.from(row.vec);
  return new Float32Array(buf.buffer, buf.byteOffset, row.dim);
}

export function countWithVectors(db) {
  return Number(db.prepare('SELECT COUNT(*) AS n FROM vectors').get().n);
}

export function countTracks(db) {
  return Number(db.prepare('SELECT COUNT(*) AS n FROM tracks').get().n);
}

/**
 * Отметить трек как тренд: место в чарте и время снятия.
 * rank = 0 — снять отметку (трек выпал из всех чартов).
 */
export function setTrend(db, trackId, rank, at = Math.floor(Date.now() / 1000)) {
  db.prepare('UPDATE tracks SET trend_rank = ?, trend_at = ? WHERE id = ?')
    .run(Math.max(0, Number(rank) || 0), Math.floor(Number(at) || 0), trackId);
}

/**
 * Живые тренды каталога: id -> вес 0..1 (чем выше в чарте, тем ближе к 1).
 * Отдаём именно вес, а не ранг: ранжировщик не должен знать, из какого чарта цифра.
 */
export function liveTrends(db, { now = Date.now(), days = 7 } = {}) {
  const out = new Map();
  const cutoff = Math.floor(now / 1000) - days * 86400;
  let rows = [];
  try {
    rows = db.prepare('SELECT id, trend_rank FROM tracks WHERE trend_rank > 0 AND trend_at >= ?').all(cutoff);
  } catch {
    return out;
  }
  // Нормируем по лучшему месту в выборке: топ-1 = 1, хвост чарта — около нуля.
  const best = rows.reduce((m, r) => (m === 0 || r.trend_rank < m ? r.trend_rank : m), 0) || 1;
  const worst = rows.reduce((m, r) => Math.max(m, r.trend_rank), best) || best;
  const span = Math.max(1, worst - best);
  for (const r of rows) out.set(Number(r.id), Math.round((1 - (r.trend_rank - best) / span) * 1000) / 1000);
  return out;
}

/** Треки, у которых нет вектора и есть превью. */
export function listMissingVectors(db, limit = 50) {
  return db
    .prepare('SELECT id, artist, title, preview_url FROM tracks WHERE preview_url IS NOT NULL AND id NOT IN (SELECT track_id FROM vectors) LIMIT ?')
    .all(limit);
}

/** Трек по нормализованному ключу artist+title: нужен для обложек локальных треков. */
export function findByKey(db, artist, title) {
  if (!db) return null;
  try {
    return lookupRecording(db, artist, title).row;
  } catch {
    return null;
  }
}

/**
 * Трек по id источника (Deezer/iTunes).
 *
 * Нужен там, где название в одном источнике искажено и поиск по ключу промахивается:
 * в чарте Apple мат зацензурен («так п***й»), а в базе Deezer трек лежит под
 * настоящим названием («так похуй»). Ключи у них разные, а deezer_id — один,
 * и колонка UNIQUE: вторую строку с тем же id вставить нельзя.
 */
export function findByDeezerId(db, deezerId) {
  if (!db || !deezerId) return null;
  try {
    return db.prepare('SELECT id, artist, title, album, cover_url, preview_url FROM tracks WHERE deezer_id = ?').get(String(deezerId)) || null;
  } catch {
    return null;
  }
}

/** Все треки с векторами: id, artist, title, album, preview_url, vec. */
export function listWithVectors(db) {
  const rows = db
    .prepare(
      `SELECT t.id, t.artist, t.title, t.album, t.preview_url, t.cover_url, t.genre, t.tag, t.deezer_id, t.popularity, t.release_year, v.dim, v.vec
       FROM tracks t JOIN vectors v ON v.track_id = t.id`,
    )
    .all();
  return rows.map((r) => {
    const buf = Buffer.from(r.vec);
    return { ...r, vec: new Float32Array(buf.buffer, buf.byteOffset, r.dim) };
  });
}
