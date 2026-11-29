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

/**
 * Кириллица -> латиница. Нужна потому, что iTunes и Deezer отдают русские
 * треки транслитом: «Дора» там лежит как «Dora», «Кино» — как «Kino».
 * Без этого сверка артиста отбрасывала весь русский чарт.
 */
const TRANSLIT = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z',
  и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r',
  с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch',
  ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

export function translitRu(s) {
  let out = '';
  for (const ch of String(s || '').toLowerCase()) out += TRANSLIT[ch] !== undefined ? TRANSLIT[ch] : ch;
  return out.replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Одно и то же имя в двух алфавитах. */
export function sameName(a, b) {
  const q = normArtist(a);
  const v = normArtist(b);
  if (q.length < 2 || v.length < 2) return false;
  if (v === q || v.includes(q) || q.includes(v)) return true;
  const tq = translitRu(q);
  const tv = translitRu(v);
  if (tq.length < 2 || tv.length < 2) return false;
  return tv === tq || tv.includes(tq) || tq.includes(tv);
}

/** Совпадает ли артист трека с тем, кого искали (в том числе в другом алфавите). */
export function artistMatches(query, candidate) {
  return sameName(query, candidate);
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
