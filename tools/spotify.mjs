// Spotify без API-ключей: публичный embed, oEmbed и нормализация к формату Mango.
//
// Проверено на живых HTTP-запросах (01.01.2027, IP РФ):
//   GET https://api.spotify.com/v1/playlists/<id>            -> 401 (нужен токен)
//   POST https://accounts.spotify.com/api/token              -> 400 invalid_client без client_id/secret
//   GET https://open.spotify.com/get_access_token            -> 403 URL Blocked
//   GET https://open.spotify.com/api/token                   -> 400 (анонимный токен запрещён ToS)
//   GET https://open.spotify.com/oembed?url=...              -> 200 (только title + thumbnail, без треков)
//   GET https://open.spotify.com/embed/playlist/<id>         -> 200, но pageProps.status=451
//                                                               ("not available in your country")
//   GET https://p.scdn.co/mp3-preview/<hash>                 -> 200/206 audio/mpeg (30-сек MP3, ~350 КБ)
//   GET https://i.scdn.co/image/<hash>                       -> TCP reset с этого хоста
//
// Поэтому модуль НЕ обещает полный звук: embed (если доступен по сети) отдаёт
// метаданные треков и 30-сек audioPreview; полный трек Spotify не отдаёт без DRM.
// Для полного звука используйте полный поиск по «artist title» (YouTube/SoundCloud)
// через resolveSpotifyFullSound() с переданными search/match.
//
// Модуль чистый: сеть только через переданный fetchImpl, файлы не читает и не пишет,
// секретов не содержит. Никаких client id/secret и никаких анонимных токенов.

const SPOTIFY_ID_RE = /^[0-9A-Za-z]{22}$/
const KINDS = new Set(['playlist', 'track', 'album', 'artist'])
const EMBED_BASE = 'https://open.spotify.com/embed/'
const OPEN_BASE = 'https://open.spotify.com/'
const OEMBED_URL = 'https://open.spotify.com/oembed'
const EMBED_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36'

const clean = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim()
const isHttp = (u) => /^https?:\/\//i.test(String(u || ''))
const isYear = (y) => y >= 1900 && y <= 2100

/**
 * Честная карта возможностей без пользовательских ключей.
 * fullAudio=false: полного трека нет ни в embed, ни в Web API (DRM).
 * previewAudio='partial': 30-сек MP3 в audioPreview есть не у каждого трека.
 * likes='oauth-required': лайки и приватные плейлисты требуют OAuth пользователя.
 */
export const SPOTIFY_CAPABILITIES = Object.freeze({
  fullAudio: false,
  previewAudio: 'partial',
  publicPlaylist: 'embed',
  likes: 'oauth-required',
  webApi: 'token-required',
  anonymousToken: false,
})

export class SpotifyError extends Error {
  constructor(code, message, { status = 0, meta = null, cause = null } = {}) {
    super(message, cause ? { cause } : undefined)
    this.name = 'SpotifyError'
    this.code = code
    this.status = status
    if (meta) this.meta = meta
  }
}

function kindOfUri(uri) {
  const m = /^spotify:([a-z]+):/i.exec(String(uri || ''))
  return m ? m[1].toLowerCase() : ''
}

function idOfUri(uri) {
  const s = String(uri || '')
  const m = /^spotify:(?:user:[^:]+:)?(?:playlist|track|album|artist):([0-9A-Za-z]{22})$/i.exec(s)
  return m ? m[1] : ''
}

function makeTarget(kind, rawId, input) {
  const id = decodeURIComponent(String(rawId || '')).trim()
  if (!KINDS.has(kind)) throw new SpotifyError('bad-url', `Spotify: ссылки типа «${kind || '?'}» не поддерживаются`)
  if (!SPOTIFY_ID_RE.test(id)) throw new SpotifyError('bad-url', 'Не понял ссылку Spotify: неверный id')
  return {
    kind,
    id,
    uri: `spotify:${kind}:${id}`,
    url: `${OPEN_BASE}${kind}/${id}`,
    embedUrl: `${EMBED_BASE}${kind}/${id}`,
    input: clean(input),
  }
}

