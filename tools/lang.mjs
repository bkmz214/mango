/**
 * Язык трека и языковой профиль слушателя.
 *
 * Зачем: волна должна учитывать, на каком языке человек слушает. Но не так, как
 * жанр — жёстким фильтром. Жёсткий фильтр («только русское») убивает меломана,
 * который слушает всё подряд, и обедняет вкус.
 *
 * Поэтому здесь два решения, и оба важны:
 *
 * 1. **Только поднимаем, никогда не наказываем.** Язык, которого в профиле больше,
 *    получает множитель до 1.15; всё остальное остаётся ×1. Волна не перестаёт
 *    давать английское человеку, который слушает русское.
 * 2. **Нормируем на равномерность.** Если языки в профиле распределены ровно
 *    (меломан слушает всё), множитель у всех 1 и выдача не меняется вообще.
 *
 * Честное ограничение: по тексту надёжно различимы только алфавиты. Русский
 * против всего остального — точно. Немецкий против английского — нет: оба
 * латиница. Поэтому немецкий/французский и т.п. определяются по диакритике
 * (ä, ö, ü, ß / é, è, ç) и только как подсказка; без подсказки латиница
 * считается английской. Модель определения языка по звуку — отдельная история.
 */

/** Язык по алфавиту: точная часть. Порядок проверок важен — сначала узкие диапазоны. */
const SCRIPTS = [
  { lang: 'ru', re: /[\u0400-\u04FF]/ }, // кириллица
  { lang: 'el', re: /[\u0370-\u03FF]/ }, // греческий
  { lang: 'he', re: /[\u0590-\u05FF]/ }, // иврит
  { lang: 'ar', re: /[\u0600-\u06FF]/ }, // арабский
  { lang: 'ko', re: /[\uAC00-\uD7AF\u1100-\u11FF]/ }, // хангыль
  { lang: 'ja', re: /[\u3040-\u30FF]/ }, // хирагана/катакана
  { lang: 'zh', re: /[\u4E00-\u9FFF]/ }, // хань
  { lang: 'th', re: /[\u0E00-\u0E7F]/ }, // тайский
  { lang: 'hi', re: /[\u0900-\u097F]/ }, // деванагари
  { lang: 'bn', re: /[\u0980-\u09FF]/ }, // бенгальский
  { lang: 'pa', re: /[\u0A00-\u0A7F]/ }, // гурмукхи (панджаби)
  { lang: 'gu', re: /[\u0A80-\u0AFF]/ }, // гуджарати
  { lang: 'or', re: /[\u0B00-\u0B7F]/ }, // ория
  { lang: 'ta', re: /[\u0B80-\u0BFF]/ }, // тамильский
  { lang: 'te', re: /[\u0C00-\u0C7F]/ }, // телугу
  { lang: 'kn', re: /[\u0C80-\u0CFF]/ }, // каннада
  { lang: 'ml', re: /[\u0D00-\u0D7F]/ }, // малаялам
  { lang: 'si', re: /[\u0D80-\u0DFF]/ }, // сингальский
]

/**
 * Подсказки внутри латиницы. Это НЕ определение языка, а признак: буква, которой
 * в английском почти не бывает. Отсюда и низкая уверенность — но для «слушаю
 * немецкое» этого хватает, а ошибиться в другую сторону не страшно: множитель
 * всё равно только поднимает.
 */
const LATIN_HINTS = [
  { lang: 'de', re: /[äöüß]/ },
  { lang: 'fr', re: /[éèêëàâçîïôûùœ]/ },
  // á í ó ú нужны именно испанскому: во французском этих букв нет.
  { lang: 'es', re: /[ñáíóú¿¡]/ },
  { lang: 'pt', re: /[ãõ]/ },
  { lang: 'pl', re: /[ąćęłńóśźż]/ },
  { lang: 'tr', re: /[ğışİ]/ },
]

/** Язык одной строки: по алфавиту, иначе null. */
export function scriptLang(s) {
  const t = String(s || '')
  if (!t) return null
  for (const s2 of SCRIPTS) if (s2.re.test(t)) return s2.lang
  return null
}

/**
 * Язык трека. Артист важнее названия: у «Баста» половина треков названа
 * латиницей («I Got Love»), и по названию они уехали бы в «не русское».
 */
export function trackLang(artist, title) {
  const a = String(artist || '')
  const t = String(title || '')
  const fromArtist = scriptLang(a)
  if (fromArtist) return fromArtist
  const fromTitle = scriptLang(t)
  if (fromTitle) return fromTitle
  // Латиница: подсказка по диакритике, иначе общий «en».
  const low = (a + ' ' + t).toLowerCase()
  for (const h of LATIN_HINTS) if (h.re.test(low)) return h.lang
  if (/[a-z]/i.test(low)) return 'en'
  return null
}

