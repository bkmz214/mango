/**
 * Годы выпуска как мягкий сигнал волны.
 *
 * Зачем: у человека есть привычный диапазон лет — он слушает не «всё подряд»,
 * а определённую эпоху. Это не про возраст (возрастную полку «твоя юность»
 * не делаем: без даты рождения это гадание), а про то, что видно в истории.
 *
 * Три решения, и все три важны:
 *
 * 1. **Только поднимаем, никогда не наказываем.** Десятилетие, которого в
 *    профиле больше, чем в каталоге, получает добавку до YEAR_BONUS_MAX.
 *    Всё остальное остаётся как есть — волна не перестаёт давать новое.
 * 2. **Сравниваем с каталогом, а не с равномерностью.** Тот же довод, что у
 *    языка: сравнение с равномерностью просто закрепляло бы перекос каталога
 *    (в нём 46% двадцатых), а человеку нужна его доля, а не «побольше всего».
 * 3. **Трек без года — нейтрален, а не наказан.** Год известен у 85% каталога;
 *    остальные 15% не должны проваливаться в выдаче только из-за отсутствия
 *    метаданных. Добавка 0 — это «не знаю», и оно не хуже «знаю».
 *
 * Единица — десятилетие, а не точный год: на истории в 82 события с годом
 * точные годы были бы шумом. Десятилетие ещё и совпадает с полкой «Эпохи»,
 * так что сигнал и станции говорят на одном языке.
 */

/** Десятилетие года: 1995 -> 1990. 0/мусор -> 0. */
export function decadeOfYear(year) {
  const y = Number(year) || 0
  if (y < 1900 || y > 2100) return 0
  return Math.floor(y / 10) * 10
}

/** Подпись десятилетия: 1990 -> '90-е', 2000 -> '2000-е'. */
export function decadeName(decade) {
  const d = Number(decade) || 0
  if (!d) return ''
  return d < 2000 ? String(d).slice(2) + '-е' : String(d) + '-е'
}

/**
 * Профиль по десятилетиям из истории.
 *
 * @param {Array} events      события /listen
 * @param {(ev) => number} weightFn   вес события (eventWeight)
 * @param {(ev) => number} yearOf     год трека события; 0 — неизвестен
 * @returns {Map<number, number>} десятилетие -> вес
 */
export function yearProfile(events, weightFn, yearOf) {
  const weigh = typeof weightFn === 'function' ? weightFn : () => 1
  const yearFor = typeof yearOf === 'function' ? yearOf : () => 0
  const out = new Map()
  for (const ev of Array.isArray(events) ? events : []) {
    const w = Number(weigh(ev)) || 0
    if (w <= 0) continue
    const d = decadeOfYear(yearFor(ev))
    if (!d) continue
    out.set(d, (out.get(d) || 0) + w)
  }
  return out
}

/** Доли десятилетий: 0..1. Пустой профиль — пустая карта. */
export function yearShares(profile) {
  const entries = [...(profile instanceof Map ? profile.entries() : Object.entries(profile || {}))]
    .filter(([, w]) => Number(w) > 0)
  const total = entries.reduce((a, [, w]) => a + Number(w), 0)
  const out = new Map()
  if (!total) return out
  for (const [d, w] of entries) out.set(Number(d), Number(w) / total)
  return out
}

/**
 * Доли десятилетий в каталоге. Считается по метаданным матрицы: они уже
 * в памяти, поэтому запрос волны не ходит в базу лишний раз.
 *
 * Треки без года в знаменатель НЕ входят: иначе доля каждого десятилетия
 * зависела бы от полноты метаданных, и по мере бэкфилла буст бы полз сам.
 */
export function catalogYearShares(rows) {
  const counts = new Map()
  let total = 0
  for (const row of Array.isArray(rows) ? rows : []) {
    const d = decadeOfYear(row && row.release_year)
    if (!d) continue
    counts.set(d, (counts.get(d) || 0) + 1)
    total += 1
  }
  const out = new Map()
  if (!total) return out
  for (const [d, n] of counts) out.set(d, n / total)
  return out
}