/**
 * Разбирает ссылку/URI/голый id Spotify.
 * Поддерживает open.spotify.com/[intl-xx/][embed/]<kind>/<id>, spotify:<kind>:<id>,
 * legacy spotify:user:<user>:playlist:<id> и голый 22-символьный id (defaultKind).
 * @returns {{kind:'playlist'|'track'|'album'|'artist',id:string,uri:string,url:string,embedUrl:string,input:string}}
 */
export function parseSpotifyUrl(input, { defaultKind = 'playlist' } = {}) {
  const raw = clean(input)
  if (!raw) throw new SpotifyError('bad-url', 'Пустая ссылка Spotify')
  if (/^spotify:/i.test(raw)) {
    const parts = raw.split(':')
    if (parts.length === 5 && parts[1].toLowerCase() === 'user' && parts[3].toLowerCase() === 'playlist') {
      return makeTarget('playlist', parts[4], raw)
    }
    if (parts.length === 3) return makeTarget(parts[1].toLowerCase(), parts[2], raw)
    throw new SpotifyError('bad-url', 'Не понял ссылку Spotify')
  }
  if (SPOTIFY_ID_RE.test(raw)) {
    if (!KINDS.has(defaultKind)) throw new SpotifyError('bad-url', 'Неизвестный тип ссылки Spotify')
    return makeTarget(defaultKind, raw, raw)
  }
  let url
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : 'https://' + raw)
  } catch {
    throw new SpotifyError('bad-url', 'Не понял ссылку Spotify')
  }
  if (!/^https?:$/.test(url.protocol) || !['open.spotify.com', 'play.spotify.com', 'embed.spotify.com'].includes(url.hostname.toLowerCase())) {
    throw new SpotifyError('bad-url', 'Это не ссылка Spotify')
  }
  const m = /^\/(?:intl-[a-z]{2}(?:-[a-z]{2})?\/)?(?:embed\/)?(playlist|track|album|artist)\/([^/]+)\/?$/i.exec(url.pathname)
  if (!m) throw new SpotifyError('bad-url', 'Не понял ссылку Spotify: нужна ссылка на плейлист, трек, альбом или артиста')
  return makeTarget(m[1].toLowerCase(), m[2], raw)
}

function resolveTarget(input, options) {
  return input && typeof input === 'object' && input.kind && input.id && input.embedUrl
    ? input
    : parseSpotifyUrl(input, options)
}

function imageFromSources(sources) {
  if (!Array.isArray(sources)) return ''
  const rows = sources.filter((s) => s && isHttp(s.url))
  if (!rows.length) return ''
  const sized = rows
    .filter((s) => Number(s.width) > 0)
    .sort((a, b) => Number(b.width) - Number(a.width))
  return String((sized[0] || rows[0]).url)
}

function extractNextData(html) {
  const m = /<script[^>]*\bid=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i.exec(String(html || ''))
  if (!m) throw new SpotifyError('bad-response', 'Spotify: в ответе нет __NEXT_DATA__')
  try {
    return JSON.parse(m[1])
  } catch (e) {
    throw new SpotifyError('bad-response', 'Spotify: не разобрал __NEXT_DATA__', { cause: e })
  }
}

/** Нормализация одного трека из публичного embed (ms -> сек, audioPreview -> preview). */
function normalizeEmbedTrack(item, { fallbackCover = '' } = {}) {
  if (!item || typeof item !== 'object') return null
  const uri = clean(item.uri)
  const uriMatch = /^spotify:track:([0-9A-Za-z]{22})$/i.exec(uri)
  const id = uriMatch ? uriMatch[1] : (SPOTIFY_ID_RE.test(clean(item.id)) ? clean(item.id) : '')
  if (!id) return null // spotify:local:..., эпизоды и прочие не-треки
  const title = clean(item.title || item.name)
  const artist = clean(
    item.subtitle
    || (Array.isArray(item.artists) ? item.artists.map((a) => clean(a && a.name)).filter(Boolean).join(', ') : '')
    || item.artist
    || '',
  )
  if (!title || !artist) return null
  const press = item.albumOfTrack || item.album || null
  const cover = imageFromSources(press && press.coverArt && press.coverArt.sources)
    || imageFromSources(item.coverArt && item.coverArt.sources)
    || fallbackCover
  const year = Number(press && press.date && press.date.year) || Number(item.year) || 0
  const preview = isHttp(item.audioPreview && item.audioPreview.url) ? String(item.audioPreview.url) : (isHttp(item.preview_url) ? String(item.preview_url) : '')
  const durationMs = Number(item.duration || item.durationMs || item.duration_ms) || 0
  return {
    id,
    source: 'spotify',
    spotifyUri: uri && uriMatch ? uri : `spotify:track:${id}`,
    artist,
    title,
    album: clean((press && press.name) || ''),
    cover,
    duration: Math.round(durationMs / 1000),
    year: isYear(year) ? year : 0,
    preview,
    previewFormat: clean(item.audioPreview && item.audioPreview.format),
    explicit: Boolean(item.isExplicit ?? item.explicit),
    playable: item.isPlayable !== false,
  }
}

