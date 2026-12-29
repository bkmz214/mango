import { parentPort } from 'node:worker_threads'
import { rankMatrix } from './wave-catalog.mjs'

let snapshot
parentPort.on('message', ({ id, matrix, options }) => {
  try {
    if (matrix) snapshot = matrix
    const windows = new Map()
    const rows = rankMatrix(snapshot, options, windows)
    parentPort.postMessage({ id, rows, tasteWindows: [...windows.values()] })
  } catch (error) {
    parentPort.postMessage({ id, error: String(error.message || error) })
  }
})
