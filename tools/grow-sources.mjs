/**
 * Пополнение каталога из iTunes.
 *
 * Зачем отдельный модуль: Deezer не знает часть артистов вообще. Новый slowed-артист
 * CASAP в Deezer не находится (поиск отдаёт «Camino a mi casa» и «Lunatico»), а в
 * iTunes есть и сам трек, и превью. Без этого источника такие новинки в каталог
 * не попадают никогда — и волна их не видит.
 *
 * Сверка артиста здесь такая же строгая, как в Deezer-ветке: поиск по имени
 * цепляет чужие треки, и без проверки в каталог уезжает мусор.
 */

/** Нормализация имени для сравнения: регистр, диакритика, пунктуация. */
export function normArtist(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9а-яё]+/gi, ' ')
    .trim();
}

/** Совпадает ли артист трека с тем, кого искали. */
export function artistMatches(query, candidate) {
  const q = normArtist(query);
  if (q.length < 2) return false;
  const v = normArtist(candidate);
  if (v.length < 2) return false;
  return v === q || v.includes(q) || q.includes(v);
}

/**
 * Отобрать треки нужного артиста из выдачи iTunes.
 * Требуем и название, и превью: без превью трек нельзя ни посчитать, ни сыграть.
 */
export function pickItunesTracks(list, name, perArtist = 8) {
  const out = [];
  const seen = new Set();
  for (const t of list || []) {
    if (!t || !t.title || !t.preview) continue;
    if (!artistMatches(name, t.artist)) continue;
    const k = (String(t.artist || '') + '|' + String(t.title || '')).toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(t);
    if (out.length >= perArtist) break;
  }
  return out;
}

/** Обёртка над поиском iTunes: searchFn(q, limit) -> треки. */
export async function itunesTracksFor(name, perArtist, searchFn) {
  if (typeof searchFn !== 'function') return [];
  let list = [];
  try {
    list = await searchFn(name, perArtist * 3);
  } catch {
    return [];
  }
  return pickItunesTracks(list, name, perArtist);
}
