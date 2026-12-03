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

/**
 * Жанры-якоря «тяжёлого». Список тоже короткий и по той же причине: широкий
 * размывает центроид. Хардкор здесь электронный (хардбасс, uptempo, rawstyle),
 * поэтому ось ловит «жёстко по звуку», а не «рок по метке».
 */
export const HEAVY_GENRES = ['metal', 'hard rock', 'hardcore']

const calmCache = new WeakMap()
const heavyCache = new WeakMap()

const isCalmGenre = (genre) => {
  const g = String(genre || '').trim().toLowerCase()
  if (!g) return false
  return CALM_GENRES.some((c) => g === c || g.includes(c))
}

const isHeavyGenre = (genre) => {
  const g = String(genre || '').trim().toLowerCase()
  if (!g) return false
  return HEAVY_GENRES.some((c) => g === c || g.includes(c))
}

/**
 * Центроид якорных треков — направление в пространстве эмбеддингов.
 *
 * Строки матрицы уже центрированы по среднему каталога и единичные, поэтому
 * сумма векторов якорей сама по себе есть направление; остаётся нормировать,
 * чтобы скалярное произведение попадало в -1..1.
 */
function buildAxis(m, isAnchor) {
  const { mat, dim, count, meta } = m
  const acc = new Float64Array(dim)
  let anchors = 0
  for (let i = 0; i < count; i += 1) {
    if (!isAnchor(meta[i] && meta[i].genre)) continue
    const off = i * dim
    for (let k = 0; k < dim; k += 1) acc[k] += mat[off + k]
    anchors += 1
  }
  if (anchors < MIN_ANCHORS) return null

  let norm = 0
  for (let k = 0; k < dim; k += 1) norm += acc[k] * acc[k]
  norm = Math.sqrt(norm)
  if (!(norm > 0)) return null
  const axis = new Float32Array(dim)
  for (let k = 0; k < dim; k += 1) axis[k] = acc[k] / norm
  return axis
}

/**
 * Кэш — WeakMap по объекту матрицы: matrixFor() создаёт новый объект при смене
 * отпечатка (досчитались векторы), значит ось пересчитается сама, без TTL и без
 * риска отдать устаревшую.
 */
function cachedAxis(cache, m, isAnchor) {
  if (!m || !m.mat || !m.dim || !m.count) return null
  const hit = cache.get(m)
  if (hit !== undefined) return hit
  const axis = buildAxis(m, isAnchor)
  cache.set(m, axis)
  return axis
}

/**
 * Ось спокойствия для матрицы каталога.
 *
 * @param {{mat: Float32Array, dim: number, count: number, meta: Array<{genre?:string}>}} m
 * @returns {Float32Array|null} единичный вектор в том же пространстве; null — якорей мало
 */
export function calmAxis(m) {
  return cachedAxis(calmCache, m, isCalmGenre)
}

/**
 * Ось тяжести: центроид метала, хард-рока и хардкора.
 *
 * Замер на каталоге: топ-40 этого направления — габбер, uptempo и rawstyle
 * (N-Vitral, Angerfist, Deadly Guns, Partyraiser, Bumloco), дальний край —
 * поп-баллады (Men I Trust, Hozier, Charlie Puth). В топ-100 только 65 треков
 * помечены тяжёлым жанром, остальные лежат в Dance и Electronic: ось находит
 * жёсткое там, где метка врёт.
 *
 * Это НЕ противоположность оси спокойствия, у неё свой центроид. Громкий край
 * спокойствия — танцевальный хардтекк, а не габбер, поэтому одной осью
 * «Вечеринка» и «Тяжёлое» не разводятся.
 */