/** Человеческие подписи для UI. */
export const LANG_LABEL = {
  ru: 'русский', en: 'английский', de: 'немецкий', fr: 'французский',
  es: 'испанский', pt: 'португальский', pl: 'польский', tr: 'турецкий',
  el: 'греческий', he: 'иврит', ar: 'арабский', ko: 'корейский',
  ja: 'японский', zh: 'китайский', th: 'тайский', hi: 'хинди',
  bn: 'бенгальский', pa: 'панджаби', gu: 'гуджарати', or: 'ория',
  ta: 'тамильский', te: 'телугу', kn: 'каннада', ml: 'малаялам', si: 'сингальский',
}

export function langLabel(code) {
  return LANG_LABEL[code] || String(code || '').toUpperCase()
}

/**
 * Языковой профиль слушателя: язык -> вес.
 *
 * Вес события берём снаружи (rank.mjs), чтобы не завести вторую единицу
 * измерения на проект. Отрицательные веса (дизлайк) в языковой профиль не идут:
 * «не люблю этот трек» — не то же самое, что «не люблю этот язык».
 */
export function langProfile(events, weightFn) {
  const weigh = typeof weightFn === 'function' ? weightFn : () => 1
  const out = new Map()
  for (const ev of Array.isArray(events) ? events : []) {
    const w = Number(weigh(ev)) || 0
    if (w <= 0) continue
    const lang = trackLang(ev && ev.artist, ev && ev.title)
    if (!lang) continue
    out.set(lang, (out.get(lang) || 0) + w)
  }
  return out
}

/** Доли языков: язык -> 0..1. Пустой профиль — пустая карта. */
export function langShares(profile) {
  const entries = [...(profile instanceof Map ? profile.entries() : Object.entries(profile || {}))]
    .filter(([, w]) => Number(w) > 0)
  const total = entries.reduce((a, [, w]) => a + Number(w), 0)
  const out = new Map()
  if (!total) return out
  for (const [lang, w] of entries) out.set(lang, Number(w) / total)
  return out
}

/**
 * Потолок подъёма. Выше 1.15 язык начинает решать за вкус: косинусы в этом
 * каталоге живут в полосе 0.2–0.6, и добавка 0.15 уже переставляет далёкие
 * треки. 1.15 двигает соседей с почти равной оценкой, но не тащит чужое.
 */
export const LANG_MAX_BOOST = 1.15

/** Насколько резко дефицит языка превращается в множитель. */
export const LANG_POW = 0.3

/**
 * Нижняя граница доли языка в каталоге. Нужна, чтобы язык, которого в каталоге
 * почти нет, не давал бесконечный коэффициент: 0.5% — это уже «дефицит».
 */
export const LANG_CATALOG_FLOOR = 0.005

/**
 * Мёртвая зона: дефицит меньше 5% не считается дефицитом. Иначе шум в истории
 * (одна случайная песня) двигал бы выдачу и «Обновить» давало другие треки.
 */
export const LANG_DEAD_ZONE = 1.05

/**
 * Множитель для языка.
 *
 * Главное решение: сравниваем не с равномерностью, а с КАТАЛОГОМ. Человек
 * хочет слышать язык в той доле, в какой он его слушает; каталог предлагает
 * свою долю. Если каталог даёт меньше, чем человек слушает — поднимаем. Если
 * столько же или больше — не трогаем.
 *
 * Почему не «доля против равномерности»: так буст получал доминирующий язык,
 * то есть выдача просто закрепляла перекос. На реальных данных это давало
 * английскому +0.02 при 94% английского каталога (ничего не меняло) и
 * придавливало русское с 2 треков до 1.
 *
 * @param {number} want   доля языка в профиле слушателя (0..1)
 * @param {number} have   доля языка в каталоге (0..1)
 * @returns {number} от 1 до LANG_MAX_BOOST
 */
export function langMultiplier(want, have, { pow = LANG_POW, max = LANG_MAX_BOOST, floor = LANG_CATALOG_FLOOR } = {}) {
  const w = Number(want)
  const h = Number(have)
  if (!(w > 0)) return 1
  const offered = Math.max(floor, h > 0 ? h : floor)
  const deficit = w / offered
  if (!(deficit > LANG_DEAD_ZONE)) return 1
  return Math.min(max, Math.pow(deficit, pow))
}

/**
 * Готовые множители: язык -> множитель.
 *
 * @param {Map<string, number>} profile         язык -> вес из истории
 * @param {Map<string, number>} catalogShares   язык -> доля треков в каталоге
 */
