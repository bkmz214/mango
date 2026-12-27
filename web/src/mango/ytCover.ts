// YouTube-обложки: ID из имён скачанных файлов/ссылок и проверка наличия maxresdefault.
// maxres на YouTube при отсутствии отдаёт HTTP 404 с телом JPEG 120×90 — <img> его рисует,
// поэтому перед показом maxres проверяем через лёгкий HEAD и помним ответ только в RAM (≤200).

const ID_RE = /^[A-Za-z0-9_-]{11}$/

export function ytIdFromPath(path?: string): string {
  const hex = /\[yt-([0-9a-fA-F]{22})\]/.exec(String(path || ''))?.[1]
  if (!hex) return ''
  let id = ''
  for (let i = 0; i < hex.length; i += 2) id += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16))
  return ID_RE.test(id) ? id : ''
}

function idFromTarget(raw: string): string {
  try {
    const u = new URL(raw)
    const h = u.hostname.toLowerCase()
    if (/^i\d*\.ytimg\.com$/.test(h)) {
      const id = /^\/(?:vi|vi_webp)\/([A-Za-z0-9_-]{11})(?:\/|$)/.exec(u.pathname)?.[1] || ''
      return ID_RE.test(id) ? id : ''
    }
    if (h === 'youtu.be' || h.endsWith('.youtu.be')) {
      const id = u.pathname.slice(1).split('/')[0]
      return ID_RE.test(id) ? id : ''
    }
    if (h === 'youtube.com' || h.endsWith('.youtube.com')) {
      const id = u.searchParams.get('v') || ''
      return ID_RE.test(id) ? id : ''
    }
  } catch { /* не URL */ }
  return ''
}

export function ytIdFromUrl(value?: string): string {
  const s = String(value || '').trim()
  if (!s) return ''
  try {
    const u = new URL(s)
    const inner = u.pathname === '/img' ? u.searchParams.get('u') : null
    if (inner) return idFromTarget(inner) || idFromTarget(s)
  } catch { /* не абсолютный URL */ }
  return idFromTarget(s)
}

export function trackYtId(track?: { key?: string; ytId?: string; path?: string; cover?: string; coverLarge?: string } | null): string {
  if (!track) return ''
  if (track.ytId && ID_RE.test(track.ytId)) return track.ytId
  const key = String(track.key || '')
  if (key.startsWith('yt:') && ID_RE.test(key.slice(3))) return key.slice(3)
  return ytIdFromPath(track.path) || ytIdFromUrl(track.cover) || ytIdFromUrl(track.coverLarge) || idFromTarget(key) || ''
}

export function ytCoverUrl(id: string, size: 'maxresdefault' | 'sddefault' | 'hqdefault' | 'mqdefault'): string {
  return `https://i.ytimg.com/vi/${id}/${size}.jpg`
}

const MAX_CACHE = 200
const maxresCache = new Map<string, Promise<boolean>>()

export function ytHasMaxres(id: string, fetcher?: typeof fetch): Promise<boolean> {
  if (!ID_RE.test(id)) return Promise.resolve(false)
  const hit = maxresCache.get(id)
  if (hit) return hit
  const doFetch = fetcher || ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init))
  const p = doFetch(ytCoverUrl(id, 'maxresdefault'), { method: 'HEAD' })
    .then(r => !!r && r.ok)
    .catch(() => false)
  if (maxresCache.size >= MAX_CACHE) {
    const oldest = maxresCache.keys().next().value
    if (oldest !== undefined) maxresCache.delete(oldest)
  }
  maxresCache.set(id, p)
  return p
}
