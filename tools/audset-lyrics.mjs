// Дополнительный источник текста песен — audset.net (публичный JSON API:
// /api/v1/search?q=, затем /api/v1/tracks/<id>/lyrics с lyrics и synchronized_lyrics).
// Хаб ходит напрямую с сервера, поэтому CORS и сертификат браузера не мешают.

const UA = 'MangoMusic/2.0 (lyrics lookup)'

const NAMED_ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', laquo: '«', raquo: '»' }

export function decodeHtmlEntities(s) {
  return String(s || '').replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, ent) => {
    if (ent[0] === '#') {
      const code = ent[1].toLowerCase() === 'x' ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10)
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : m
    }
    return Object.prototype.hasOwnProperty.call(NAMED_ENT, ent.toLowerCase()) ? NAMED_ENT[ent.toLowerCase()] : m
  })
}

export function parseAudsetLyrics(html) {
  const src = String(html || '')
  const m = src.match(/<p\b[^>]*class\s*=\s*["'][^"']*\bplain-lyrics\b[^"']*["'][^>]*>([\s\S]*?)<\/p>/i)
  if (!m) return ''
  const text = decodeHtmlEntities(m[1].replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''))
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (text.length < 15 || text.length > 30000) return ''
  return text
}

/** Переводит массив { time, end, text } секунд в строку LRC [mm:ss.xx]. */
export function toLrc(lines) {
  if (!Array.isArray(lines)) return ''
  const rows = []
  for (const line of lines) {
    const t = Number(line?.time)
    const text = String(line?.text || '').trim()
    if (!Number.isFinite(t) || t < 0 || !text) continue
    const min = Math.floor(t / 60)
    const sec = Math.floor(t - min * 60)
    const cs = String(Math.floor(((t * 100) % 100) + 1e-6)).padStart(2, '0')
    rows.push({ t, tag: `[${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${cs}]` + text })
  }
  rows.sort((a, b) => a.t - b.t)
  return rows.map(r => r.tag).join('\n')
}

const normL = s => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/gi, ' ').trim()

function creditsOf(s) {
  return String(s || '').split(/\s*(?:,|&|\/|\bfeat\.?\b|\bft\.?\b)\s*/i).map(normL).filter(Boolean)
}

function stripVer(s) {
  return String(s || '').replace(/\s*[\[(][^\])]*[\])]/g, ' ').replace(/\s{2,}/g, ' ').trim()
}

function verKind(s) {
  if (/\b(slowed|slow\s*down)\b/i.test(s)) return 'slowed'
  if (/\b(sped\s*up|speed\s*up|speedup)\b/i.test(s)) return 'spedup'
  return ''
}

export function scoreAudsetTrack(item, { artist, title, base, duration, strictTitle } = {}) {
  if (!item || (!Number.isInteger(Number(item.id)) && !/^\d+$/.test(String(item.id)))) return 0
  const itTitle = String(item.title || '').trim()
  const qTitle = String(title || '').trim()
  const qBase = String(base || '').trim()
  if (!itTitle || !qTitle) return 0
  // Версии slowed / sped up не подменяют оригинал и наоборот.
  if (verKind(itTitle) !== verKind(qTitle)) return 0

  let sTitle = 0
  if (normL(itTitle) === normL(qTitle)) sTitle = 100
  else if (qBase && normL(itTitle) === normL(qBase) && normL(qTitle) === normL(qBase)) sTitle = 90
  else if (!strictTitle && stripVer(itTitle) && normL(stripVer(itTitle)) === normL(stripVer(qTitle))) sTitle = 60
  if (!sTitle) return 0

  const itArtists = Array.isArray(item.artists) && item.artists.length
    ? item.artists.map(a => (typeof a === 'string' ? a : a?.name || '')).filter(Boolean).join(', ')
    : String(item.artist || '')
  const qCreds = creditsOf(artist)
  const itCreds = creditsOf(itArtists)
  const artistHit = itCreds.length > 0 && qCreds.length > 0 && qCreds.some(c => itCreds.includes(c))
  if (!artistHit) return 0

  let score = sTitle + 30 + (normL(itArtists) === normL(artist) ? 10 : 0)
  const dur = Number(duration) || 0
  const itDur = Number(item.duration) || 0
  if (dur > 0 && itDur > 0) {
    const d = Math.abs(itDur - dur)
    if (d > 45) return 0
    score -= Math.min(40, Math.round(d))
  }
  return score
}

/** Возвращает { plain, synced } (пустые строки, если текста нет). */
export async function fetchAudsetLyrics(opts, deps = {}) {
  const empty = { plain: '', synced: '' }
  const fetchFn = deps.fetch || fetch
  const origin = deps.origin || 'https://audset.net'
  const title = String(opts?.title || '').trim()
  const artist = String(opts?.artist || '').trim()
  if (!title || !artist) return empty
  const queries = [...new Set([opts?.strictTitle ? title : stripVer(title), title].map(q => q.trim()).filter(Boolean))].slice(0, 2)
  let best = null
  for (const q of queries) {
    try {
      const r = await fetchFn(`${origin}/api/v1/search?q=${encodeURIComponent(q)}`, {
        headers: { 'user-agent': UA, accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      })
      if (!r.ok) continue
      const j = await r.json()
      const list = Array.isArray(j?.data) ? j.data : []
      for (const item of list) {
        const sc = scoreAudsetTrack(item, opts)
        if (sc > 0 && (!best || sc > best.sc)) best = { id: String(item.id), sc }
      }
      if (best && best.sc >= 125) break
    } catch {
      // Сеть недоступна или поиск упал — пробуем следующий вариант запроса.
    }
  }
  if (!best) return empty
  try {
    const r = await fetchFn(`${origin}/api/v1/tracks/${best.id}/lyrics`, {
      headers: { 'user-agent': UA, accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    })
    if (!r.ok) return empty
    const j = await r.json()
    const synced = toLrc(j?.synchronized_lyrics)
    let plain = typeof j?.lyrics === 'string' ? j.lyrics.trim() : ''
    if (!plain && synced) plain = synced.replace(/^\[\d+:\d+\.\d+\]/gm, '').replace(/^\[\d+:\d+\]/gm, '').trim()
    return { plain, synced }
  } catch {
    return empty
  }
}
