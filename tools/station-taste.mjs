/**
 * tools/station-taste.mjs — вкус станции по её жанрам.
 *
 * Зачем отдельный модуль. Функция жила внутри hub-server.mjs (4600 строк, ни
 * одного теста) и была сломана молча: SELECT брал artist и title, а цикл читал
 * r.genre, которого в выборке не было. String(undefined) даёт 'undefined',
 * ни один жанр не совпадал — и функция ВСЕГДА возвращала пустой список.
 * Снаружи это выглядело не как баг, а как «станции работают по общему вкусу»,
 * поэтому жило незамеченным.
 *
 * Здесь она проверяется тестом на настоящей sqlite в памяти: тест падает,
 * если из SELECT снова пропадёт genre.
 */

/**
 * События истории, чьи треки относятся к указанным жанрам.
 *
 * Сравнение мягкое: 'Hip-Hop/Rap' из каталога должен находить станцию
 * «Hip-Hop», а 'hardcore' — 'Hardcore'. Поэтому подстрока в обе стороны,
 * а не строгое равенство.
 *
 * @param {object|null} db открытый каталог (node:sqlite DatabaseSync)
 * @param {Array<{artist?:string, title?:string}>} events история прослушиваний
 * @param {string[]|string} genres жанры станции
 * @returns {Array<object>} события, попавшие в жанры (порядок сохраняется)
 */
export function eventsForGenres(db, events, genres) {
  const want = (Array.isArray(genres) ? genres : genres ? [genres] : [])
    .map((g) => String(g).trim().toLowerCase())
    .filter(Boolean)
  if (!db || !want.length) return []
  let keys = null
  try {
    // genre ОБЯЗАН быть в SELECT: без него r.genre === undefined, и функция
    // молча возвращает пустоту. Именно так она и была сломана.
    const rows = db.prepare("SELECT artist, title, genre FROM tracks WHERE genre IS NOT NULL AND genre <> ''").all()
    keys = new Set()
    for (const r of rows) {
      const g = String(r.genre || '').trim().toLowerCase()
      if (!g) continue
      if (!want.some((w) => g === w || g.includes(w) || w.includes(g))) continue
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
