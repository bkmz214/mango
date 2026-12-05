// Приоритетная очередь на тяжёлые внешние вызовы (yt-dlp).
//
// Зачем. Замер 2026-12-05: одиночное извлечение ссылки — 3.5–6 с. Как только
// рядом запускаются ещё несколько yt-dlp (прогрев волны), то же извлечение
// занимает 23 и даже 83 секунды, а закачка падает до 94 КБ/с. Процессор и сеть
// делят пять python-процессов, и человек слушает тишину.
//
// Поэтому все вызовы идут через одну очередь с приоритетом: воспроизведение
// (prio 1) всегда обгоняет прогрев (prio 5), а число одновременных процессов
// ограничено.

export function createLimiter({ parallel = 2 } = {}) {
  const queue = []
  let running = 0

  const pump = () => {
    while (running < parallel && queue.length) {
      // Не очередь FIFO: берём самую приоритетную задачу, при равенстве — первую.
      let best = 0
      for (let i = 1; i < queue.length; i++) {
        if (queue[i].prio < queue[best].prio) best = i
      }
      const job = queue.splice(best, 1)[0]
      running += 1
      Promise.resolve()
        .then(job.fn)
        .then(job.resolve, job.reject)
        .finally(() => {
          running -= 1
          pump()
        })
    }
  }

  return {
    /** prio: 1 — воспроизведение, 5 — фон. Меньше значит важнее. */
    run(fn, prio = 5) {
      return new Promise((resolve, reject) => {
        queue.push({ prio, fn, resolve, reject })
        pump()
      })
    },
    /** Дождаться, пока очередь не освободится от задач важнее указанной. */
    async yieldTo(prio, stepMs = 150) {
      while (queue.some((j) => j.prio < prio)) {
        await new Promise((r) => setTimeout(r, stepMs))
      }
    },
    get stats() {
      return { running, queued: queue.length, parallel }
    },
  }
}
