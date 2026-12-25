export type SharedTrack = { title: string; artist: string; duration?: number; cover?: string; ref?: string }
type Source = SharedTrack & { key?: string; ymId?: string; ytId?: string }
const publicId = /^(?:(?:ym|dz|sc|deezer|itunes):[1-9]\d{0,17}|yt:[\w-]{11})$/
const artwork = /^https:\/\/(?:avatars\.yandex\.net\/get-music-content|i\.ytimg\.com\/vi|e-cdns-images\.dzcdn\.net\/images\/cover|is[1-5]-ssl\.mzstatic\.com\/image\/thumb)\/[\w./-]{1,300}$/
function sourceId(t: Source) {
  const key = t.key?.replace(/^cat:/, '')
  return [t.ytId && 'yt:' + t.ytId, key, t.ymId && 'ym:' + t.ymId, t.ref].find(x => x && publicId.test(x))
}

export function exactVersion<T extends Source>(track: SharedTrack, rows: T[]) {
  const same = (a: string, b: string) => a.trim().normalize().toLowerCase() === b.trim().normalize().toLowerCase()
  const found = rows.filter(t => same(track.artist, t.artist) && same(track.title, t.title) &&
    (!track.ref || sourceId(t) === track.ref) && (!track.duration || Math.round(t.duration || 0) === track.duration))
  return track.ref || found.length === 1 ? found.slice(0, 1) : []
}

const APP = 'mangomusic://track/v1/'
const webPrefix = (origin: string) => {
  if (!origin || !/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}\/?$/.test(origin)) return ''
  try { return new URL(origin).origin + '/#track/v1/' } catch { return '' }
}
const MAX = 1800
const validText = (value: unknown) => typeof value === 'string' && value.trim().length > 0 && value.length <= 240 && !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069\\]|:\/|^\s*\/|file:/i.test(value)

function validTrack(value: unknown): value is SharedTrack {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const t = value as Record<string, unknown>
  return validText(t.title) && validText(t.artist) &&
    (t.duration === undefined || (Number.isInteger(t.duration) && Number(t.duration) > 0 && Number(t.duration) <= 86400)) &&
    (t.cover === undefined || (typeof t.cover === 'string' && artwork.test(t.cover) && !t.cover.includes('..'))) &&
    (t.ref === undefined || (typeof t.ref === 'string' && publicId.test(t.ref))) &&
    Object.keys(t).every(k => ['title', 'artist', 'duration', 'cover', 'ref'].includes(k))
}

export function encodeTrackLink(item: Source, httpsOrigin = ''): string {
  const track: SharedTrack = { title: item.title.trim(), artist: item.artist.trim(), ref: sourceId(item) }
  if (item.duration) track.duration = Math.round(item.duration)
  if (item.cover && artwork.test(item.cover) && !item.cover.includes('..')) track.cover = item.cover
  if (!validTrack(track)) throw new Error('Invalid track metadata')
  const payload = btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(track)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  const link = (webPrefix(httpsOrigin) || APP) + payload
  if (payload.length > 1600 || link.length > MAX) throw new Error('Track link too long')
  return link
}

export function decodeTrackLink(input: string, httpsOrigin?: string): SharedTrack | null {
  if (typeof input !== 'string' || input.length > MAX || input !== input.trim()) return null
  const prefix = input.startsWith(APP) ? APP : webPrefix(httpsOrigin || '')
  if (!prefix || !input.startsWith(prefix)) return null
  const payload = input.slice(prefix.length)
  if (!/^[A-Za-z0-9_-]{1,1600}$/.test(payload)) return null
  try {
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/')
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(base64), c => c.charCodeAt(0)))
    const value = JSON.parse(decoded)
    return validTrack(value) ? value : null
  } catch { return null }
}
