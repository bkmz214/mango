// Мягкая разрядка одного первичного артиста после всех перестановок очереди.
// Ничего не удаляет и не добавляет: только переставляет местами (swap) слоты.

import { artistGroupKey } from './artist-affinity.mjs'

function primaryKey(item) {
  return artistGroupKey(item?.artist)
}

/** Жёсткий финальный лимит: не больше perArtist треков одной группы артиста. */
export function capArtists(items, perArtist = 2) {
  if (!Array.isArray(items) || perArtist < 1) return items
  const counts = new Map()
  const out = []
  for (const item of items) {
    const key = primaryKey(item)
    if (key) {
      const n = counts.get(key) || 0
      if (n >= perArtist) continue
      counts.set(key, n + 1)
    }
    out.push(item)
  }
  return out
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
