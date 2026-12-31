/**
 * Холодный старт из локальной библиотеки.
 *
 * Зачем отдельный модуль. Онбординг спрашивает у нового пользователя плитку
 * жанра и пару артистов, и до первого десятка прослушиваний волна идёт по
 * этому выбору. Замер на живом профиле (2026-12-05): выбор «Кино» давал
 * ближайших соседей Тима Белорусских, BRANYA, Gucci Mane — русский поп и рэп,
 * при том что человек слушает хардтекк, фонк и mylancore. Отсюда 61% скипов.
 *
 * При этом у него уже лежит музыка на диске, и её векторы посчитаны по
 * ПОЛНОМУ звуку (data/library-vectors.json), а не по 30-секундному превью
 * Deezer. Это самый честный сигнал, который есть на первом запуске: человек
 * сам скачал эти треки.
 *
 * Модуль чистый: объект векторов на входе, профиль на выходе. Ни файлов,
 * ни сети — иначе нечем проверить, кроме живой установки.
 */

/**
 * Меньше этого числа треков — не сигнал: три случайных скачивания не вкус.
 * Четыре уже осознанный выбор: раньше новый пользователь скачивал 4–7 любимых
 * треков и волна продолжала идти по плитке онбординга, пока он не дослушает
 * хотя бы восемь.
 */
export const LIBRARY_MIN_TRACKS = 4

/**
 * Доля библиотеки в холодном профиле, когда есть и выбор в онбординге.
 *
 * Библиотека ведущая (0.65), потому что это реально скачанная музыка; выбор
 * плитки — догадка по жанровым меткам каталога, а они врут (в «Ambient» лежит
 * хардтекк). Меньше 0.5 — выбор снова начинает перетягивать, больше 0.8 —
 * явный выбор пользователя перестаёт что-либо значить.
 */
export const LIBRARY_PRIOR_SHARE = 0.65

/** Первый исполнитель из строки: «A, B feat. C» → «A». */
function primaryArtist(raw) {
  const s = String(raw || '').trim()
  if (!s) return ''
  const cut = s.split(/,|&|\bfeat\.?\b|\bft\.?\b|\bwith\b/i)[0]
  return (cut || s).trim()
}

function unit(vec) {
  let sum = 0
  for (let i = 0; i < vec.length; i += 1) sum += vec[i] * vec[i]
  const n = Math.sqrt(sum)
  if (!n) return null
  const out = new Float32Array(vec.length)
  for (let i = 0; i < vec.length; i += 1) out[i] = vec[i] / n
  return out
}

/**
 * Профиль вкуса из векторов локальной библиотеки.
 *
 * Все треки равны: дат скачивания у векторов нет, а придумывать вес «свежее
 * важнее» без данных — значит получить сигнал, который невозможно проверить.
 *
 * @returns {{ vec: Float32Array|null, evidence: number, count: number,
 *             artists: { name: string, count: number }[], dim: number }}
 */
export function libraryProfile(libVectors, { minTracks = LIBRARY_MIN_TRACKS, maxTracks = 400 } = {}) {
  const empty = { vec: null, evidence: 0, count: 0, artists: [], dim: 0 }
  const entries = libVectors && typeof libVectors === 'object' ? Object.values(libVectors) : []
  if (!entries.length) return empty

  // Один и тот же трек лежит в библиотеке дважды (разный регистр в тегах) —
  // иначе он получит двойной вес и перекосит профиль.
  const seen = new Set()
  const artists = new Map()
  let dim = 0
  const picked = []
  for (const entry of entries) {
    if (!entry || !Array.isArray(entry.vec) || entry.vec.length < 8) continue
    if (!dim) dim = entry.vec.length
    if (entry.vec.length !== dim) continue
    const key = (String(entry.artist || '').trim().toLowerCase() + '|' + String(entry.title || '').trim().toLowerCase())
    if (seen.has(key)) continue
    seen.add(key)
    picked.push(entry)
    if (picked.length >= maxTracks) break
  }
  if (picked.length < minTracks) return { ...empty, dim }

  const sum = new Float64Array(dim)
  for (const entry of picked) {
    for (let i = 0; i < dim; i += 1) sum[i] += Number(entry.vec[i]) || 0
    const name = primaryArtist(entry.artist)
    if (name) artists.set(name, (artists.get(name) || 0) + 1)
  }
  const vec = unit(sum)
  if (!vec) return { ...empty, dim }
  return {
    vec,
    evidence: picked.length,
    count: picked.length,
    artists: [...artists.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8)
      .map(([name, count]) => ({ name, count })),
    dim,
  }
}