/**
 * Чистый разбор HTML публичного embed (open.spotify.com/embed/<kind>/<id>).
 * Возвращает плейлист/альбом/трек в формате, совместимом с ym-transfer.parsePlaylist:
 * { kind, id, sourceId, title, owner, cover, url, count, tracks, missing }.
 * missing — 1-based позиции исходного списка, которые не удалось нормализовать
 * (local-файлы, null, записи без артиста/названия). Неиграбельные треки остаются
 * в tracks с playable:false и пустым preview — их можно искать в полном звуке.
 */
export function parseSpotifyEmbed(html, { url = '' } = {}) {
  const data = extractNextData(html)
  const pageProps = data && data.props && data.props.pageProps
  if (!pageProps || typeof pageProps !== 'object') {
    throw new SpotifyError('bad-response', 'Spotify: пустой ответ embed')
  }
  const pageStatus = Number(pageProps.status) || 0
  if (pageStatus && pageStatus !== 200) {
    if (pageStatus === 451) throw new SpotifyError('geo-blocked', 'Spotify недоступен в этой стране (451)', { status: 451 })
    throw new SpotifyError('unavailable', `Spotify embed вернул статус ${pageStatus}`, { status: pageStatus })
  }
  const entity = pageProps.state && pageProps.state.data && pageProps.state.data.entity
  if (!entity || typeof entity !== 'object') {
    throw new SpotifyError('empty', 'Spotify не вернул данные плейлиста')
  }
  const kind = clean(entity.type).toLowerCase() || kindOfUri(entity.uri) || 'playlist'
  const id = clean(entity.id) || idOfUri(entity.uri)
  if (!id) throw new SpotifyError('bad-response', 'Spotify: в embed нет id')
  const cover = imageFromSources(entity.coverArt && entity.coverArt.sources) || (isHttp(entity.cover) ? String(entity.cover) : '')
  const fallbackCover = kind === 'playlist' ? '' : cover
  const rows = Array.isArray(entity.trackList) ? entity.trackList : []
  const targets = rows.length ? rows : (kind === 'track' ? [entity] : [])
  if (!targets.length) {
    throw new SpotifyError('empty', kind === 'playlist' ? 'Плейлист пуст или недоступен' : 'Spotify не вернул треки')
  }
  const tracks = []
  const missing = []
  for (const [i, row] of targets.entries()) {
    const track = normalizeEmbedTrack(row, { fallbackCover })
    if (!track) { missing.push(i + 1); continue }
    tracks.push(track)
  }
  if (!tracks.length) throw new SpotifyError('empty', 'Spotify не вернул данные ни одного трека')
  const title = clean(entity.title || entity.name) || 'Spotify'
  const owner = clean(entity.subtitle || (entity.owner && (entity.owner.displayName || entity.owner.name)) || '')
  return {
    kind,
    id,
    sourceId: `spotify:${kind}:${id}`,
    title,
    owner,
    cover,
    url: url || `${OPEN_BASE}${kind}/${id}`,
    count: tracks.length,
    tracks,
    missing,
  }
}

/**
 * Скачивает публичный embed и разбирает его. kind/id берутся из ссылки.
 * HTTP 451 или страница с pageProps.status=451 -> SpotifyError('geo-blocked').
 */
