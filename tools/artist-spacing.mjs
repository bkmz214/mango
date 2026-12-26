// Мягкая разрядка одного первичного артиста после всех перестановок очереди.
// Ничего не удаляет и не добавляет: только переставляет местами (swap) слоты.

import { normalizeKey } from './catalog.mjs'

function primaryKey(item, isBoundary = false) {
  const artist = isBoundary ? item?.artist : String(item?.artist || '').split(/[,,&]/)[0]
  if (!artist) return ''
  return normalizeKey(String(artist), '').split('|')[0]
}

/**
 * Не ближе `window` позиций в первых `head` слотах — где хватает разных артистов.
 * Мягкая: если подходящего кандидата нет, повтор остаётся (набор треков неизменен).
 */
export function spaceArtists(items, { previous, window = 4, head = 15 } = {}) {
  if (!Array.isArray(items) || items.length < 2 || window < 2 || head <= 1) return items
  const out = items.slice()
  const lim = Math.min(out.length, head)
  const prevKey = previous ? primaryKey(previous, true) : ''
  for (let i = 0; i < lim; i += 1) {
    const cur = primaryKey(out[i])
    if (!cur) continue
    const recent = new Set()
    for (let p = Math.max(0, i - (window - 1)); p < i; p += 1) {
      const k = primaryKey(out[p])
      if (k) recent.add(k)
    }
    if (i === 0 && prevKey) recent.add(prevKey)
    if (!recent.has(cur)) continue
    // Ищем самого близкого слева чужого артиста, чтобы не перескакивать через
    // всю очередь и не портить хвост за head.
    let swap = -1
    for (let j = i + 1; j < out.length; j += 1) {
      const k = primaryKey(out[j])
      if (k && !recent.has(k)) { swap = j; break }
    }
    if (swap > i) {
      const [picked] = out.splice(swap, 1)
      out.splice(i, 0, picked)
    }
  }
  return out
}