/** Потолок подъёма. Тот же масштаб, что у языка: косинусы живут в полосе 0.2–0.6. */
export const YEAR_MAX_BOOST = 1.15
/** Насколько резко дефицит десятилетия превращается в множитель. */
export const YEAR_POW = 0.3
/** Нижняя граница доли в каталоге: у редких десятилетий не должно быть бесконечного коэффициента. */
export const YEAR_CATALOG_FLOOR = 0.01
/** Мёртвая зона: дефицит меньше 5% — это шум, а не предпочтение. */
export const YEAR_DEAD_ZONE = 1.05
/**
 * Сколько веса истории нужно, чтобы сигнал вообще включился.
 *
 * На 82 событиях с годом доли десятилетий скачут от одного трека: 7% против
 * 35% — это разница в пять треков. Без порога волна дёргалась бы на каждом
 * случайном прослушивании. 20 — примерно «пять треков на десятилетие».
 *
 * Переопределяется через YEAR_MIN_WEIGHT только для проверок: с порогом 0
 * видно, как сигнал меняет выдачу, хотя включать его на живой истории нельзя.
 */
export const YEAR_MIN_WEIGHT = Math.max(0, Number(process.env.YEAR_MIN_WEIGHT ?? 20));

/**
 * Множитель для десятилетия: доля в профиле против доли в каталоге.
 *
 * @param {number} want  доля десятилетия в истории слушателя (0..1)
 * @param {number} have  доля десятилетия в каталоге (0..1)
 */
export function yearMultiplier(want, have, { pow = YEAR_POW, max = YEAR_MAX_BOOST, floor = YEAR_CATALOG_FLOOR } = {}) {
  const w = Number(want)
  const h = Number(have)
  if (!(w > 0)) return 1
  const offered = Math.max(floor, h > 0 ? h : floor)
  const deficit = w / offered
  if (!(deficit > YEAR_DEAD_ZONE)) return 1
  return Math.min(max, Math.pow(deficit, pow))
}

/**
 * Готовые множители: десятилетие -> множитель.
 *
 * Возвращает пустую карту, если сигнала мало: тогда волна работает ровно так,
 * как без года вообще, и никто не видит дрожания.
 *
 * @param {Map<number, number>} profile        десятилетие -> вес из истории
 * @param {Map<number, number>} catalogShares  десятилетие -> доля в каталоге
 */
export function yearMultipliers(profile, catalogShares, { minWeight = YEAR_MIN_WEIGHT } = {}) {
  const total = [...(profile instanceof Map ? profile.values() : Object.values(profile || {}))]
    .reduce((a, w) => a + Math.max(0, Number(w) || 0), 0)
  if (!(total >= minWeight)) return new Map()
  const shares = yearShares(profile)
  const have = catalogShares instanceof Map ? catalogShares : new Map(Object.entries(catalogShares || {}).map(([k, v]) => [Number(k), v]))
  const out = new Map()
  for (const [decade, share] of shares) {
    const m = yearMultiplier(share, have.get(decade) || 0)
    if (m !== 1) out.set(decade, m)
  }
  return out
}

/** Добавка к оценке трека за десятилетие. Аддитивная: косинус бывает отрицательным. */
export const YEAR_BONUS_MAX = 0.02

export function yearBonus(mult, { max = YEAR_MAX_BOOST, bonusMax = YEAR_BONUS_MAX } = {}) {
  const m = Number(mult)
  if (!(m > 1)) return 0
  const span = Math.max(1e-6, max - 1)
  return Math.min(bonusMax, ((m - 1) / span) * bonusMax)
}

/**
 * Главные десятилетия профиля для UI: [{decade, label, share}] по убыванию доли.
 * Пусто, пока сигнала мало — фронт в этом случае ничего не показывает.
 */
export function topDecades(profile, limit = 3, { minWeight = YEAR_MIN_WEIGHT } = {}) {
  const total = [...(profile instanceof Map ? profile.values() : Object.values(profile || {}))]
    .reduce((a, w) => a + Math.max(0, Number(w) || 0), 0)
  if (!(total >= minWeight)) return []
  return [...yearShares(profile).entries()]
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, Math.max(1, limit))
    .map(([decade, share]) => ({ decade, label: decadeName(decade), share: Math.round(share * 1000) / 1000 }))
}