export async function fetchSpotifyEmbed(input, { fetchImpl = fetch, timeoutMs = 15000, headers = {} } = {}) {
  const target = resolveTarget(input)
  let res
  try {
    res = await fetchImpl(target.embedUrl, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent': EMBED_UA,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        ...headers,
      },
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (e) {
    throw new SpotifyError('network', 'Spotify: сеть недоступна (' + String((e && e.message) || e) + ')', { cause: e })
  }
  if (res.status === 451) throw new SpotifyError('geo-blocked', 'Spotify недоступен в этой стране (451)', { status: 451 })
  if (res.status === 404) throw new SpotifyError('not-found', 'Spotify: плейлист не найден (404)', { status: 404 })
  if (res.status === 429) throw new SpotifyError('rate-limited', 'Spotify временно ограничил запросы (429)', { status: 429 })
  if (!res.ok) throw new SpotifyError('http-error', `Spotify embed вернул HTTP ${res.status}`, { status: res.status })
  const html = await res.text()
  const playlist = parseSpotifyEmbed(html, { url: target.url })
  return { ...playlist, kind: playlist.kind || target.kind, id: playlist.id || target.id, embedUrl: target.embedUrl }
}

/**
 * Метаданные публичной страницы Spotify через oEmbed: только название, обложка,
 * размеры и embed-ссылка. Списка треков и превью здесь нет.
 */
export async function fetchSpotifyOembed(input, { fetchImpl = fetch, timeoutMs = 10000, headers = {} } = {}) {
  const target = resolveTarget(input)
  const endpoint = `${OEMBED_URL}?url=${encodeURIComponent(target.url)}`
  let res
  try {
    res = await fetchImpl(endpoint, {
      method: 'GET',
      headers: { 'User-Agent': EMBED_UA, 'Accept': 'application/json', ...headers },
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (e) {
    throw new SpotifyError('network', 'Spotify oEmbed: сеть недоступна (' + String((e && e.message) || e) + ')', { cause: e })
  }
  if (!res.ok) throw new SpotifyError('http-error', `Spotify oEmbed вернул HTTP ${res.status}`, { status: res.status })
  let data
  try {
    data = await res.json()
  } catch (e) {
    throw new SpotifyError('bad-response', 'Spotify oEmbed: не разобрал JSON', { cause: e })
  }
  return {
    title: clean(data && data.title),
    cover: data && isHttp(data.thumbnail_url) ? String(data.thumbnail_url) : '',
    width: Number(data && data.thumbnail_width) || 0,
    height: Number(data && data.thumbnail_height) || 0,
    embedUrl: data && isHttp(data.iframe_url) ? String(data.iframe_url) : target.embedUrl,
    provider: clean(data && data.provider_name) || 'Spotify',
    url: target.url,
  }
}

/**
 * Публичный плейлист Spotify. Сначала embed (метаданные треков + превью).
 * Если embed гео-заблокирован (451), при oembedFallback=true пробует oEmbed:
 * бросает SpotifyError('geo-blocked') с e.meta = { title, cover } (без треков).
 */
export async function fetchSpotifyPlaylist(input, {
  fetchImpl = fetch,
  timeoutMs = 15000,
  oembedTimeoutMs = 10000,
  oembedFallback = true,
  headers = {},
} = {}) {
  const target = resolveTarget(input, { defaultKind: 'playlist' })
  if (target.kind !== 'playlist') throw new SpotifyError('bad-url', 'Нужна ссылка на плейлист Spotify')
  try {
    return await fetchSpotifyEmbed(target, { fetchImpl, timeoutMs, headers })
  } catch (e) {
    if (!oembedFallback || !(e instanceof SpotifyError) || e.code !== 'geo-blocked') throw e
    let meta = null
    try {
      meta = await fetchSpotifyOembed(target, { fetchImpl, timeoutMs: oembedTimeoutMs, headers })
    } catch {
      meta = null
    }
    if (meta) {
      throw new SpotifyError('geo-blocked', e.message + '. Доступны только название и обложка', { status: e.status || 451, meta })
    }
    throw e
  }
}

/** Отбор треков для скачивания/переноса. Семантика та же, что у ym-transfer.selectTracks. */
export function selectSpotifyTracks(playlist, body = {}) {
  const { mode, limit, sourceId, trackIds } = body || {}
  const missing = new Set(playlist.missing || [])
  const total = playlist.count + missing.size
  if (mode !== undefined) {
    if (mode !== 'download' || !Number.isInteger(limit) || limit < 1) throw new Error('Выбери хотя бы один трек')
    if (limit > total) throw new Error(`В плейлисте только ${total} треков. Уменьши количество`)
    let next = 0
    if (sourceId !== playlist.sourceId || !Array.isArray(trackIds) || trackIds.length !== limit ||
      trackIds.some((id, i) => id !== (missing.has(i + 1) ? null : playlist.tracks[next++].id))) {
      throw new Error('Плейлист изменился. Открой предпросмотр заново')
    }
  }
  const tracks = limit > 0
    ? playlist.tracks.slice(0, limit - [...missing].filter((n) => n <= limit).length)
    : playlist.tracks
  if (!tracks.length) throw new Error('Среди выбранных треков нет доступных')
  return { ...playlist, tracks, count: tracks.length }
}

// --- Web API (документированная схема; живьём без токена не проверялось: API отдаёт 401) ---

function normalizeApiTrack(tr) {
  if (!tr || typeof tr !== 'object') return null
  if (tr.type === 'episode') return null
  const id = clean(tr.id)
  if (!SPOTIFY_ID_RE.test(id)) return null
  const title = clean(tr.name || tr.title)
  const artist = Array.isArray(tr.artists)
    ? tr.artists.map((a) => clean(a && a.name)).filter(Boolean).join(', ')
    : clean(tr.artist || tr.subtitle)
  if (!title || !artist) return null
  const album = tr.album && typeof tr.album === 'object' ? tr.album : null
  const images = album && Array.isArray(album.images)
    ? album.images.map((i) => ({ url: i && i.url, width: i && i.width, height: i && i.height }))
    : []
  const year = Number(String((album && album.release_date) || '').slice(0, 4)) || 0
  return {
    id,
    source: 'spotify',
    spotifyUri: clean(tr.uri) || `spotify:track:${id}`,
    artist,
    title,
    album: clean(album && album.name),
    cover: imageFromSources(images),
    duration: Math.round((Number(tr.duration_ms) || 0) / 1000),
    year: isYear(year) ? year : 0,
    preview: isHttp(tr.preview_url) ? String(tr.preview_url) : '',
    previewFormat: '',
    explicit: Boolean(tr.explicit),
    playable: tr.is_playable !== false,
  }
}

/**
 * Чистый маппинг ответа Web API GET /v1/playlists/{id}
 * (поля: id, name, owner.display_name, images[], tracks.items[].track, tracks.total).
 * Для живого запроса нужен токен (client credentials или OAuth), в модуле его нет.
 */
export function parseSpotifyApiPlaylist(payload, { url = '' } = {}) {
  if (!payload || typeof payload !== 'object') throw new SpotifyError('bad-response', 'Spotify API: пустой ответ')
  const container = payload.tracks
  const rows = Array.isArray(container?.items) ? container.items : (Array.isArray(container) ? container : [])
  if (!rows.length) throw new SpotifyError('empty', 'Плейлист пуст или недоступен')
  const tracks = []
  const missing = []
  for (const [i, row] of rows.entries()) {
    const track = normalizeApiTrack(row && row.track ? row.track : row)
    if (!track) { missing.push(i + 1); continue }
    tracks.push(track)
  }
  if (!tracks.length) throw new SpotifyError('empty', 'Spotify не вернул данные ни одного трека')
  const id = clean(payload.id)
  const images = Array.isArray(payload.images)
    ? payload.images.map((im) => ({ url: im && im.url, width: im && im.width, height: im && im.height }))
    : []
  const total = Number(container && container.total) || 0
  return {
    kind: 'playlist',
    id,
    sourceId: id ? `spotify:playlist:${id}` : 'spotify:playlist',
    title: clean(payload.name) || 'Spotify',
    owner: clean((payload.owner && (payload.owner.display_name || payload.owner.name)) || ''),
    cover: imageFromSources(images),
    url,
    count: tracks.length,
    tracks,
    missing,
    ...(total > rows.length ? { omitted: total - rows.length } : {}),
  }
}

/**
 * Чистый маппинг ответа Web API GET /v1/me/tracks (сохранённые треки / лайки).
 * Живьём требует OAuth пользователя со scope user-library-read; анонимно недоступно.
 */
export function parseSpotifyApiSavedTracks(payload, { title = 'Spotify: Мне нравится' } = {}) {
  const rows = Array.isArray(payload) ? payload : (Array.isArray(payload?.items) ? payload.items : [])
  if (!rows.length) throw new SpotifyError('empty', 'В Spotify нет сохранённых треков')
  const tracks = []
  const missing = []
  for (const [i, row] of rows.entries()) {
    const track = normalizeApiTrack(row && row.track ? row.track : row)
    if (!track) { missing.push(i + 1); continue }
    tracks.push(track)
  }
  if (!tracks.length) throw new SpotifyError('empty', 'Spotify не вернул данные ни одного трека')
  const total = Number(payload && payload.total) || 0
  return {
    kind: 'liked',
    id: 'liked',
    sourceId: 'spotify:liked',
    title,
    owner: '',
    cover: '',
    url: 'https://open.spotify.com/collection/tracks',
    count: tracks.length,
    tracks,
    missing,
    ...(total > rows.length ? { omitted: total - rows.length } : {}),
  }
}

// --- Интеграция с каталогом и полным звуком ---

export function spotifyCatalogTrackId(trackOrId) {
  const raw = trackOrId && typeof trackOrId === 'object' ? trackOrId.id : trackOrId
  const id = clean(raw).replace(/^spotify:/i, '')
  return id ? `spotify:${id}` : ''
}

/** Треки для catalog-playlists.addTrack/merge-хранилища Mango (id с префиксом spotify:). */
export function toCatalogTracks(tracks) {
  return (Array.isArray(tracks) ? tracks : [])
    .filter((t) => t && t.id && t.title)
    .map((t) => ({
      id: spotifyCatalogTrackId(t),
      artist: clean(t.artist),
      title: clean(t.title),
      album: clean(t.album),
      cover: t.cover || '',
      duration: Number(t.duration) || 0,
      preview: t.preview || '',
      source: 'spotify',
    }))
}

/** Поисковые запросы «artist title» для поиска полного звука в YouTube/SoundCloud. */
export function spotifyTrackQueries(track) {
  const title = clean(track && track.title)
  const artist = clean(track && track.artist)
  if (!title) return []
  const withoutFeat = title.replace(/\s*[\(\[]\s*(?:feat\.?|ft\.?|featuring|with)\s+[^)\]]*[\)\]]/gi, '').trim()
  const mainArtist = artist.split(',')[0].trim()
  const out = []
  const add = (q) => {
    const v = clean(q)
    if (v && !out.includes(v)) out.push(v)
  }
  if (artist) {
    add(`${artist} ${title}`)
    add(`${artist} - ${title}`)
    if (withoutFeat && withoutFeat !== title) add(`${artist} ${withoutFeat}`)
  }
  if (mainArtist && mainArtist !== artist) {
    add(`${mainArtist} ${withoutFeat || title}`)
    add(`${mainArtist} - ${withoutFeat || title}`)
  }
  if (!artist) add(title)
  return out.slice(0, 4)
}

/**
 * Ищет полный звук для треков Spotify переданными функциями.
 * search(query, track) -> кандидаты (например, scSearch/ytSearch);
 * match(candidates, track, query) -> лучший кандидат или null (опционально).
 * Ничего не качает и не знает про источники — только связывает запросы с поиском.
 */
export async function resolveSpotifyFullSound(tracks, { search, match, concurrency = 2 } = {}) {
  if (typeof search !== 'function') throw new SpotifyError('bad-argument', 'Нужна функция поиска полного звука search(query, track)')
  const list = Array.isArray(tracks) ? tracks : []
  if (!list.length) return []
  const out = new Array(list.length)
  const workers = Math.max(1, Math.min(Math.max(1, Number(concurrency) || 1), list.length))
  let next = 0
  async function worker() {
    while (next < list.length) {
      const i = next++
      const track = list[i]
      const queries = spotifyTrackQueries(track)
      let best = null
      let fullQuery = ''
      for (const query of queries) {
        let candidates = []
        try {
          const result = await search(query, track)
          candidates = Array.isArray(result) ? result : []
        } catch {
          candidates = []
        }
        let pick = null
        try {
          pick = typeof match === 'function' ? await match(candidates, track, query) : (candidates[0] || null)
        } catch {
          pick = null
        }
        if (pick) {
          best = pick
          fullQuery = query
          break
        }
      }
      out[i] = { ...track, full: best, fullQuery, queries }
    }
  }
  await Promise.all(Array.from({ length: workers }, () => worker()))
  return out
}
