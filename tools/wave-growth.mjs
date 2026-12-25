import { countWithVectors, getVector, setVector } from './catalog.mjs'

export const growthTarget = 25000

// Один бюджет на новые и пропущенные записи. Ошибки отдельных превью
// не должны блокировать весь каталог или вызывать бесконечные повторы.
export function growthBatch(db, state, limit, busy, embed) {
  const remaining = growthTarget - countWithVectors(db)
  const attempts = new Set()
  Object.assign(state, { ready: 0, interrupted: false, offline: false, recovered: 0 })
  function stopped() {
    if (busy()) state.interrupted = true
    if (state.ready >= remaining || attempts.size >= limit) state.capped = true
    return state.interrupted || state.capped || state.offline
  }
  async function analyze(id, preview, inserted = false) {
    if (stopped() || attempts.has(id) || !preview || getVector(db, id)?.length) return
    attempts.add(id)
    try {
      const vec = await embed(preview)
      if (vec?.length !== 512 || !vec.every(Number.isFinite) || !vec.some(v => v !== 0)) throw new Error('invalid embedding')
      if (getVector(db, id)?.length || countWithVectors(db) >= growthTarget) return
      setVector(db, id, vec, 'OpenMuQ/MuQ-MuLan-large')
      state.ready++
      if (inserted) state.added++
      else state.recovered++
    } catch (err) {
      state.failed++
      if (busy()) state.interrupted = true
      else if (err?.cause?.code || err?.name === 'TimeoutError' || err?.message === 'embed 503') state.offline = true
    }
  }
  async function recover() {
    if (stopped()) return
    const pending = db.prepare(`SELECT t.id, t.preview_url FROM tracks t
      LEFT JOIN vectors v ON v.track_id=t.id WHERE v.track_id IS NULL
      AND t.preview_url LIKE 'https://%' ORDER BY (t.id <= ?), t.id LIMIT ?`)
      .all(state.retryCursor || 0, Math.max(1, Math.floor(limit / 2)))
    for (const row of pending) {
      if (stopped()) break
      await analyze(row.id, row.preview_url)
      state.retryCursor = row.id
    }
  }
  return { stopped, analyze, recover }
}
