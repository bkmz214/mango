// Пересборка очереди, когда включили «скрывать ИИ-треки».
//
// Почему отдельный модуль: правило важное и легко ломается, поэтому оно покрыто
// тестом (tools/ai-queue.test.mjs). В headless-браузере проверить это вживую
// нельзя — audio.play() там падает, playing остаётся false.
//
// Вырезать элементы на ходу нельзя: idx — позиция в массиве, и после вырезания
// он указывает на другой трек. Поэтому индекс пересчитывается по ключу текущего
// трека, а если текущий сам помечен — уходим к ближайшему чистому вперёд по кругу,
// как это делает плеер при скипе.

export type QueueItem = { title?: string }
export type QueueResult<T> = { queue: T[]; idx: number; skipped: boolean }

/**
 * @param queue очередь как есть
 * @param idx позиция играющего трека
 * @param isAi предикат «этот трек помечен как ИИ»
 */
export function rebuildQueueForAi<T extends QueueItem>(
  queue: T[] | null | undefined,
  idx: number,
  isAi: (item: T) => boolean,
): QueueResult<T> {
  const list = Array.isArray(queue) ? queue : []
  if (!list.length) return { queue: [], idx: 0, skipped: false }

  const safeIdx = Math.min(Math.max(0, Number(idx) || 0), list.length - 1)
  const current = list[safeIdx]
  const currentIsAi = !!(current && isAi(current))
  const kept = list.filter((x) => !isAi(x))

  // Всё помечено — очередь не трогаем, иначе играть нечего.
  if (!kept.length) return { queue: list, idx: safeIdx, skipped: false }

  if (!currentIsAi) {
    const pos = kept.indexOf(current)
    return { queue: kept, idx: pos >= 0 ? pos : 0, skipped: false }
  }

  for (let step = 1; step <= list.length; step++) {
    const cand = list[(safeIdx + step) % list.length]
    if (cand && !isAi(cand)) return { queue: kept, idx: kept.indexOf(cand), skipped: true }
  }
  return { queue: kept, idx: 0, skipped: true }
}
