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
//
// Повторный вход (баг 2026-12-11). Внутри задачи, уже занявшей слот, код снова
// зовёт run() — так делают ytPick → ytmCandidates и ytDownload → ytExtractUrl.
// Второй run() вставал в очередь ЗА СОБОЙ: слот держит тот, кто ждёт, освободить
// его может только он сам. На прогреве (parallel = 1) это гарантированный
// дедлок: первый же /yt-warm навсегда занимал единственный слот, и в логе
// появлялось «прогрев не успел за 90000 мс». На воспроизведении (parallel = 2)
// дедлок наступал при двух одновременных холодных запросах — ровно то, что
// видел владелец: треки из кэша играют мгновенно, любой новый трек — 504 через
// 14 с, и так до перезапуска хаба.
//
// Поэтому повторный вход выполняется сразу, без очереди: лимитер считает
// параллельность процессов, а вложенный вызов своего же слота новых процессов
// не запускает. Считаем именно «внутри слота этого лимитера», а не «внутри
// любого лимитера»: у воспроизведения и прогрева лимитеры разные.

import { AsyncLocalStorage } from 'node:async_hooks'

const enqueueIn = new WeakMap()

export function createLimiter({ parallel = 2 } = {}) {
  const queue = []
  let running = 0
  // Метка слота. Через AsyncLocalStorage, а не через счётчик: счётчик не знает,
  // что вложенный вызов идёт из той же async-цепочки, и путал бы два разных
  // запроса, случайно оказавшихся рядом по времени.
  const slot = new AsyncLocalStorage()
  const token = {}
  const expired = () => Object.assign(new Error('Истёк срок ожидания в очереди'), { code: 'YT_QUEUE_EXPIRED' })

  const pump = () => {
    while (running < parallel && queue.length) {
      // Не очередь FIFO: берём самую приоритетную задачу, при равенстве — первую.
      let best = 0
      for (let i = 1; i < queue.length; i++) {
        if (queue[i].prio < queue[best].prio) best = i
      }
      const job = queue.splice(best, 1)[0]
      clearTimeout(job.timer)
      if (Date.now() >= job.deadline) { job.reject(expired()); continue }
      running += 1
      job.context(() => slot.run(token, () => Promise.resolve().then(job.fn)))
        .then(job.resolve, job.reject)
        .finally(() => {
          running -= 1
          pump()
        })
    }
  }

  const enqueue = job => {
    queue.push(job)
    if (running >= parallel && Number.isFinite(job.deadline)) {
      job.timer = setTimeout(() => {
        const index = queue.indexOf(job)
        if (index < 0) return
        queue.splice(index, 1)
        job.reject(expired())
      }, job.deadline - Date.now())
    }
    pump()
  }
  const limiter = {
    inSlot: () => slot.getStore() === token,
    /** prio: 1 — воспроизведение, 5 — фон. Меньше значит важнее. */
    run(fn, prio = 5, deadline = Infinity) {
      if (Date.now() >= deadline) return Promise.reject(expired())
      // Повторный вход: слот уже наш, ждать его освобождения — ждать вечно.
      if (slot.getStore() === token) return Promise.resolve().then(fn)
      let job
      const result = new Promise((resolve, reject) => {
        // pump может вызвать предыдущий запрос. Восстанавливаем контекст владельца до входа в слот.
        job = { prio, fn, resolve, reject, deadline, context: AsyncLocalStorage.snapshot() }
        enqueue(job)
      })
      result.promote = (target, priority) => {
        const index = queue.indexOf(job)
        if (index < 0) return // Уже запущенную стадию не переносим и не повторяем.
        queue.splice(index, 1)
        clearTimeout(job.timer)
        job.prio = priority
        enqueueIn.get(target)(job)
      }
      return result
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
  enqueueIn.set(limiter, enqueue)
  return limiter
}
