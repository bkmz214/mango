/**
 * tools/energy-axis.mjs — ось «спокойное ↔ энергичное» из аудио-эмбеддингов.
 *
 * Зачем. Станции занятий («Для сна», «Для тренировки») отбирали треки по
 * названию жанра, а жанры в каталоге отражают то, откуда трек приехал, а не то,
 * как он звучит. Замер на этой библиотеке: спокойных жанров почти нет —
 * Ambient 2, New Age 2, Easy Listening 1, Lounge 2, Classical 2, Instrumental 34,
 * то есть ~44 трека из 4731 (0.9%). Поэтому «Для сна» физически не могла
 * набрать спокойного и уходила в общий профиль — в хип-хоп и глитч.
 *
 * Но эмбеддинг знает, как трек звучит. Если взять центроид треков, которые
 * ТОЧНО спокойные по жанру (47 штук — якорей хватает), то ближайшими к нему во
 * всём каталоге оказываются лоу-фай и эмбиент (FM STAR, Kainbeats, softy,
 * Bcalm, Casiio), а самыми далёкими — хардстайл и хардбасс. Направление в
 * пространстве есть, и оно осмысленное.
 *
 * Отсюда ось: energy = косинус к центроиду спокойного. +1 — очень спокойное,
 * -1 — максимально энергичное. Никаких порогов в жанрах, никакого ручного
 * списка артистов: ось считается из данных и пересчитывается вместе с матрицей.
 *
 * Важная деталь замера: из топ-100 спокойного по оси только 26 помечены
 * «спокойным» жанром, остальные 74 лежат в Electronic, Hip-Hop/Rap и
 * Instrumental. То есть жанры не просто неточны — они прятали ту спокойную
 * музыку, которая в каталоге была.
 *
 * Модуль работает по готовой матрице из vector-cache.mjs: строки там уже
 * центрированы по среднему каталога и нормированы, поэтому energy — обычное
 * скалярное произведение.
 */

/**
 * Жанры-якоря. Только те, что действительно означают «тихо и без надрыва».
 * Список намеренно короткий: широкий размывает центроид и тянет в него поп.
 */
export const CALM_GENRES = [
  'ambient',
  'new age',
  'easy listening',
  'lounge',
  'classical',
  'instrumental',
  'piano',
  'downtempo',
]

/** Меньше этого числа якорей ось строить нельзя: центроид будет случайным. */
export const MIN_ANCHORS = 8

const axisCache = new WeakMap()

const isCalmGenre = (genre) => {
  const g = String(genre || '').trim().toLowerCase()
  if (!g) return false
  return CALM_GENRES.some((c) => g === c || g.includes(c))
}

/**
 * Ось спокойствия для матрицы каталога.
 *
 * Кэш — WeakMap по объекту матрицы: matrixFor() создаёт новый объект при смене
 * отпечатка (досчитались векторы), значит ось пересчитается сама, без TTL и без
 * риска отдать устаревшую.
 *
 * @param {{mat: Float32Array, dim: number, count: number, meta: Array<{genre?:string}>}} m
 * @returns {Float32Array|null} единичный вектор в том же пространстве; null — якорей мало
 */
export function calmAxis(m) {
  if (!m || !m.mat || !m.dim || !m.count) return null
  const hit = axisCache.get(m)
  if (hit !== undefined) return hit

  const { mat, dim, count, meta } = m
  const acc = new Float64Array(dim)
  let anchors = 0
  for (let i = 0; i < count; i += 1) {
    if (!isCalmGenre(meta[i] && meta[i].genre)) continue
    const off = i * dim
    for (let k = 0; k < dim; k += 1) acc[k] += mat[off + k]
    anchors += 1
  }
  if (anchors < MIN_ANCHORS) {
    axisCache.set(m, null)
    return null
  }

  // Строки матрицы уже единичные, поэтому сумма сама по себе — направление;
  // нормируем, чтобы energy попадала в -1..1.
  let norm = 0
  for (let k = 0; k < dim; k += 1) norm += acc[k] * acc[k]
  norm = Math.sqrt(norm)
  if (!(norm > 0)) {
    axisCache.set(m, null)
    return null
  }
  const axis = new Float32Array(dim)
  for (let k = 0; k < dim; k += 1) axis[k] = acc[k] / norm
  axisCache.set(m, axis)
  return axis
}

/** Сколько треков каталога стали якорями оси. Нужно для диагностики и тестов. */
export function anchorCount(m) {
  if (!m || !m.meta) return 0
  let n = 0
  for (let i = 0; i < m.meta.length; i += 1) if (isCalmGenre(m.meta[i] && m.meta[i].genre)) n += 1
  return n
}

/**
 * Энергия трека по индексу строки матрицы. Строка уже центрирована и нормирована.
 * @returns {number} от -1 (максимально энергичное) до +1 (максимально спокойное)
 */
export function energyAt(m, axis, i) {
  if (!m || !axis || i < 0 || i >= m.count) return 0
  const off = i * m.dim
  let s = 0
  for (let k = 0; k < m.dim; k += 1) s += axis[k] * m.mat[off + k]
  return s
}

/**
 * Энергия произвольного сырого вектора (не из матрицы) — например, вектора
 * трека из библиотеки. Вектор центрируется по среднему каталога, как строки
 * матрицы: иначе косинус считался бы в другом пространстве и был бы мусором.
 *
 * @param {{dim:number, mean:Float64Array|null, centered:boolean}} m
 * @param {Float32Array} axis
 * @param {ArrayLike<number>} vec сырой вектор (512 чисел)
 * @returns {number} от -1 до +1; 0, если вектор вырожден
 */
export function energyOf(m, axis, vec) {
  if (!m || !axis || !vec || !vec.length) return 0
  const dim = Math.min(m.dim, vec.length)
  const mean = m.centered ? m.mean : null
  let norm = 0
  let s = 0
  for (let k = 0; k < dim; k += 1) {
    const v = Number(vec[k]) || 0
    const c = mean ? v - mean[k] : v
    norm += c * c
    s += axis[k] * c
  }
  if (!(norm > 0)) return 0
  return s / Math.sqrt(norm)
}

/** Пул треков станции по оси: индексы строк в порядке «самое X сначала». */
export function rankedByEnergy(m, axis, { min = -1, max = 1, limit = 200, direction = 'calm' } = {}) {
  if (!m || !axis) return []
  const out = []
  for (let i = 0; i < m.count; i += 1) {
    const e = energyAt(m, axis, i)
    if (e < min || e > max) continue
    out.push({ i, energy: e })
  }
  out.sort((a, b) => (direction === 'calm' ? b.energy - a.energy : a.energy - b.energy))
  return out.slice(0, Math.max(0, limit))
}