export function heavyAxis(m) {
  return cachedAxis(heavyCache, m, isHeavyGenre)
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

/** Единичный вектор, противоположный данному (направление «наоборот»). */
export function negateAxis(axis) {
  if (!axis || !axis.length) return null
  const out = new Float32Array(axis.length)
  for (let k = 0; k < axis.length; k += 1) out[k] = -axis[k]
  return out
}

/**
 * Составляющая a, ортогональная b: «a, но без примеси b».
 *
 * Нужна, чтобы развести «энергичное» и «тяжёлое». Громкий край оси спокойствия
 * и ось тяжести не ортогональны (косинус 0.28): без вычитания «Вечеринка»
 * набирала хардтекк и хардстайл — ровно то, что должно звучать в «Тяжёлом».
 * После вычитания остаётся танцевальная энергия без жёсткости: Calvin Harris,
 * Tiësto, David Guetta, Don Diablo, Charli xcx.
 *
 * strength больше 1 — вычитать с запасом. Замер по «Вечеринке»: при strength 1
 * в топ-40 четыре хардтекк-трека, при 2.5 — два, при 3 — один. Дальше начинается
 * поп без энергии: при 4 в топ-40 ноль жёсткого, но и танцевального меньше.
 * Хардтекк ловится именно запасом, потому что он помечен Dance и ось тяжести
 * его не видит.
 *
 * @param {ArrayLike<number>} a направление, которое оставляем
 * @param {ArrayLike<number>} b направление, примесь которого убираем
 * @param {{strength?: number}} [opts]
 * @returns {Float32Array|null} единичный вектор; null — вход вырожден
 */
export function orthogonalAxis(a, b, { strength = 1 } = {}) {
  if (!a || !b || !a.length || a.length !== b.length) return null
  let proj = 0
  for (let k = 0; k < a.length; k += 1) proj += a[k] * b[k]
  proj *= Number(strength) || 1
  const out = new Float32Array(a.length)
  let norm = 0
  for (let k = 0; k < a.length; k += 1) {
    const v = a[k] - proj * b[k]
    out[k] = v
    norm += v * v
  }
  norm = Math.sqrt(norm)
  if (!(norm > 0)) return null
  for (let k = 0; k < a.length; k += 1) out[k] /= norm
  return out
}

/** Треки по произвольной оси: самое «сильное» направление первым. */
export function rankedByAxis(m, axis, { limit = 200 } = {}) {
  if (!m || !axis) return []
  const out = []
  for (let i = 0; i < m.count; i += 1) out.push({ i, energy: energyAt(m, axis, i) })
  out.sort((a, b) => b.energy - a.energy)
  return out.slice(0, Math.max(0, limit))
}

/**
 * Ось станции с поправкой на её собственную историю.
 *
 * Ось отвечает на «как это должно звучать», но что человек слушает ИМЕННО
 * на этой станции — отдельный сигнал, и он должен сдвигать выдачу внутри
 * направления, а не отменять его. Поэтому вес памяти ограничен: при
 * evidence >= 30 он упирается в MAX_SHARE, дальше ось уже не двигается.
 *
 * Раньше на осевых станциях профиль отключался целиком (seedVec заменял его
 * в rankCatalog), и память станций из cb4d0d6 работала только у станций без
 * оси. Здесь она возвращается — но с потолком, чтобы «Для сна» не уехала в
 * хардстайл после пары случайных прослушиваний.
 *
 * @param {Float32Array} axis ось станции (уже в центрированном пространстве)
 * @param {Float32Array} profile профиль станции (тоже центрированный)
 * @param {{evidence?: number, maxShare?: number}} [opts]
 * @returns {Float32Array|null} единичный вектор; null — вход вырожден
 */
export function blendAxis(axis, profile, { evidence = 0, maxShare = 0.4 } = {}) {
  if (!axis || !axis.length) return null
  if (!profile || profile.length !== axis.length) return axis
  const ev = Math.max(0, Number(evidence) || 0)
  if (!ev) return axis
  // 30 событий — вес упирается в потолок. Медленный старт: два прослушивания
  // не должны переставлять станцию.
  const w = Math.min(maxShare, ev / 75)
  if (!(w > 0)) return axis
  const out = new Float32Array(axis.length)
  let norm = 0
  for (let k = 0; k < axis.length; k += 1) {
    const v = axis[k] * (1 - w) + (Number(profile[k]) || 0) * w
    out[k] = v
    norm += v * v
  }
  norm = Math.sqrt(norm)
  if (!(norm > 0)) return axis
  for (let k = 0; k < axis.length; k += 1) out[k] /= norm
  return out
}