export function langMultipliers(profile, catalogShares, { disliked = null } = {}) {
  const shares = langShares(profile)
  const have = catalogShares instanceof Map ? catalogShares : new Map(Object.entries(catalogShares || {}))
  const out = new Map()
  for (const [lang, share] of shares) out.set(lang, langMultiplier(share, have.get(lang) || 0))
  // Дизлайк языка — явное действие человека, поэтому он опускает язык ниже
  // единицы, а не просто снимает буст. Остаётся добавкой к оценке: жёстким
  // фильтром язык не делаем даже здесь (правило из доки №8).
  for (const lang of disliked || []) {
    const l = String(lang || '').trim().toLowerCase()
    if (l) out.set(l, LANG_DISLIKE_MULT)
  }
  return out
}

/**
 * Множитель для языка, который человек явно не хочет слышать.
 *
 * Не ноль: обнуление превратило бы язык в жёсткий фильтр, а в каталоге
 * английского 92% — «не хочу английский» истребило бы всю выдачу. 0.4 даёт
 * штраф в половину потолка буста, то есть отодвигает язык, но не запрещает.
 */
export const LANG_DISLIKE_MULT = 0.4

/**
 * Штраф за язык. Симметричен langBonus: множитель ниже единицы опускает трек,
 * и ровно настолько же, насколько буст его поднимает.
 */
export function langPenalty(mult, { bonusMax = LANG_BONUS_MAX } = {}) {
  const m = Number(mult)
  if (!(m < 1) || !(m > 0)) return 0
  const span = Math.max(1e-6, 1 - LANG_DISLIKE_MULT)
  const ratio = Math.min(1, (1 - m) / span)
  return -Math.min(bonusMax, ratio * bonusMax)
}

/**
 * Добавка к оценке трека за язык. Аддитивная, а не множитель: косинус бывает
 * отрицательным, и умножение на 1.15 там сработало бы как штраф.
 *
 * Потолок 0.02 подобран по масштабу каталога: шаг между соседями в выдаче ~0.002,
 * значит язык переставляет десяток ближайших соседей и не трогает далёкое.
 */
export const LANG_BONUS_MAX = 0.02

export function langBonus(mult, { max = LANG_MAX_BOOST, bonusMax = LANG_BONUS_MAX } = {}) {
  const m = Number(mult)
  if (!(m > 1)) return 0
  const span = Math.max(1e-6, max - 1)
  return Math.min(bonusMax, ((m - 1) / span) * bonusMax)
}

/**
 * Доли языков в каталоге. Считается по метаданным матрицы: они уже в памяти,
 * поэтому запрос волны не ходит в базу лишний раз.
 *
 * @param {Array<{artist,title}>} rows
 * @returns {Map<string, number>}
 */
export function catalogLangShares(rows) {
  const counts = new Map()
  let total = 0
  for (const row of Array.isArray(rows) ? rows : []) {
    const lang = trackLang(row && row.artist, row && row.title)
    if (!lang) continue
    counts.set(lang, (counts.get(lang) || 0) + 1)
    total += 1
  }
  const out = new Map()
  if (!total) return out
  for (const [lang, n] of counts) out.set(lang, n / total)
  return out
}

/** Главные языки профиля для UI: [{lang, label, share}] по убыванию доли. */
export function topLangs(profile, limit = 3) {
  const shares = langShares(profile)
  return [...shares.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, Math.max(1, limit))
    .map(([lang, share]) => ({ lang, label: langLabel(lang), share: Math.round(share * 1000) / 1000 }))
}

/**
 * Автоматически понятый язык слушателя: тот, на котором он реально слушает
 * подавляющую часть музыки. Это не настройка, а вывод из истории.
 *
 * Порог 0.8: «слушаю только русское» даёт 1.0 и фиксирует язык, а «русское,
 * бывает хардстайл и фонк» (например 70/30) остаётся смешанным — там работает
 * обычный пропорциональный подъём. Вес меньше 4 (два-три случайных трека) не
 * считается уверенным сигналом. Любимые не-русские стили не отрезаются: их
 * возвращает positiveOtherTaste как исключения.
 */
export const AUTO_LANG_MIN_SHARE = 0.8
export const AUTO_LANG_MIN_WEIGHT = 4

export function dominantLang(profile, { minShare = AUTO_LANG_MIN_SHARE, minWeight = AUTO_LANG_MIN_WEIGHT } = {}) {
  const entries = [...(profile instanceof Map ? profile.entries() : Object.entries(profile || {}))]
    .filter(([, w]) => Number(w) > 0)
  let total = 0
  for (const [, w] of entries) total += Number(w)
  if (total < minWeight) return ''
  const shares = langShares(profile)
  let best = ''
  let share = 0
  for (const [lang, s] of shares) if (s > share) { best = lang; share = s }
  return best && share >= minShare ? best : ''
}
