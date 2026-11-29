/**
 * Догрузка волны: фронт перечисляет, что уже в очереди, а хаб вычитает это
 * из новой порции. Хаб ранжирует детерминированно, поэтому без такого списка
 * повторный запрос вернул бы те же треки и очередь зациклилась бы.
 *
 * Отдельным модулем — чтобы поведение проверялось тестом, а не только руками.
 */

/** Ключ трека для сравнения: регистр и лишние пробелы не должны мешать. */
export function waveKeyOf(artist, title) {
  const a = String(artist || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const t = String(title || '').replace(/\s+/g, ' ').trim().toLowerCase();
  return a + '|' + t;
}

/**
 * `?exclude=artist|title` повторами, а не строкой через запятую:
 * в названиях треков запятая встречается чаще, чем хотелось бы.
 */
export function excludeSetOfParams(searchParams) {
  const raw = searchParams.getAll('exclude');
  if (!raw.length) return null;
  const out = new Set();
  for (const r of raw) {
    const s = String(r);
    const cut = s.indexOf('|');
    const k = cut < 0 ? waveKeyOf(s, '') : waveKeyOf(s.slice(0, cut), s.slice(cut + 1));
    if (k !== '|') out.add(k);
  }
  return out.size ? out : null;
}

export function dropExcluded(list, excluded) {
  if (!excluded || !excluded.size) return list;
  return list.filter((x) => !excluded.has(waveKeyOf(x.artist, x.title)));
}

/** Сколько просить у ранжировщика: с фильтром нужен запас, иначе порция выйдет короткой. */
export function waveWant(limit, excluded) {
  return excluded ? Math.min(50, limit * 2) : limit;
}
