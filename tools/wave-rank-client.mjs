import { Worker } from 'node:worker_threads'
import { isSea, getAsset } from 'node:sea'

let worker, sequence = 0
const pending = new Map()

function start() {
  const entry = isSea()
    ? new URL('data:text/javascript;base64,' + Buffer.from(getAsset('wave-rank.mjs')).toString('base64'))
    : new URL('./wave-rank-worker.mjs', import.meta.url)
  const thread = new Worker(entry, { execArgv: [] })
  function stop(error) {
    if (worker !== thread) return
    worker = null
    for (const job of pending.values()) job.reject(error)
    pending.clear()
  }
  thread.once('error', stop)
  thread.once('exit', code => stop(new Error(`wave worker exited: ${code}`)))
  thread.on('message', ({ id, rows, tasteWindows, error }) => {
    const job = pending.get(id)
    if (!job) return
    pending.delete(id)
    if (!pending.size) thread.unref()
    if (error) job.reject(new Error(error))
    else job.resolve({ rows, tasteWindows })
  })
  return thread
}

export function rankWaveAsync(matrix, options) {
  return new Promise((resolve, reject) => {
    worker ??= start()
    const id = ++sequence
    // FIFO: метаданные отправляем один раз на снимок и заново при смене worker.
    worker.postMessage({ id, matrix: worker.snapshot === matrix ? null : matrix, options })
    worker.snapshot = matrix
    worker.ref()
    pending.set(id, { resolve, reject })
  })
}
