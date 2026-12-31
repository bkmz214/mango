/**
 * Умное перемешивание плейлиста: свои треки тасуются, а между ними
 * вклиниваются рекомендации похожего звучания (по одному после каждых N своих).
 * Чистая функция — тестируется без DOM и хаба.
 */
export type SmartShuffleItem = { key: string; smartShuffle?: boolean }

export function smartShuffleQueue<T extends SmartShuffleItem>(
  own: T[],
  recs: T[],
  { every = 2, maxRecs = 12, rng = Math.random }: { every?: number; maxRecs?: number; rng?: () => number } = {},
): { queue: T[]; added: number } {
  const list = (Array.isArray(own) ? own : []).slice()
  // Фишер — Йетс: перемешивается копия, исходный плейлист не трогаем.
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor((Number(rng()) || 0) * (i + 1))
    const k = Math.min(i, Math.max(0, j))
    ;[list[i], list[k]] = [list[k], list[i]]
  }
  const step = Math.max(1, Math.floor(Number(every) || 2))
  const cap = Math.max(0, Math.min(60, Math.floor(Number(maxRecs) || 12)))
  const seen = new Set(list.map((x) => x.key))
  const pool: T[] = []
  for (const rec of Array.isArray(recs) ? recs : []) {
    if (!rec || !rec.key || seen.has(rec.key)) continue
    seen.add(rec.key)
    pool.push({ ...rec, smartShuffle: true })
    if (pool.length >= cap) break
  }
  if (!list.length) return { queue: pool, added: pool.length }
  const queue: T[] = []
  let added = 0
  for (let i = 0; i < list.length; i++) {
    queue.push(list[i])
    if ((i + 1) % step === 0 && added < pool.length) queue.push(pool[added++])
  }
  // Совсем короткий плейлист (меньше шага) всё равно получает один совет.
  if (added === 0 && pool.length) queue.push(pool[added++])
  return { queue, added }
}
