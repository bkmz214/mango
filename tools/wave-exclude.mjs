import { playedRatio } from './rank.mjs';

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

/**
 * Набор услышанных id для фильтра волны (окно days дней; days == null — вся история).
 *
 * Отличие от «смотрим только на последнее событие»: если трек в этом окне
 * реально дослушали (finish с долей >= 0.5) или лайкнули, последующий одиночный
 * скип НЕ возвращает его в волну — человек его уже получил. Для обычного start
 * без дослушивания прежнее правило сохранено: скип не является прослушиванием,
 * и если последнее событие — скип, трек остаётся в игре. Дизлайк исключает всегда.
 * Во всей истории (days == null) скип не отменяет ни одного реального старта.
 */
export function heardIdsFromEvents(events, { now = Date.now(), days = 14, resolveId } = {}) {
  const dayMs = 86400000
  const byId = new Map()
  const out = new Set()
  for (const ev of events || []) {
    if (!ev || ev.preview || ev.technical) continue
    const id = resolveId ? resolveId(ev) : (Number(ev.catalogId) || 0)
    if (!id) continue
    const type = String(ev.type || ev.kind || '')
    if (days == null) {
      if (type !== 'skip') out.add(id)
      continue
    }
    const ts = Number(ev.ts) || 0
    if (!byId.has(id)) byId.set(id, { dislike: false, goodTs: 0, last: null })
    const item = byId.get(id)
    if (type === 'dislike') item.dislike = true
    if (!item.last || ts >= item.last.ts) item.last = { type, ts }
    if (type === 'like' || (type === 'finish' && (playedRatio(ev) == null || playedRatio(ev) >= 0.5))) {
      if (ts >= item.goodTs) item.goodTs = ts
    }
  }
  for (const [id, item] of byId) {
    if (item.dislike) { out.add(id); continue }
    if (item.goodTs && now - item.goodTs < days * dayMs) { out.add(id); continue }
    if (item.last && item.last.type !== 'skip' && now - item.last.ts < days * dayMs) out.add(id)
  }
  return out
}
