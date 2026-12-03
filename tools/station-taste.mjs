/**
 * tools/station-taste.mjs — что станция берёт из каталога и истории.
 *
 * Зачем отдельный модуль. Обе функции жили внутри hub-server.mjs (4700 строк,
 * ни одного теста), и одна из них была сломана молча: SELECT брал artist и
 * title, а цикл читал r.genre, которого в выборке не было. String(undefined)
 * даёт 'undefined', ни один жанр не совпадал — и функция ВСЕГДА возвращала
 * пустой список. Снаружи это выглядело не как баг, а как «станции работают по
 * общему вкусу», поэтому жило незамеченным.
 *
 * Здесь обе проверяются тестом на настоящей sqlite в памяти: тест падает,
 * если из SELECT снова пропадёт genre.
 */

/**
 * Подходит ли жанр каталога под запрошенные.
 *
 * Сравнение мягкое, в обе стороны: 'Hip-Hop/Rap' из каталога должен находить
 * станцию «Hip-Hop», а 'Hip-Hop' — трек с жанром 'Hip-Hop/Rap'. Строгое
 * равенство здесь не работает: каталог приносит жанры из разных источников,
 * и один и тот же жанр пишется по-разному.
 *
 * @param {string} genre жанр трека
 * @param {string[]} want уже нормализованные (нижний регистр) жанры станции
 */
export function genreMatches(genre, want) {
  const g = String(genre || '').trim().toLowerCase()
  if (!g) return false
  return want.some((w) => g === w || g.includes(w) || w.includes(g))
}

/** Нормализация списка жанров станции: массив или строка, без пустых. */
export function normalizeGenres(genres) {
  return (Array.isArray(genres) ? genres : genres ? [genres] : [])
    .map((g) => String(g).trim().toLowerCase())
    .filter(Boolean)
}

/**
 * Сколько треков каталога попадает в жанры станции.
 *
 * Нужно, чтобы решить, чем отбирать станцию: жанровым фильтром или осью
 * энергии. Решение принимается по КАТАЛОГУ, а не по длине истории: у нового
 * человека истории нет вовсе, и любое условие на неё включало бы ось всегда.
 *
 * @param {object|null} db открытый каталог (node:sqlite DatabaseSync)
 * @param {string[]|string} genres жанры станции
 * @returns {number}
 */
export function catalogGenrePool(db, genres) {
  const want = normalizeGenres(genres)
  if (!db || !want.length) return 0
  try {
    // genre ОБЯЗАН быть в SELECT: без него r.genre === undefined и подсчёт
    // молча даёт ноль. Ровно на этом уже попадались.
    const rows = db.prepare("SELECT genre, COUNT(*) AS n FROM tracks WHERE genre IS NOT NULL AND genre <> '' GROUP BY genre").all()
    let n = 0
    for (const r of rows) {
      if (!genreMatches(r.genre, want)) continue
      n += Number(r.n) || 0
    }
    return n
  } catch { return 0 }
}

/**
 * События истории, чьи треки относятся к указанным жанрам.
 *
 * @param {object|null} db открытый каталог (node:sqlite DatabaseSync)
 * @param {Array<{artist?:string, title?:string}>} events история прослушиваний
 * @param {string[]|string} genres жанры станции
 * @returns {Array<object>} события, попавшие в жанры (порядок сохраняется)
 */
export function eventsForGenres(db, events, genres) {
  const want = normalizeGenres(genres)
  if (!db || !want.length) return []
  let keys = null
  try {
    // genre ОБЯЗАН быть в SELECT — та же ловушка, что выше.
    const rows = db.prepare("SELECT artist, title, genre FROM tracks WHERE genre IS NOT NULL AND genre <> ''").all()
    keys = new Set()
    for (const r of rows) {
      if (!genreMatches(r.genre, want)) continue
      keys.add(trackKey(r.artist, r.title))
    }
  } catch { return [] }
  if (!keys.size) return []
  return (events || []).filter((e) => e && keys.has(trackKey(e.artist, e.title)))
}

/** Ключ трека для сверки каталога с историей: регистр и лишние пробелы не важны. */
export function trackKey(artist, title) {
  return (String(artist || '') + '|' + String(title || ''))
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}
