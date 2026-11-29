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

/**
 * Входит ли имя в список артистов как подряд идущие слова.
 *
 * `edgeOnly` — для односложных имён: `sophie` в «Zero 7 & Sophie Barker»
 * это начало чужой фамилии, а не артист SOPHIE. Поэтому односложное имя
 * принимается только в начале или в конце списка, где коллаборации и живут.
 */
function containsRun(hay, needle, edgeOnly = false) {
  for (let i = 0; i + needle.length <= hay.length; i += 1) {
    let ok = true;
    for (let k = 0; k < needle.length; k += 1) if (hay[i + k] !== needle[k]) { ok = false; break }
    if (!ok) continue;
    if (!edgeOnly) return true;
    if (i === 0 || i + needle.length === hay.length) return true;
  }
  return false;
}

/**
 * Одно и то же имя в двух алфавитах.
 *
 * Сверка по ЦЕЛОМУ СЛОВУ, а не подстрокой, и слово может стоять в любом месте
 * списка артистов: «Elven & VLNCRSH» — это настоящий VLNCRSH, гостем.
 *
 * Почему не подстрока: на ней `hyuk` совпадал с `hyukoh` (корейская
 * инди-группа), и в каталог приехали 8 чужих треков вместо хардтекка. Так же
 * `virtuals` тянул испанский «Topi Reta & Virtuals», а `veler` — испанского
 * VELER. Разница именно в границе слова: `astxr` — слово в «ASTXR & igmynd»,
 * а `hyuk` — только начало слова «hyukoh».
 */
export function sameName(a, b) {
  const q = normArtist(a);
  const v = normArtist(b);
  if (q.length < 2 || v.length < 2) return false;
  if (v === q) return true;
  const qt = q.split(' ').filter(Boolean);
  const vt = v.split(' ').filter(Boolean);
  if (!qt.length || !vt.length) return false;
  // Односложное имя в середине списка — почти всегда часть чужого имени:
  // «Zero 7 & Sophie Barker» это не SOPHIE, а `sophie` там — первое слово
  // чужой фамилии. В начале и в конце списка коллаборации такое безопасно.
  const edgeOnly = qt.length === 1;
  if (containsRun(vt, qt, edgeOnly)) return true;
  // Алфавиты разные (Дора / Dora): то же самое, но по транслиту.
  const tq = translitRu(q);
  const tv = translitRu(v);
  if (tq.length < 2 || tv.length < 2) return false;
  if (tv === tq) return true;
  const tqt = tq.split(' ').filter(Boolean);
  const tvt = tv.split(' ').filter(Boolean);
  if (!tqt.length || !tvt.length) return false;
  return containsRun(tvt, tqt, tqt.length === 1);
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