/**
 * Смешать два профиля-приора: `shareSecondary` — доля второго.
 *
 * Оба уже единичной длины, поэтому смесь нормируется заново. Размерности
 * обязаны совпасть: профиль от другой модели эмбеддингов — не сигнал, а шум.
 */
export function combinePriors(primary, secondary, shareSecondary) {
  if (!primary || !primary.vec) return secondary && secondary.vec ? secondary : null
  if (!secondary || !secondary.vec) return primary
  if (primary.vec.length !== secondary.vec.length) return primary
  const s = Math.min(1, Math.max(0, Number(shareSecondary) || 0))
  const dim = primary.vec.length
  const acc = new Float32Array(dim)
  for (let i = 0; i < dim; i += 1) acc[i] = primary.vec[i] * (1 - s) + secondary.vec[i] * s
  const vec = unit(acc)
  if (!vec) return primary
  const topArtists = [...new Set([...(primary.topArtists || []), ...(secondary.topArtists || [])])].slice(0, 5)
  return {
    vec,
    evidence: Math.round(((Number(primary.evidence) || 0) + (Number(secondary.evidence) || 0)) * 100) / 100,
    topArtists,
  }
}

/**
 * Оставить только те векторы, чьи треки реально лежат на диске.
 *
 * Зачем. `data/library-vectors.json` — накопительный кэш и никогда не чистится:
 * на живых данных из 149 записей 47 указывают на треки, которых на диске уже
 * нет (Kino, Splean, Rammstein — старая папка). Средний вектор по такому файлу —
 * это «среднее между русским роком и хардтекком», то есть мусор посредине
 * (замер: топ выдачи уезжал в Lil Peep и BRANYA). По актуальным 48 файлам
 * профиль чистый: hardtekk, фонк, mylancore.
 *
 * Сопоставление по именам файлов, а не по id: id — это songId Navidrome, а его
 * база на чистой установке пуста до первого скана. Файлы называются
 * `Артист - Название-<суффикс>.mp3` (так их пишет downloadTrack), поэтому
 * требуем, чтобы все слова артиста и названия нашлись в ОДНОМ имени.
 *
 * @param {object} libVectors  объект songId → { vec, artist, title }
 * @param {string[]} names     имена файлов (можно с путём и расширением)
 * @returns {object} тот же объект, но только с найденными записями
 */
export function matchLibraryFiles(libVectors, names) {
  const src = libVectors && typeof libVectors === 'object' ? libVectors : {}
  const list = Array.isArray(names) ? names : []
  if (!list.length) return {}

  const norm = (x) => String(x || '').toLowerCase().replace(/[^a-zа-яё0-9]+/gi, ' ').trim()
  const toks = (x) => norm(x).split(' ').filter((w) => w.length > 1)

  const fileToks = list.map((n) => {
    // Расширение не мешает, а вот «mp3» в токенах создавал бы ложные совпадения.
    const clean = String(n).replace(/\.[a-z0-9]{2,5}$/i, '')
    return toks(clean)
  })
  // Индекс токен → файлы: кандидатов ищем по самому редкому слову, а не по всем.
  const index = new Map()
  for (let i = 0; i < fileToks.length; i += 1) {
    for (const t of new Set(fileToks[i])) {
      let set = index.get(t)
      if (!set) index.set(t, (set = new Set()))
      set.add(i)
    }
  }

  const out = {}
  for (const [id, entry] of Object.entries(src)) {
    if (!entry || !Array.isArray(entry.vec) || !entry.vec.length) continue
    const need = [...new Set([...toks(entry.artist), ...toks(entry.title)])]
    if (!need.length) continue
    let best = null
    for (const t of need) {
      const set = index.get(t)
      if (!set) { best = null; break }
      if (!best || set.size < best.size) best = set
    }
    if (!best) continue
    let found = false
    for (const i of best) {
      const has = fileToks[i]
      if (need.every((t) => has.includes(t))) { found = true; break }
    }
    if (found) out[id] = entry
  }
  return out
}

/**
 * Приор для холодного старта: библиотека ведёт, выбор в онбординге поправляет.
 *
 * Библиотеки нет (новый пользователь, пустая папка) — возвращается ровно
 * выбор из онбординга, чтобы поведение не изменилось.
 */
export function coldStartPrior(libVectors, { choiceProfile = null, libraryShare = LIBRARY_PRIOR_SHARE, minTracks = LIBRARY_MIN_TRACKS } = {}) {
  const lib = libraryProfile(libVectors, { minTracks })
  if (!lib.vec) return choiceProfile && choiceProfile.vec ? choiceProfile : null
  const share = Math.min(0.9, Math.max(0, Number(libraryShare) || 0))
  return combinePriors(lib, choiceProfile, 1 - share)
}
