import { parentPort } from 'node:worker_threads'
import { rankMatrix } from './wave-catalog.mjs'

let snapshot
parentPort.on('message', ({ id, matrix, options }) => {
  try {
    if (matrix) snapshot = matrix
    parentPort.postMessage({ id, rows: rankMatrix(snapshot, options) })
  } catch (error) {
    parentPort.postMessage({ id, error: String(error.message || error) })
  }
})
