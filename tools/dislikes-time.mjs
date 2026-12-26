// Старые дизлайки без ts/at получают время один раз и персистентно,
// иначе manualDislikeEvents подставляет now при каждом чтении и возраст = 0 вечно.

export function withFallbackTimestamps(list, fallbackTs) {
  if (!Array.isArray(list)) return { list: [], changed: false }
  const ts = Number(fallbackTs)
  if (!Number.isFinite(ts) || ts <= 0) return { list, changed: false }
  let changed = false
  const out = list.map((x) => {
    if (!x || typeof x !== 'object') return x
    const has = Number(x.ts) > 0 || Number(x.at) > 0
    if (has) return x
    changed = true
    return { ...x, at: ts }
  })
  return { list: changed ? out : list, changed }
}
