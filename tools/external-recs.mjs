/**
 * Внешний коллаборативный сигнал: рекомендации ListenBrainz CF и похожие треки
 * Last.fm. Оба источника опциональны; сеть приходит через fetchJson, чтобы
 * проверяться тестом без интернета и переиспользоваться хабом.
 */

const DEFAULT_TIMEOUT = 8000

async function defaultFetchJson(url, init = {}) {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(DEFAULT_TIMEOUT), headers: { Accept: 'application/json', ...(init.headers || {}) } })
  if (!r.ok) throw new Error('HTTP ' + r.status)
  return r.json()
}

export function parseListenBrainzCf(payload, meta = {}, limit = 50) {
  const list = Array.isArray(payload?.payload?.mbids) ? payload.payload.mbids : []
  const out = []
  for (const x of list) {
    const mbid = String(x?.recording_mbid || '')
    const m = meta && meta[mbid]
    if (!mbid || !m) continue
    const title = String(m.recording?.name || m.recording_name || '').trim()
    const artist = String(m.artist?.name || (Array.isArray(m.artist?.artists) ? m.artist.artists.map((a) => a.name).filter(Boolean).join(', ') : '') || m.artist_name || '').trim()
    if (!artist || !title) continue
    out.push({ artist, title, mbid, score: Number(x?.score) || 0, duration: Math.round((Number(m.recording?.length) || 0) / 1000) })
    if (out.length >= limit) break
  }
  return out
}

export async function fetchListenBrainzCf(user, { fetchJson = defaultFetchJson, limit = 25 } = {}) {
  const name = String(user || '').trim()
  if (!name) return []
  const count = Math.max(1, Math.min(100, Number(limit) || 25))
  const rec = await fetchJson('https://api.listenbrainz.org/1/cf/recommendation/user/' + encodeURIComponent(name) + '/recording?count=' + count, { headers: { Accept: 'application/json' } })
  const mbids = (Array.isArray(rec?.payload?.mbids) ? rec.payload.mbids : []).map((x) => String(x?.recording_mbid || '')).filter(Boolean).slice(0, count)
  if (!mbids.length) return []
  let meta = {}
  try {
    meta = await fetchJson('https://api.listenbrainz.org/1/metadata/recording/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ recording_mbids: mbids.join(','), inc: 'artist' }),
    })
  } catch { return [] }
  return parseListenBrainzCf(rec, meta, count)
}

export function parseLastFmSimilar(payload, limit = 30) {
  const raw = payload?.similartracks?.track
  const list = Array.isArray(raw) ? raw : raw ? [raw] : []
  const out = []
  for (const t of list) {
    const artist = String(t?.artist?.name || t?.artist || '').trim()
    const title = String(t?.name || t?.title || '').trim()
    if (!artist || !title) continue
    out.push({ artist, title, mbid: String(t?.mbid || ''), duration: Number(t?.duration) || 0, score: 1 - out.length * 0.02 })
    if (out.length >= limit) break
  }
  return out
}

export async function fetchLastFmSimilar(apiKey, artist, title, { fetchJson = defaultFetchJson, limit = 20 } = {}) {
  const key = String(apiKey || '').trim()
  if (!key || !artist || !title) return []
  const qs = new URLSearchParams({ method: 'track.getsimilar', artist: String(artist), track: String(title), api_key: key, format: 'json', limit: String(Math.max(1, Math.min(100, Number(limit) || 20))) })
  const j = await fetchJson('https://ws.audioscrobbler.com/2.0/?' + qs.toString(), { headers: { Accept: 'application/json' } })
  if (j && j.error) throw new Error('Last.fm: ' + (j.message || ('error ' + j.error)))
  return parseLastFmSimilar(j, limit)
}

export function buildListenBrainzListen(artist, title, { ts = Date.now(), album } = {}) {
  return {
    listen_type: 'single',
    payload: [{
      listened_at: Math.floor(Number(ts) / 1000),
      track_metadata: {
        artist_name: String(artist || '').slice(0, 200),
        track_name: String(title || '').slice(0, 300),
        ...(album ? { release_name: String(album).slice(0, 200) } : {}),
      },
    }],
  }
}

export async function submitListenBrainzListen(token, artist, title, { ts = Date.now(), album, fetchJson = defaultFetchJson } = {}) {
  const t = String(token || '').trim()
  if (!t || !artist || !title) return null
  return fetchJson('https://api.listenbrainz.org/1/submit-listens', {
    method: 'POST',
    headers: { Authorization: 'Token ' + t, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(buildListenBrainzListen(artist, title, { ts, album })),
  })
}
