// Обёртка над долгоживущим python-экстрактором (tools/yt-extract.py).
//
// Зачем: CLI-вызов yt-dlp стоит ~0.9 с на старт и заново тянет player JS.
// Один живой процесс отвечает за 1.3-1.6 с (замер 2026-12-05).
//
// Поведение: процесс поднимается по первому запросу, сам перезапускается после
// падения, гаснет после простоя. Один запрос за раз — yt_dlp не потокобезопасен,
// а параллельные процессы как раз и съедали скорость.

import { spawn } from 'node:child_process'
import readline from 'node:readline'

const IDLE_MS = 10 * 60 * 1000

/**
 * Таймаут одного запроса к экстрактору, по режиму.
 *
 * Раньше был один на всё — 60 с, и поиск мог висеть минуту: экстрактор
 * обрабатывает запросы по одному, поэтому зависший поиск ещё и держал очередь.
 * Замер 2026-12-06: "search":110821 в логе, 34 трека из 102 стартовали дольше 10 с.
 *
 * Замеренные нормы: каталог 0.6 с, поиск 1.3-2 с, извлечение ссылки 1.3-1.6 с.
 * Даём запас в 5-10 раз, но не минуту: дольше — это сбой, и лучше показать
 * «не нашлось», чем держать человека в тишине.
 */
export const TIMEOUT_BY_MODE = {
  search: 12000,
  ytm: 10000,
  default: 20000,
}

/** Таймаут для конкретного запроса. */
export function timeoutFor(req) {
  const mode = req && req.mode
  if (mode && TIMEOUT_BY_MODE[mode]) return TIMEOUT_BY_MODE[mode]
  return TIMEOUT_BY_MODE.default
}

export function createExtractor({ python, script, env = {}, idleMs = IDLE_MS } = {}) {
  let child = null
  let rl = null
  let ready = null
  let idleTimer = null
  let gen = 0
  // Ответы приходят по одному: держим единственный ожидающий обработчик.
  const waiting = []
  let busy = false
  const queue = []

  const cleanup = () => {
    if (idleTimer) { clearTimeout(idleTimer); idleTimer = null }
    if (rl) { rl.close(); rl = null }
    if (child) {
      const c = child
      child = null
      try { c.stdin.end() } catch { /* уже закрыт */ }
      try { c.kill() } catch { /* уже мёртв */ }
    }
    ready = null
  }

  const start = () => {
    if (child) return ready
    const my = ++gen
    // PYTHONIOENCODING=utf-8 — вторая половина правки кодировки (первая в
    // yt-extract.py). Без неё Python на Windows пишет stdout в cp1251, node
    // читает как UTF-8, и кириллица в названиях превращается в U+FFFD:
    // русские треки не находились никогда и отдавали 504 (замер 2026-12-12).
    const c = spawn(python, ['-u', script], {
      windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', ...env },
    })
    child = c
    rl = readline.createInterface({ input: c.stdout })
    ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (my === gen) cleanup()
        reject(new Error('экстрактор не стартовал'))
      }, 30000)
      rl.on('line', (line) => {
        if (my !== gen) return
        let msg
        try { msg = JSON.parse(line) } catch { return }
        if (msg.ready) { clearTimeout(timer); resolve(true); return }
        const job = waiting.shift()
        if (job) job(msg)
      })
      // Слушатели живут на своём процессе: после stop() старый ребёнок не должен
      // трогать новый, иначе его 'exit' гасит только что запущенный.
      c.on('exit', () => {
        clearTimeout(timer)
        if (my !== gen) return
        const pend = waiting.splice(0)
        for (const job of pend) job({ ok: false, error: 'экстрактор упал' })
        if (my === gen) { cleanup(); reject(new Error('экстрактор упал')) }
      })
      c.on('error', (e) => {
        clearTimeout(timer)
        if (my === gen) cleanup()
        reject(e)
      })
    })
    ready.catch(() => { /* ошибка придёт в самом запросе */ })
    return ready
  }

  const touchIdle = () => {
    if (idleTimer) clearTimeout(idleTimer)
    idleTimer = setTimeout(() => { if (!busy && !queue.length) cleanup() }, idleMs)
    idleTimer.unref?.()
  }

  const pump = () => {
    if (busy || !queue.length) return
    const job = queue.shift()
    busy = true
    let settled = false
    const settle = (msg) => {
      if (settled) return
      settled = true
      job.signal?.removeEventListener('abort', job.cancel)
      // busy снимается ДО resolve: иначе вызывающий код ещё кадр видит занятость.
      busy = false
      touchIdle()
      job.resolve(msg)
      pump()
    }
    job.interrupt = () => {
      // Только текущий запрос владеет процессом. Остальная очередь сохраняется.
      cleanup()
      waiting.shift()?.({ ok: false, cancelled: true })
      settle({ ok: false, cancelled: true })
    }
    Promise.resolve()
      .then(() => !settled && start())
      .then(() => new Promise((res) => {
        if (settled) return res(null)
        let done = false
        const limit = timeoutFor(job.req)
        const timer = setTimeout(() => {
          if (done) return
          done = true
          const i = waiting.indexOf(onMsg)
          if (i >= 0) waiting.splice(i, 1)
          // Процесс мог залипнуть внутри yt_dlp — перезапускаем. Очередь при
          // этом не теряется: следующий запрос поднимет процесс заново.
          cleanup()
          res({ ok: false, error: 'таймаут экстрактора (' + limit + ' мс)' })
        }, limit)
        const onMsg = (msg) => {
          if (done) return
          done = true
          clearTimeout(timer)
          res(msg)
        }
        waiting.push(onMsg)
        try {
          child.stdin.write(JSON.stringify(job.req) + '\n')
        } catch (e) {
          onMsg({ ok: false, error: 'экстрактор не принял запрос: ' + String((e && e.message) || e) })
        }
      }))
      .then(settle)
      .catch((e) => settle({ ok: false, error: String((e && e.message) || e) }))
  }

  return {
    /** { id } или { artist, title } -> { ok, url, ext, id, ms, error } */
    extract(req, signal) {
      return new Promise((resolve) => {
        const job = { req, resolve, signal }
        if (signal?.aborted) return resolve({ ok: false, cancelled: true })
        job.cancel = () => {
          if (job.interrupt) return job.interrupt()
          const index = queue.indexOf(job)
          if (index >= 0) queue.splice(index, 1)
          resolve({ ok: false, cancelled: true })
        }
        signal?.addEventListener('abort', job.cancel, { once: true })
        queue.push(job)
        pump()
      })
    },
    /** Поднять процесс заранее: тогда первый запрос не ждёт импорта yt_dlp. */
    warm() {
      return start().then(() => true).catch(() => false)
    },
    get busy() { return busy },
    get queued() { return queue.length },
    stop: cleanup,
  }
}
