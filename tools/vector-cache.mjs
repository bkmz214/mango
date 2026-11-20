// Плоская матрица векторов каталога: одна аллокация на каталог вместо чтения
// всех строк на каждый запрос. Раньше `listWithVectors` на 50k поднимал 571 МБ RSS
// и 518 мс на каждый `/wave` (замер Фазы A).

const memo = new WeakMap(); // db -> { stamp, ids, dim, mat, invNorms, meta }

/**
 * Матрица векторов для открытого каталога. Кэш привязан к объекту db и к «отпечатку»
 * таблицы vectors (количество + максимальный track_id), поэтому новый трек виден
 * без перезапуска, а повторные запросы ничего не читают из БД.
 */
export function matrixFor(db, { maxAgeMs = 30000 } = {}) {
  const info = db.prepare('SELECT COUNT(*) AS n, COALESCE(MAX(track_id), 0) AS mx FROM vectors').get();
  const stamp = `${info.n}:${info.mx}`;
  const cached = memo.get(db);
  // Пока идёт досчёт векторов, отпечаток меняется после каждого трека. Перестраивать
  // матрицу на каждый запрос — это +800 мс к каждой волне (поймано /perf). Поэтому
  // изменения подхватываем не чаще раза в maxAgeMs.
  if (cached && (cached.stamp === stamp || Date.now() - cached.at < maxAgeMs)) return cached;

  const rows = db
    .prepare(
      `SELECT t.id, t.artist, t.title, t.album, t.preview_url, t.cover_url, t.deezer_id, t.popularity, t.genre, t.tag, v.dim, v.vec
       FROM tracks t JOIN vectors v ON v.track_id = t.id
       ORDER BY t.id`,
    )
    .all();

  const n = rows.length;
  const dim = n ? rows[0].dim : 0;
  const mat = new Float32Array(n * dim);
  const invNorms = new Float32Array(n);
  const ids = new Int32Array(n);
  const meta = new Array(n);

  for (let i = 0; i < n; i += 1) {
    const r = rows[i];
    const buf = Buffer.from(r.vec);
    const src = new Float32Array(buf.buffer, buf.byteOffset, r.dim);
    let norm = 0;
    const off = i * dim;
    for (let k = 0; k < dim; k += 1) {
      const v = k < src.length ? src[k] : 0;
      mat[off + k] = v;
      norm += v * v;
    }
    invNorms[i] = norm > 0 ? 1 / Math.sqrt(norm) : 0;
    ids[i] = r.id;
    meta[i] = {
      id: r.id,
      artist: r.artist,
      title: r.title,
      album: r.album,
      preview_url: r.preview_url,
      cover_url: r.cover_url,
      deezer_id: r.deezer_id,
      popularity: r.popularity,
      genre: r.genre,
      tag: r.tag,
    };
  }

  const data = { stamp, ids, dim, mat, invNorms, meta, count: n, at: Date.now() };
  memo.set(db, data);
  return data;
}

/** Косинус между строкой матрицы i и произвольным вектором. */
export function cosineAt(m, i, vec) {
  const dim = m.dim;
  const off = i * dim;
  let dot = 0;
  let nb = 0;
  for (let k = 0; k < dim; k += 1) {
    const b = Number(vec[k]) || 0;
    dot += m.mat[off + k] * b;
    nb += b * b;
  }
  if (nb === 0) return 0;
  return (dot * m.invNorms[i]) / Math.sqrt(nb);
}

/** Косинус между двумя строками матрицы. */
export function cosinePair(m, i, j) {
  const dim = m.dim;
  const a = i * dim;
  const b = j * dim;
  let dot = 0;
  for (let k = 0; k < dim; k += 1) dot += m.mat[a + k] * m.mat[b + k];
  return dot * m.invNorms[i] * m.invNorms[j];
}

/** Сбросить кэш (тесты и ручное обновление). */
export function forgetMatrix(db) {
  memo.delete(db);
}
