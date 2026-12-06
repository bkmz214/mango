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
    const c = spawn(python, ['-u', script], { windowsHide: true, env: { ...process.env, ...env } })
    child = c
    rl = readline.createInterface({ input: c.stdout })
    ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (my === gen) cleanup()
        reject(new Error('экстрактор не стартовал'))
      }, 30000)
      rl.on('line', (line) => {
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
    const settle = (msg) => {
      // busy снимается ДО resolve: иначе вызывающий код ещё кадр видит занятость.
      busy = false
      touchIdle()
      job.resolve(msg)
      pump()
    }
    Promise.resolve()
      .then(() => start())
      .then(() => new Promise((res) => {
        let done = false
        const timer = setTimeout(() => {
          if (done) return
          done = true
          const i = waiting.indexOf(onMsg)
          if (i >= 0) waiting.splice(i, 1)
          cleanup()
          res({ ok: false, error: 'таймаут экстрактора' })
        }, 60000)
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
    extract(req) {
      return new Promise((resolve) => {
        queue.push({ req, resolve })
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
