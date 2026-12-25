export function matchesPreparedDuration(actual: number, expected?: number | null) {
  if (!Number.isFinite(actual) || actual <= 0) return false
  if (expected && expected > 0 && expected < 40) return Math.abs(actual - expected) <= 1
  return actual >= 40 && (!expected || Math.abs(actual - expected) <= Math.max(12, expected * 0.1))
}

const ids = new WeakMap<object, number>()
let nextId = 0
const STATS_KEY = 'mango.playbackStats'

type PlaybackStatsData = { ok: number; error: number; retry: number; sources: Record<string, number>; reasons: Record<string, number> }

function readStats(): PlaybackStatsData {
  try {
    const raw = JSON.parse(sessionStorage.getItem(STATS_KEY) || '{}')
    if (raw && typeof raw === 'object') {
      return {
        ok: Number(raw.ok) || 0,
        error: Number(raw.error) || 0,
        retry: Number(raw.retry) || 0,
        sources: raw.sources && typeof raw.sources === 'object' ? raw.sources : {},
        reasons: raw.reasons && typeof raw.reasons === 'object' ? raw.reasons : {},
      }
    }
  } catch { /* Storage may be disabled. */ }
  return { ok: 0, error: 0, retry: 0, sources: {}, reasons: {} }
}

function writeStats(data: PlaybackStatsData) {
  try { sessionStorage.setItem(STATS_KEY, JSON.stringify(data)) } catch { /* Diagnostics must never interrupt playback. */ }
}

function bumpPlaybackError(reason: string) {
  const data = readStats()
  data.error++
  const key = reason.slice(0, 40)
  data.reasons[key] = (data.reasons[key] || 0) + 1
  writeStats(data)
}

export function recordPlaybackStat(kind: 'ok' | 'retry', source?: string) {
  const data = readStats()
  if (kind === 'ok') {
    data.ok++
    if (source) data.sources[source] = (data.sources[source] || 0) + 1
  } else data.retry++
  writeStats(data)
}

export function playbackStats(): PlaybackStatsData {
  return readStats()
}

export function resetPlaybackStats() {
  writeStats({ ok: 0, error: 0, retry: 0, sources: {}, reasons: {} })
}

export function playbackIssue(item: object, stage: 'play' | 'preload' | 'cache',
  reason: 'timeout' | 'invalid_range' | 'short_read' | 'duration_mismatch' | 'network' | 'start_failed' | `http_${number}` | `media_${number}`, started?: number, trace?: string) {
  if (!ids.has(item)) ids.set(item, ++nextId)
  const at = Date.now()
  bumpPlaybackError(String(reason))
  const event = { at, item: ids.get(item), stage, reason, trace, elapsedMs: started === undefined ? undefined : at - started }
  if (trace) try {
    const key = 'mango.playbackIssues'
    const previous = JSON.parse(localStorage.getItem(key) || '[]')
    localStorage.setItem(key, JSON.stringify([...(Array.isArray(previous) ? previous.slice(-49) : []), event]))
  } catch { /* Storage may be disabled. */ }
  try {
    const key = 'mango.playbackIssues'
    const previous = JSON.parse(sessionStorage.getItem(key) || '[]')
    sessionStorage.setItem(key, JSON.stringify([...(Array.isArray(previous) ? previous.slice(-49) : []), event]))
  } catch { /* Diagnostics must never interrupt playback. */ }
}
