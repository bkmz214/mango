// Плоская матрица векторов каталога: одна аллокация на каталог вместо чтения
// всех строк на каждый запрос. Раньше `listWithVectors` на 50k поднимал 571 МБ RSS
// и 518 мс на каждый `/wave` (замер Фазы A).

// Анизотропия: у MuQ-векторов есть общее направление (норма среднего = 68% от типичной
// нормы вектора). Из-за него косинус случайной пары ~0.46, а не 0, и вся выдача сжата
// в узкий конус. Центрирование по среднему убирает это направление: медиана становится
// ~0, разброс p10-p90 растёт с 0.51 до 0.74, и ранжирование начинает видеть разницу.
// WAVE_CENTER=0 возвращает прежнее поведение без правки кода.
const CENTER = process.env.WAVE_CENTER !== '0'

const memo = new WeakMap(); // db -> { stamp, ids, dim, mat, invNorms, meta, mean, centered }

/**
 * Матрица векторов для открытого каталога. Кэш привязан к объекту db и к «отпечатку»
 * таблицы vectors (количество + максимальный track_id), поэтому новый трек виден
 * без перезапуска, а повторные запросы ничего не читают из БД.
 */
export function matrixFor(db, opts = {}) {
  const t0 = Date.now();
  try {
    return matrixForImpl(db, opts);
  } finally {
    globalThis.__perf?.record('matrixFor', Date.now() - t0);
  }
}

function matrixForImpl(db, { maxAgeMs = 30000 } = {}) {
  const cached = memo.get(db);
  if (cached && Date.now() - cached.at < maxAgeMs) return cached;
  const info = db.prepare('SELECT COUNT(*) AS n, COALESCE(MAX(track_id), 0) AS mx FROM vectors').get();
  const stamp = `${info.n}:${info.mx}`;
  // Пока идёт досчёт векторов, отпечаток меняется после каждого трека. Перестраивать
  // матрицу на каждый запрос — это +800 мс к каждой волне (поймано /perf). Поэтому
  // изменения подхватываем не чаще раза в maxAgeMs.
  if (cached && cached.stamp === stamp) return cached;

  const query = db
    .prepare(
      `SELECT t.id, t.artist, t.title, t.album, t.preview_url, t.cover_url, t.deezer_id, t.popularity, t.genre, t.tag, t.duration, COALESCE(t.trend_rank, 0) AS trend_rank, COALESCE(t.release_year, 0) AS release_year, v.dim, v.vec
       FROM tracks t JOIN vectors v ON v.track_id = t.id
       ORDER BY t.id`,
    );
  query.setReturnArrays(true);
  let n = 0;
  let dim = 0;
  let mat = new Float32Array(0);
  const meta = [];

  // Первый проход: сырые векторы и средний вектор по каталогу.
  let mean = CENTER ? new Float64Array(0) : null;
  for (const [id, artist, title, album, preview_url, cover_url, deezer_id, popularity, genre, tag, duration, trend, year, size, buf] of query.iterate()) {
    if (!n) {
      dim = size;
      if (mean) mean = new Float64Array(dim);
      // Одна матрица для Hub и worker. После нормализации — только чтение.
      mat = new Float32Array(new SharedArrayBuffer(info.n * dim * 4));
    }
    // Другой процесс успел добавить вектор между COUNT и SELECT.
    if (n >= info.n) return matrixForImpl(db, { maxAgeMs: 0 });
    const src = new Float32Array(buf.buffer, buf.byteOffset, size);
    const off = n * dim;
    for (let k = 0; k < dim; k += 1) {
      const v = k < src.length ? src[k] : 0;
      mat[off + k] = v;
      if (mean) mean[k] += v;
    }
    meta.push({ id, artist, title, album, preview_url, cover_url, deezer_id, popularity, genre, tag, duration,
      trend_rank: Number(trend) || 0, release_year: Number(year) || 0 });
    n++;
  }
  const ids = Int32Array.from(meta, row => row.id);
  const invNorms = new Float32Array(n);
  if (mean) for (let k = 0; k < dim; k += 1) mean[k] /= n;

  // Второй проход: убираем общее направление и нормируем строки.
  // Центрированные строки сразу единичные, поэтому invNorms = 1.
  for (let i = 0; i < n; i += 1) {
    const off = i * dim;
    let norm = 0;
    if (mean) {
      for (let k = 0; k < dim; k += 1) {
        const v = mat[off + k] - mean[k];
        mat[off + k] = v;
        norm += v * v;
      }
    } else {
      for (let k = 0; k < dim; k += 1) norm += mat[off + k] * mat[off + k];
    }
    if (norm > 0) {
      const inv = 1 / Math.sqrt(norm);
      if (mean) for (let k = 0; k < dim; k += 1) mat[off + k] *= inv;
      invNorms[i] = mean ? 1 : inv;
    } else {
      invNorms[i] = 0;
    }
  }

  const data = { stamp, ids, dim, mat, invNorms, meta, count: n, at: Date.now(), mean, centered: Boolean(mean) };
  memo.set(db, data);
  return data;
}

/**
 * Перевести произвольный (сырой) вектор в то же пространство, что и строки матрицы.
 * Если матрица центрирована — вычитаем среднее и нормируем. Иначе отдаём как есть:
 * тогда cosineAt сам посчитает норму.
 *
 * Возвращает null, если вектор вырождается (совпал со средним) — вызывающий обязан
 * откатиться на сырой вектор, иначе получит нулевое направление.
 */
export function centerVector(m, vec) {
  if (!vec || !vec.length) return null
  if (!m.centered) return vec
  const dim = m.dim
  const mean = m.mean
  const out = new Float32Array(dim)
  let norm = 0
  let rawNorm = 0
  for (let k = 0; k < dim; k += 1) {
    const v = Number(vec[k]) || 0
    const c = v - mean[k]
    out[k] = c
    norm += c * c
    rawNorm += v * v
  }
  // Вектор, почти совпавший со средним, после центрирования теряет смысл.
  if (!(norm > 1e-12) || norm < rawNorm * 1e-6) return null
  const inv = 1 / Math.sqrt(norm)
  for (let k = 0; k < dim; k += 1) out[k] *= inv
  return out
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

// Профиль общий для всех строк. Сохраняем порядок сложения и точность Number.
export function profileCosine(m, vec) {
  const values = new Float64Array(m.dim);
  let norm = 0;
  for (let k = 0; k < m.dim; k++) {
    const b = values[k] = Number(vec[k]) || 0;
    norm += b * b;
  }
  norm = Math.sqrt(norm);
  const { mat, dim, invNorms } = m;
  return i => {
    let dot = 0;
    const off = i * dim;
    for (let k = 0; k < dim; k++) dot += mat[off + k] * values[k];
    return norm === 0 ? 0 : (dot * invNorms[i]) / norm;
  };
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
