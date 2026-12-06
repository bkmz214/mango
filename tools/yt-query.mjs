// tools/yt-query.mjs — варианты поискового запроса для YouTube.
//
// Зачем. `ytsearch` возвращает ноль кандидатов, если в запросе два артиста
// («A, B» или «A & B»). Человек получал 14 с тишины и 504: 9 треков из 40
// (22%) в волне не находились вообще.
//
// Порядок. Полная строка идёт ПЕРВОЙ, потому что она точнее. Замер 2026-12-06
// на «Casiio & Sling Dilly — Ol' Chip»:
//
//   «Casiio & Sling Dilly Ol' Chip»  840 мс → «Ol' Chip» (Casiio - Topic), точное
//   «Casiio Ol' Chip»               2082 мс → мусор: «This $85 Casio Mod…»
//   «Ol' Chip»                      1068 мс → мусор: «Chip Off The Ol' Block»
//
// Первый артист ловил «Casio» вместо «Casiio» — не тот трек. Поэтому широкий
// вариант — только фолбэк, когда точный не нашёл НИЧЕГО (тогда терять нечего).
// Цена: у 22% треков лишний пустой поиск ~0.9-1.9 с. Точность важнее.

/** Первый артист: «A, B & C» → «A». feat./ft./x/vs тоже считаются разделителем. */
export function firstArtist(artist) {
  return String(artist || '')
    .split(/\s*(?:,|&|\bfeat\.?\b|\bft\.?\b|\sx\s|\bvs\.?\b)\s*/i)[0]
    .trim()
}

/** Варианты запроса в порядке убывания точности, без повторов. */
export function ytQueryVariants(artist, title) {
  const a = String(artist || '').trim()
  const t = String(title || '').trim()
  const out = []
  const push = (s) => {
    const q = String(s || '').replace(/\s+/g, ' ').trim()
    if (q && !out.includes(q)) out.push(q)
  }
  if (!t) {
    push(a)
    return out
  }
  if (a) push(a + ' ' + t)
  const first = firstArtist(a)
  if (first && first.toLowerCase() !== a.toLowerCase()) push(first + ' ' + t)
  push(t)
  return out
}
