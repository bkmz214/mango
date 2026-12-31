// Обёртка над Subsonic API Navidrome.
// Внутри Tauri запросы идут через Rust-команду nd_get (обходит CORS).

/** Картинки тянем через хаб: он кэширует и отдаёт их с localhost, без медленных внешних запросов. */
export const HUB_BASE = 'http://127.0.0.1:4540'
export function hubImg(u?: string): string {
  return u ? HUB_BASE + '/img?u=' + encodeURIComponent(u) : ''
}

// Адрес и доступ к Navidrome приходят с хаба (/config): держать пароль в бандле нельзя,
// его видно в исходниках фронта. Пока конфиг не загружен — пустые значения.
const DEFAULT_BASE = 'http://127.0.0.1:4533/rest'
let BASE = DEFAULT_BASE
let CREDS = { u: '', p: '' }
let CLIENT = 'MangoMusic'
let VERSION = '1.16.1'
let configReady: Promise<void> | null = null

/** Делим один запрос между вызовами, но после сбоя разрешаем повтор. */
export function loadConfig(): Promise<void> {
  if (!configReady) {
    const request: Promise<void> = Promise.resolve().then(async () => {
      const r = await fetch(HUB_BASE + '/config', { cache: 'no-store', signal: AbortSignal.timeout(5000) })
      if (r.ok === false) throw new Error('Hub config unavailable')
      const { navidrome } = await r.json()
      if (!navidrome?.user) throw new Error('Navidrome config unavailable')
      if (configReady !== request) return
      BASE = navidrome.base || DEFAULT_BASE
      CREDS = { u: navidrome.user, p: navidrome.password || '' }
      CLIENT = navidrome.client || 'MangoMusic'
      VERSION = navidrome.version || '1.16.1'
    }).catch(() => {
      if (configReady !== request) return
      configReady = null
      BASE = DEFAULT_BASE
      CREDS = { u: '', p: '' }
    })
    configReady = request
  }
  return configReady
}

// Стартуем загрузку сразу: nd() зовут из компонентов без ожидания.
loadConfig()

const tauri = (window as any).__TAURI__

function qs(extra: Record<string, string | number | string[] | undefined>): string {
  const p = new URLSearchParams({
    u: CREDS.u,
    p: CREDS.p,
    v: VERSION,
    c: CLIENT,
    f: 'json',
  })
  for (const [k, v] of Object.entries(extra)) {
    if (Array.isArray(v)) { for (const x of v) if (x !== '') p.append(k, String(x)); continue }
    if (v !== undefined && v !== '') p.set(k, String(v))
  }
  return p.toString()
}

export async function nd(endpoint: string, extra: Record<string, string | number | string[] | undefined> = {}) {
  // Настройки грузятся один раз на старте; без ожидания первый запрос ушёл бы без пароля.
  const request = loadConfig()
  await request
  if (configReady !== request) throw new Error('Hub config unavailable')
  const url = `${BASE}/${endpoint}?${qs(extra)}`
  let raw: string
  if (tauri?.core?.invoke) {
    raw = await tauri.core.invoke('nd_get', { url })
  } else {
    const r = await fetch('/nd/' + endpoint + '?' + qs(extra))
    raw = await r.text()
  }
  let json: any
  try { json = JSON.parse(raw) } catch { return {} }
  return json['subsonic-response'] ?? json
}

export function streamUrl(id: string) {
  return `${BASE}/stream?${qs({ id })}`
}

export function coverUrl(id?: string) {
  if (!id) return ''
  return `${BASE}/getCoverArt?${qs({ id, size: 300 })}`
}

export type Album = {
  id: string
  name: string
  artist?: string
  coverArt?: string
  songCount?: number
  year?: number
}

export type Song = {
  autoCover?: boolean
  ytId?: string
  /** Идентификатор трека Яндекса: по нему лайкнутый онлайн-трек можно воспроизвести. */
  ymId?: string
  /** Прямая ссылка SoundCloud для лайкнутого онлайн-трека. */
  scUrl?: string
  /** Исходный ключ элемента (cat:…, ym:…, yt:…): нужен лайку, чтобы не терять catalogId. */
  sourceKey?: string
  path?: string
  id: string
  title: string
  artist?: string
  album?: string
  duration?: number
  coverArt?: string
  playCount?: number
  cover?: string
  preview?: string
  source?: string
  // Теги файла: по ним фильтр отличает треки, сгенерированные ИИ (ai-tags.ts).
  genres?: { name?: string }[]
  comment?: string
  moods?: string[]
}

export type Playlist = {
  id: string
  name: string
  songCount?: number
  catalogCount?: number
  source?: string
}

// Явный повтор всегда запрашивает актуальные настройки до первого ping.
export async function refreshLibraryConnection(): Promise<boolean | 'auth'> {
  configReady = null
  return ping(1)
}

export async function ping(retries = 6): Promise<boolean | 'auth'> {
  for (let i = 0; i < retries; i++) {
    try {
      const r = await nd('ping')
      if (r?.status === 'ok') return true
      if (r?.status === 'failed' && Number(r.error?.code) === 40) {
        configReady = null
        return 'auth'
      }
    } catch {
      /* сервер ещё поднимается */
    }
    if (i + 1 < retries) await new Promise((res) => setTimeout(res, 1000))
  }
  return false
}

// Проверяем ввод до записи, только на локальном сервере приложения.
export async function reconnectLibrary(password: string): Promise<boolean> {
  if (!password || password !== password.trim() || !tauri?.core?.invoke) return false
  try {
    await loadConfig()
    if (!configReady || BASE !== 'http://127.0.0.1:4533/rest') return false
    const response = await nd('ping', { p: password })
    if (response?.status !== 'ok') return false
    const saved = await hubSetupSave({ navidrome: { password } })
    configReady = null
    return saved.ok && saved.navidrome?.ok === true
  } catch {
    return false
  }
}

export async function albumList(type = 'alphabeticalByName', size = 60): Promise<Album[]> {
  const r = await nd('getAlbumList2', { type, size })
  return r?.albumList2?.album ?? []
}

export async function albumTracks(id: string): Promise<Song[]> {
  const r = await nd('getAlbum', { id })
  return r?.album?.song ?? []
}

export async function searchSongs(q: string): Promise<Song[]> {
  const r = await nd('search3', { query: q, songCount: 120 })
  return r?.searchResult3?.song ?? []
}

// --- похожесть названий: чтобы поиск находил много «почти того же» ---
const STOP_WORDS = new Set(['feat', 'ft', 'featuring', 'remix', 'remaster', 'version', 'edit', 'radio', 'extended', 'mix', 'official', 'audio', 'lyrics', 'the', 'and'])

export function normWords(s: string) {
  return String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/gi, ' ').trim()
}

function bigrams(s: string) {
  const t = ' ' + normWords(s) + ' '
  const set = new Set<string>()
  for (let i = 0; i < t.length - 1; i++) set.add(t.slice(i, i + 2))
  return set
}

export function simTitle(want: string, cand: string) {
  const w = normWords(want)
  const c = normWords(cand)
  if (!w || !c) return 0
  if (w === c) return 1
  const A = bigrams(want)
  const B = bigrams(cand)
  let s = 0
  if (A.size && B.size) {
    let n = 0
    for (const x of A) if (B.has(x)) n++
    s = ((2 * n) / (A.size + B.size)) * 0.8
  }
  if (c.startsWith(w + ' ')) s = Math.max(s, 0.9)
  else if (c.includes(w)) s = Math.max(s, 0.78)
  const wt = w.split(' ').filter((x) => x.length > 1 && !STOP_WORDS.has(x))
  if (wt.length) {
    const ct = c.split(' ')
    let hit = 0
    for (const t of wt) if (ct.some((x) => x === t || (t.length > 3 && x.startsWith(t)) || (x.length > 3 && t.startsWith(x)))) hit++
    s = Math.max(s, (hit / wt.length) * 0.85)
  }
  return s
}

export function rankByTitle<T extends { title?: string; artist?: string; playCount?: number }>(list: T[], q: string): T[] {
  return list
    .map((it) => ({ it, sc: simTitle(q, it.title || '') * 2 + simTitle(q, it.artist || '') * 0.5 + Math.min(0.15, (it.playCount || 0) / 200) }))
    .sort((a, b) => b.sc - a.sc)
    .map((x) => x.it)
}

/** Ищет по библиотеке несколькими вариантами запроса и сортирует по похожести названия. */
export async function searchSongsDeep(q: string): Promise<Song[]> {
  const words = q.split(/\s+/).filter(Boolean)
  const variants = new Set<string>([q])
  if (words.length >= 2) {
    variants.add(words.slice(0, -1).join(' '))
    variants.add(words.slice(1).join(' '))
  }
  if (words.length >= 3) variants.add(words.slice(0, 2).join(' '))
  const list: Song[] = []
  await Promise.all([...variants].slice(0, 3).map(async (v) => {
    try {
      const r = await nd('search3', { query: v, songCount: 160 })
      list.push(...(r?.searchResult3?.song ?? []))
    } catch { /* вариант не сработал */ }
  }))
  const seen = new Map<string, Song>()
  for (const s of list) if (s && s.id && !seen.has(s.id)) seen.set(s.id, s)
  return rankByTitle([...seen.values()], q).slice(0, 150)
}

/** Свои обложки треков: ключ — нормализованные `artist|title`. */
export async function trackCovers(): Promise<Record<string, string>> {
  try {
    const raw = await (await fetch('http://127.0.0.1:4540/track-cover')).text()
    const j = JSON.parse(raw)
    return (j && j.covers) || {}
  } catch {
    return {}
  }
}

/** Поставить свою обложку треку. dataUrl пустой — сбросить. */
export async function setTrackCover(artist: string, title: string, dataUrl: string): Promise<string> {
  const r = await fetch('http://127.0.0.1:4540/track-cover', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ artist, title, dataUrl }),
  })
  const j = await r.json().catch(() => ({} as any))
  if (!r.ok) throw new Error((j && j.error) || 'не удалось сохранить обложку')
  return (j && j.cover) || ''
}

/** Своя обложка плейлиста. Пустая строка — вернуть автоматическую (последний трек). */
export async function setPlaylistCover(id: string, cover: string): Promise<void> {
  const r = await fetch('http://127.0.0.1:4540/playlist-cover', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, cover }),
  })
  if (!r.ok) throw new Error('не удалось сохранить обложку')
  // Старый Hub не различает собственную обложку и результат автоматического выбора.
  try {
    const key = 'mango.customPlaylistCover.' + id
    if (cover.trim()) localStorage.setItem(key, '1')
    else localStorage.removeItem(key)
  } catch { /* хранилище недоступно */ }
}

export async function playlists(): Promise<Playlist[]> {
  const r = await nd('getPlaylists')
  const local: Playlist[] = r?.playlists?.playlist ?? []
  try {
    const raw = JSON.parse(await hubCall('/catalog-playlists'))
    const cat: Playlist[] = (raw.playlists || []).filter((p: any) => !p.auto).map((p: any) => ({ id: String(p.id), name: p.name, catalogCount: p.catalogCount || 0 }))
    for (const c of cat) {
      const hit = local.find((p) => p.id === c.id)
      if (hit) { hit.catalogCount = c.catalogCount; hit.name = c.name }
      else local.push({ ...c, source: 'catalog' })
    }
  } catch {
    /* хаб недоступен — работаем на одних Navidrome-плейлистах */
  }
  return local
}

export async function playlistSongs(id: string): Promise<Song[]> {
  let list: Song[] = []
  try {
    const r = await nd('getPlaylist', { id })
    list = r?.playlist?.entry ?? []
  } catch {
    /* чисто каталожный плейлист в Navidrome не найден */
  }
  let order: string[] = []
  try {
    const raw = JSON.parse(await hubCall('/catalog-playlists/' + encodeURIComponent(id)))
    order = (raw.playlist && raw.playlist.order) || []
    const tracks = (raw.playlist && raw.playlist.tracks) || []
    for (const t of tracks) {
      // Локальный трек, добавленный в каталожный плейлист (например, перенесённый
      // из Яндекса и существующий только на хабе): id остаётся cat:local:…, чтобы
      // удаление и порядок шли через каталожное хранилище, а плеер получает songId.
      list.push({
        id: 'cat:' + t.id,
        autoCover: raw.playlist.autoCoverId === t.id,
        title: t.title || '',
        artist: t.artist || '',
        album: t.album || '',
        duration: t.duration || 0,
        cover: t.cover || '',
        preview: t.preview || '',
        ...(t.scUrl ? { scUrl: t.scUrl } : {}),
        ...(t.ymId ? { ymId: String(t.ymId) } : {}),
        source: t.source || 'catalog',
      } as Song)
    }
  } catch {
    /* нет каталожной части */
  }
  // Порядок задаёт пользователь, а не сервер: сортируем по оверлею.
  // Чего в оверлее нет (трек добавили снаружи) — уходит в хвост, как было.
  if (order.length) {
    const rank = new Map<string, number>()
    order.forEach((tid, i) => {
      const key = String(tid)
      rank.set(key, i)
      // Старые записи могли сохранить локальный id без префикса «s:».
      if (!key.startsWith('cat:') && !key.startsWith('s:')) rank.set('s:' + key, i)
    })
    list = list
      .map((s, i) => ({ s, i }))
      .sort((a, b) => (rank.get(orderKeyOf(a.s.id)) ?? 1e9) - (rank.get(orderKeyOf(b.s.id)) ?? 1e9) || a.i - b.i)
      .map((x) => x.s)
  }
  return list
}

/** Ключ порядка: каталожные треки и локальные из Navidrome не должны совпадать. */
export function orderKeyOf(id: string | number): string {
  const key = String(id)
  return key.startsWith('cat:') || key.startsWith('s:') ? key : 's:' + key
}

/** Каталожный трек в плейлист — без скачивания. */
export async function addCatalogToPlaylist(playlistId: string, track: { id: string; artist?: string; title?: string; album?: string; cover?: string; preview?: string; duration?: number; scUrl?: string; ymId?: string; source?: string }, playlistName = '') {
  // Tauri-мост возвращает тело ответа даже при 4xx/5xx, поэтому проверяем ok сами.
  const raw = await hubCall('/catalog-playlists/' + encodeURIComponent(playlistId) + '/tracks', JSON.stringify({ track, name: playlistName }))
  const res = JSON.parse(raw || '{}')
  if (res?.ok !== true) throw new Error(res?.error || 'Не удалось добавить трек в плейлист')
}

export async function removeCatalogFromPlaylist(playlistId: string, trackId: string) {
  await hubCall('/catalog-playlists/track-delete', JSON.stringify({ playlistId, trackId }))
}

/** Порядок треков в плейлисте. Subsonic переставлять не умеет — оверлей на хабе. */
export async function setPlaylistOrder(playlistId: string, order: string[], name = '') {
  await hubCall('/catalog-playlists/order', JSON.stringify({ playlistId, order, name }))
}

export async function registerCatalogPlaylist(playlistId: string, name: string) {
  try { await hubCall('/catalog-playlists/register', JSON.stringify({ id: playlistId, name })) } catch { /* не критично */ }
}

export async function deleteCatalogPlaylist(playlistId: string) {
  try { await hubCall('/catalog-playlists/delete', JSON.stringify({ id: playlistId })) } catch { /* не критично */ }
}

export async function createPlaylist(name: string, songIds: string[] = []) {
  return nd('createPlaylist', { name, songId: songIds.length ? songIds : undefined })
}
export async function allSongs(size = 200): Promise<Song[]> {
  const r = await nd('getRandomSongs', { size })
  return r?.randomSongs?.song ?? []
}

/**
 * Ответ Navidrome или заглушка «сбой». `nd()` отдаёт `{}`, когда пришёл не JSON
 * (500 от прокси, HTML-страница ошибки), и `{ status: 'failed' }` при ошибке
 * Subsonic. Настоящий ответ всегда несёт `status`, даже у пустой библиотеки.
 * Без этой проверки сбой превращался в пустой список и стирал библиотеку молча.
 */
function assertNd(r: any, what: string) {
  if (!r || typeof r !== 'object' || typeof r.status !== 'string') {
    throw new Error('Navidrome не ответил: ' + what)
  }
  if (r.status === 'failed') {
    throw new Error('Navidrome: ' + ((r.error && r.error.message) || what))
  }
  return r
}

/** Вся библиотека по альбомам: search3 в Navidrome бывает пуст, а getAlbumList2 работает всегда. */
export async function getAllSongs(): Promise<Song[]> {
  const albums: Album[] = []
  for (let offset = 0; offset < 4000; offset += 500) {
    const r = assertNd(await nd('getAlbumList2', { type: 'alphabeticalByName', size: 500, offset }), 'список альбомов')
    const part: Album[] = r?.albumList2?.album ?? []
    albums.push(...part)
    if (part.length < 500) break
  }
  const songs: Song[] = []
  for (let i = 0; i < albums.length; i += 8) {
    const batch = albums.slice(i, i + 8)
    const res = await Promise.all(batch.map((a) => albumTracks(a.id).catch(() => [] as Song[])))
    for (const part of res) songs.push(...part)
  }
  return songs
}
const plAddQueues = new Map<string, Promise<unknown>>()

export async function addToPlaylist(playlistId: string, songId: string): Promise<any> {
  // Очередь на плейлист: параллельные клики не проходят проверку getPlaylist одновременно.
  const prev = plAddQueues.get(playlistId) ?? Promise.resolve()
  const run = prev.catch(() => {}).then(async () => {
    // Navidrome разрешает повторы одного songId — перед updatePlaylist проверяем свежий список.
    const g: any = await nd('getPlaylist', { id: playlistId }).catch(() => null)
    if (Array.isArray(g?.playlist?.entry) && (g.playlist.entry as { id?: string | number }[]).some((e) => String(e?.id) === String(songId))) {
      return { status: 'ok', duplicate: true }
    }
    const r: any = await nd('updatePlaylist', { playlistId, songIdToAdd: songId })
    if (r?.status === 'failed') throw new Error(r?.error?.message || 'Navidrome не добавил трек в плейлист')
    return r
  })
  plAddQueues.set(playlistId, run.catch(() => {}))
  return run
}

export type HubMedia = {
  lyricMatch?: boolean
  popularity?: number
  artistPhoto?: string
  source?: string
  reason?: string
  preview?: string
  url?: string
  match?: number
  id: string
  title: string
  artist: string
  album?: string
  cover?: string
  duration?: number
  songId?: string
  explicit?: number
  /** Год выпуска трека: есть только у каталога, у локальной библиотеки его нет. */
  year?: number
  /** Место в живом чарте: >0 — трек сейчас в топе. Фронт рисует пометку «в топе». */
  trend?: number
  /** «Почему этот трек»: хаб собирает из косинуса, тренда, языка и графа. */
  why?: {
    kind: string
    similarity: number
    plays: number | null
    lastPlayedDays: number | null
    artistLastDays: number | null
    artistDislikes: number
    trend?: number
    lang?: string
    affinity?: number
    text: string
  }
}

export async function hubCall(path: string, body?: string, method?: string, attempts = 3): Promise<string> {
  const tauri = (window as any).__TAURI__
  let lastErr = 'hub недоступен'
  for (let i = 0; i < Math.max(1, attempts); i++) {
    try {
      if (tauri?.core?.invoke) {
        return body
          ? await tauri.core.invoke('hub_post', { url: 'http://127.0.0.1:4540' + path, body })
          : await tauri.core.invoke('hub_get', { url: 'http://127.0.0.1:4540' + path })
      }
      const r = await fetch('http://127.0.0.1:4540' + path, body || method ? { method: method || 'POST', body } : undefined)
      // HTTP-статус — тоже ответ, и очень разный: 500 «источник упал» и 200 «нет
      // результатов» раньше выглядели одинаково, и фронт показывал «ты ничего
      // не ввёл» вместо «хаб сломался». Пустое тело успехом не считается.
      if (!r.ok) {
        let detail = ''
        try { detail = (await r.text()).slice(0, 300) } catch { /* тело не прочитать — не важно */ }
        const err: any = new Error(r.status >= 500
          ? 'Хаб отвечает ошибкой (' + r.status + ')' + (detail ? ': ' + detail : '')
          : 'Запрос отклонён (' + r.status + ')' + (detail ? ': ' + detail : ''))
        err.status = r.status
        err.hub = true
        // 4xx — наша ошибка в запросе, повтор её не исправит.
        if (r.status < 500) throw err
        lastErr = err.message
        await new Promise((res) => setTimeout(res, 600))
        continue
      }
      const text = await r.text()
      if (!text.trim()) throw new Error('Хаб ответил пустотой')
      return text
    } catch (e: any) {
      if (e && e.status && e.status < 500) throw e
      // Браузерное «Failed to fetch» человеку не говорит ничего — говорим, что не так.
      lastErr = e && e.name === 'TypeError' ? 'Хаб не отвечает' : String(e && e.message ? e.message : e)
      await new Promise((res) => setTimeout(res, 600))
    }
  }
  throw new Error(lastErr)
}

/** Убрать трек из плейлиста по индексу. */
export async function removeFromPlaylist(playlistId: string, index: number) {
  const r: any = await nd('updatePlaylist', { playlistId, songIndexToRemove: index })
  if (r?.status === 'failed') throw new Error(r?.error?.message || 'Navidrome не удалил трек из плейлиста')
  return r
}

/** Удалить именно songId: индекс ищется в свежем Navidrome-плейлисте, а не в склеенном списке. */
export async function removeSongFromPlaylist(playlistId: string, songId: string) {
  const r: any = await nd('getPlaylist', { id: playlistId })
  const entry: { id?: string | number }[] = r?.playlist?.entry ?? []
  const idx = entry.findIndex((e) => String(e?.id) === String(songId))
  if (idx < 0) throw new Error('Трек не найден в плейлисте')
  return removeFromPlaylist(playlistId, idx)
}

/** Удалить файл трека с диска и пересканировать библиотеку. */
export async function deleteLocalFile(songId: string): Promise<boolean> {
  try {
    const r: any = await nd('getSong', { id: songId })
    const p = (r && r.song && r.song.path) || ''
    if (!p) return false
    const j = JSON.parse(await hubCall('/delete-file?path=' + encodeURIComponent(p), '{}'))
    if (!j.ok) return false
    try { await nd('startScan') } catch { /* ignore */ }
    return true
  } catch { return false }
}

export type HistoryItem = { artist: string; title: string; cover?: string; songId?: string; ymId?: string; source?: string; scUrl?: string; at?: number; ytId?: string; duration?: number; preview?: string }

/**
 * Ручные пометки «этот трек сгенерирован ИИ».
 *
 * Почему ручные: в библиотеке все файлы перекодированы ffmpeg (TSSE=Lavf), поэтому
 * ни тегов генератора, ни C2PA-подписи не осталось — читать нечего. Аудио-детекторы
 * на lossy-перекодировке врут, так что автоматику не обещаем: помечает пользователь.
 * Ключ — artist|title в нижнем регистре (см. tools/ai-marks.mjs).
 */
/**
 * Тумблер «скрывать ИИ-треки»: хаб фильтрует выдачу, когда клиент попросит.
 * Флаг живёт в модуле, чтобы не тащить его через каждый вызов.
 */
let NO_AI = false
export function setNoAi(v: boolean): void { NO_AI = v }

/** Добавить noAi=1 к уже собранному query-строке. */
function withNoAi(q: string): string {
  return NO_AI ? q + (q.includes('?') ? '&' : '?') + 'noAi=1' : q
}

export function aiKeyOf(artist?: string, title?: string): string {
  const norm = (s?: string) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim()
  return norm(artist) + '|' + norm(title)
}

/** Ключ неиграбельного трека — как trackKey на хабе: разделители исполнителя (&, ,) не влияют. */
export function unplayableKeyOf(artist?: string, title?: string): string {
  const norm = (s?: string) => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/g, ' ').trim()
  return norm(artist) + '|' + norm(title)
}

/** Название без суффиксов slowed/sped up/reverb — тот же алгоритм, что в tools/ai-marks.mjs. */
export function cleanAiTitle(title?: string): string {
  return String(title || '').toLowerCase()
    .replace(/\s*[\(\[]([^\)\]]*slowed[^\)\]]*|[^\)\]]*sped\s*up[^\)\]]*|[^\)\]]*reverb[^\)\]]*|[^\)\]]*nightcore[^\)\]]*|[^\)\]]*daycore[^\)\]]*)[\)\]]/g, ' ')
    .replace(/\s+-\s+(?:slowed|slowed down|sped up|reverb|nightcore).*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Базовый ключ из ключа aiKeyOf (`artist|title`) — скрывает версию помеченного ИИ-трека того же артиста. */
export function aiBaseKeyFromKey(key: string): string {
  const k = String(key || '')
  const bar = k.indexOf('|')
  if (bar < 1) return ''
  const t = cleanAiTitle(k.slice(bar + 1))
  // Основной артист (первый до запятой, &, feat.) — тот же алгоритм, что в tools/ai-marks.mjs.
  const lead = k.slice(0, bar).split(/\s*(?:,|&|\bfeat\.?|\bft\.?)\s*/i)[0].trim()
  return t.length >= 2 && lead ? lead + '|' + t : ''
}

export async function hubAiMarks(): Promise<string[]> {
  try { return JSON.parse(await hubCall('/ai-marks')).keys ?? [] } catch { return [] }
}

export async function hubAiMarkAdd(item: { artist?: string; title?: string }): Promise<string[]> {
  const raw = JSON.parse(await hubCall('/ai-marks', JSON.stringify(item)))
  return hubAiMarks().catch(() => raw?.keys ?? [])
}

export async function hubAiMarkRemove(item: { artist?: string; title?: string }): Promise<string[]> {
  await hubCall('/ai-marks', JSON.stringify(item), 'DELETE')
  return hubAiMarks()
}

/** История прослушиваний из хаба (последние N). */
export async function hubHistory(limit = 12): Promise<HistoryItem[]> {
  try { return (JSON.parse(await hubCall('/history?limit=' + limit)).results ?? []) } catch { return [] }
}

/** Записать трек в историю. */
export function hubHistoryAdd(item: HistoryItem): Promise<string> {
  return hubCall('/history', JSON.stringify(item)).catch(() => '')
}

/** Последние поисковые запросы. */
export async function hubSearches(): Promise<string[]> {
  try { return (JSON.parse(await hubCall('/searches')).results ?? []).map(String) } catch { return [] }
}

/** Запомнить поисковый запрос. */
export function hubSearchAdd(q: string): Promise<string> {
  return hubCall('/searches', JSON.stringify({ q })).catch(() => '')
}

/**
 * Дизлайк на трёх уровнях.
 *
 * Без scope — трек (как было). scope: 'artist' — весь артист, чтобы не
 * выщёлкивать его по одному треку. scope: 'lang' — язык: он не пропадает
 * совсем, а опускается в выдаче, потому что язык — не жанр и не трек.
 */
export type DislikeItem = { artist?: string; title?: string; scope?: 'artist' | 'lang'; lang?: string }

/** Дизлайк: трек, артист или язык больше не лезут в волну и станции. */
export async function hubDislike(item: DislikeItem): Promise<void> {
  try { await hubCall('/dislikes', JSON.stringify(item)) } catch { /* ignore */ }
}

/** Снять дизлайк: снова может попасть в волну и станции. */
export async function hubUndislike(item: DislikeItem): Promise<void> {
  try { await fetch(HUB_BASE + '/dislikes', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(item) }) } catch { /* ignore */ }
}


/** Список дизлайкнутых (все три уровня в одном списке). */
export async function hubDislikes(): Promise<DislikeItem[]> {
  try { return (JSON.parse(await hubCall('/dislikes')).results ?? []) } catch { return [] }
}

export type WeeklyItem = { artist: string; title: string; score: number }
export type TasteInfo = {
  plays: number; artists: { name: string; count: number }[]; tracks: { artist: string; title: string }[]
  playlist?: { lists: number; total: number; matched: number; artists: number } | null
  wave?: { starts: number; finishes: number; skips: number; saves: number }
}

/** Микс недели: локальные треки по вкусовому профилю. */
export async function hubWeekly(limit = 18): Promise<WeeklyItem[]> {
  try { return (JSON.parse(await hubCall(withNoAi('/weekly?limit=' + limit))).results ?? []) } catch { return [] }
}

/** Статистика вкуса по истории прослушиваний. */
export async function hubTaste(): Promise<TasteInfo | null> {
  try { return JSON.parse(await hubCall('/taste')) } catch { return null }
}

/** Событие прослушивания для вкусового профиля хаба. */
export type ListenType = 'start' | 'finish' | 'skip' | 'like' | 'dislike'
export type ListenEvent = {
  type: ListenType
  key?: string
  songId?: string
  ymId?: string
  artist?: string
  title?: string
  pos?: number
  dur?: number
  src?: string
  /**
   * id станции, если трек играл из неё. По нему станция запоминает свой вкус:
   * без этого «Для тренировки» звучит одинаково всегда, сколько бы на ней ни
   * слушали. Обычная волна и библиотека это поле не заполняют.
   */
  station?: string
  /**
   * Играло 30-секундное превью, а не полный трек.
   *
   * Зачем флаг: превью длится 30 с, поэтому ratio = pos/dur = 1.0, и событие
   * finish получало полный вес 1.0 — как за дослушанный четырёхминутный трек.
   * Модель училась «обожаю» на обрывках, и вкус уезжал молча. Такие события
   * остаются в журнале (видно, чего не нашлось), но вес у них 0.
   */
  preview?: boolean
  /** Технический сбой потока, а не отказ от музыки: в вес вкуса не входит. */
  technical?: boolean
  selected?: boolean
  /** Старт личной волны: нужен для статистики доставки, а не для ручного выбора. */
  personalWave?: boolean
}

/**
 * POST /listen — одно событие, одна попытка сети, ошибки глотаем.
 * Старый хаб без /listen не должен ни падать, ни спамить.
 */
export function hubListen(e: ListenEvent): Promise<boolean> {
  const body = JSON.stringify({
    type: e.type,
    key: e.key || undefined,
    songId: e.songId || undefined,
    ymId: e.ymId || undefined,
    artist: e.artist || undefined,
    title: e.title || undefined,
    pos: e.pos === undefined ? undefined : Math.max(0, Math.round(e.pos)),
    dur: e.dur === undefined ? undefined : Math.max(0, Math.round(e.dur)),
    src: e.src || 'web',
    station: e.station || undefined,
    technical: e.technical || undefined,
    selected: e.type === 'start' && e.selected === true || undefined,
    personalWave: e.personalWave || undefined,
    // Превью — не прослушивание: 30 с против 4 минут. Хаб сохранит событие,
    // но вкус по нему не считается (см. eventWeight в tools/rank.mjs).
    preview: e.preview || undefined,
  })
  try {
    const t = (window as any).__TAURI__
    const p = t?.core?.invoke
      ? t.core.invoke('hub_post', { url: HUB_BASE + '/listen', body })
      : fetch(HUB_BASE + '/listen', { method: 'POST', body }).then((r) => {
        // 200 — записали. 500 — хаб не смог записать историю: событие потеряно,
        // и профиль о нём не узнает. Раньше это выглядело как успешный лайк.
        if (!r.ok) throw new Error('хаб не записал событие (' + r.status + ')')
        return r.text()
      })
    return Promise.resolve(p).then(() => true, e => { console.warn('listen:', String(e?.message || e)); return false })
  } catch {
    return Promise.resolve(false)
  }
}

/** Отмечает трек на хабе неиграбельным в волне на сутки (не дизлайк вкуса). */
export function hubMarkWaveUnplayable(artist: string, title: string): Promise<boolean> {
  const body = JSON.stringify({ artist, title })
  try {
    const t = (window as any).__TAURI__
    const p = t?.core?.invoke
      ? t.core.invoke('hub_post', { url: HUB_BASE + '/api/wave/unplayable', body })
      : fetch(HUB_BASE + '/api/wave/unplayable', { method: 'POST', body }).then((r) => {
        if (!r.ok) throw new Error('unplayable ' + r.status)
        return r.text()
      })
    return Promise.resolve(p).then(() => true, () => false)
  } catch {
    return Promise.resolve(false)
  }
}

export type MixItem = { artist: string; title: string; songId?: string; file?: string; cover?: string; id?: string; score: number; reason: string }
export type MixResult = { ready: boolean; evidence: number; results: MixItem[] }

/** GET /mix — микс дня по вкусовому профилю. Пусто/404 — тихая деградация. */
export async function hubMix(limit = 20): Promise<MixResult> {
  try {
    const j = JSON.parse(await hubCall(withNoAi('/mix?limit=' + limit)))
    return {
      ready: !!j?.ready,
      evidence: Number(j?.evidence || 0),
      results: Array.isArray(j?.results) ? j.results.filter((x: any) => x && x.title) : [],
    }
  } catch {
    return { ready: false, evidence: 0, results: [] }
  }
}

/** Проба источников: кто отвечает прямо сейчас и за сколько. */
export type SourceProbe = {
  id: string; name: string; ok: boolean; status: number | null; ms: number | null
  slow: boolean; error: string | null; format?: string; needsToken?: boolean; note?: string
}
export async function hubSources(): Promise<{ at: number; order: string[]; probes: SourceProbe[] }> {
  return JSON.parse(await hubCall('/sources'))
}

// Три функции ниже раньше делали три последовательных запроса /health каждые
// 12 секунд. Один снимок на секунду склеивает их в один запрос, не ломая API.
let healthCache: { at: number; value: any } | null = null
let healthFlight: Promise<any> | null = null

async function healthSnapshot(): Promise<any | null> {
  if (healthCache && Date.now() - healthCache.at < 1000) return healthCache.value
  if (healthFlight) return healthFlight
  healthFlight = (async () => {
    try {
      const t = await hubCall('/health', undefined, undefined, 2)
      const value = JSON.parse(t)
      healthCache = { at: Date.now(), value }
      return value
    } catch {
      // Недоступный хаб кэшируем на ту же секунду: иначе hubHealth/hubSchema/
      // hubServices делают по 2 попытки каждый на один тик (до 6 запросов).
      healthCache = { at: Date.now(), value: null }
      return null
    } finally {
      healthFlight = null
    }
  })()
  return healthFlight
}

export async function hubHealth(): Promise<boolean> {
  const j = await healthSnapshot()
  // Разбираем ответ, а не ищем подстроку: "ok":false тоже содержит "ok",
  // и заблокированный профиль выглядел бы здоровым.
  return j?.ok === true
}

/**
 * Состояние трёх сервисов, как его записало приложение (lib.rs, service_state).
 *
 * Пустой объект — не «всё хорошо», а «приложение ещё не писало». Поэтому
 * вызывающий код обязан отличать эти случаи сам.
 */
export type ServiceState = { state: string; detail?: string }

export async function hubServices(): Promise<Record<string, ServiceState>> {
  const j = await healthSnapshot()
  return (j && j.services) || {}
}

/** Версия формата данных и причина отказа (пустая строка — всё в порядке). */
export async function hubSchema(): Promise<{ version: number; supported: number; error: string }> {
  const j = await healthSnapshot()
  return {
    version: Number(j?.schemaVersion) || 0,
    supported: Number(j?.schemaSupported) || 0,
    error: String(j?.error || ''),
  }
}

/**
 * Поиск в каталоге и внешних источниках. Ошибка больше не схлопывается в пустой
 * массив: «хаб лёг» и «ничего не нашлось» — разные состояния, и человек должен
 * видеть разницу, а не «Введи название и нажми Enter» на сломанном хабе.
 */
export async function hubSearch(q: string, onPartial?: (rows: HubMedia[]) => void): Promise<HubMedia[]> {
  const raw = await hubCall(withNoAi('/search?q=' + encodeURIComponent(q)))
  const parsed = JSON.parse(raw)
  if (!parsed.partial) return parsed.results ?? []
  // Сервер отдал свежий результат более короткого префикса, пока идёт
  // полный поиск по дописанному запросу. Показываем его сразу, затем ждём
  // точный ответ; если сеть упала — остаёмся с префиксом, а не с пустым экраном.
  const partial: HubMedia[] = parsed.results ?? []
  if (partial.length) onPartial?.(partial)
  try {
    const full = await hubCall(withNoAi('/search?q=' + encodeURIComponent(q) + '&refresh=1'))
    return JSON.parse(full).results ?? partial
  } catch {
    return partial
  }
}

/** Быстрые подсказки для выпадашки: один вариант запроса, мало источников. */
export async function hubSuggest(q: string): Promise<HubMedia[]> {
  let partial: HubMedia[] = []
  try {
    const raw = await hubCall('/suggest?q=' + encodeURIComponent(q))
    const parsed = JSON.parse(raw)
    if (!parsed.partial) return parsed.results ?? []
    partial = parsed.results ?? []
    try {
      const full = await hubCall('/suggest?q=' + encodeURIComponent(q) + '&refresh=1')
      return JSON.parse(full).results ?? partial
    } catch {
      return partial
    }
  } catch {
    return []
  }
}

export async function hubSearchSC(q: string): Promise<HubMedia[]> {
  const raw = await hubCall(withNoAi('/search-sc?q=' + encodeURIComponent(q)))
  const reply = JSON.parse(raw)
  if (reply.unavailable || reply.error) throw new Error('SoundCloud недоступен')
  return reply.results ?? []
}

export async function hubSearchYT(q: string, youtubeOnly = false): Promise<HubMedia[]> {
  const raw = await hubCall(withNoAi('/search-yt?q=' + encodeURIComponent(q) + (youtubeOnly ? '&youtubeOnly=1' : '')))
  return JSON.parse(raw).results ?? []
}

export async function hubDownload(meta: HubMedia | string): Promise<string> {
  const payload = typeof meta === 'string' ? { id: meta } : { id: meta.id, url: (meta as any).url, title: meta.title, artist: meta.artist, album: meta.album, cover: meta.cover, duration: meta.duration }
  const raw = await hubCall('/download', JSON.stringify(payload))
  const j = JSON.parse(raw)
  if (!j.jobId) throw new Error(j.error || 'не удалось запустить загрузку')
  return j.jobId
}

export async function hubJobs(): Promise<{ id: string; status: string; log: string; title: string; progress?: number }[]> {
  try {
    const raw = await hubCall('/jobs')
    return JSON.parse(raw).jobs ?? []
  } catch {
    return []
  }
}






export type Artist = { id: string; name: string; albumCount?: number }

export async function searchArtists(q: string): Promise<Artist[]> {
  const r = await nd('search3', { query: q, artistCount: 12, songCount: 0, albumCount: 0 })
  return r?.searchResult3?.artist ?? []
}

export async function artistSongs(name: string): Promise<Song[]> {
  const r = await nd('search3', { query: name, songCount: 60 })
  const songs = r?.searchResult3?.song ?? []
  return songs.filter((s: Song) => (s.artist || '').toLowerCase().includes(name.toLowerCase()))
}

export type Lyrics = { plain?: string; synced?: string }

export async function getLyrics(artist: string, title: string, duration?: number): Promise<Lyrics | null> {
  const params = new URLSearchParams({ artist_name: artist, track_name: title })
  if (duration) params.set('duration', String(Math.round(duration)))
  const url = 'https://lrclib.net/api/get?' + params.toString()
  try {
    const tauri = (window as any).__TAURI__
    const raw = tauri?.core?.invoke
      ? await tauri.core.invoke('nd_get', { url })
      : await (await fetch(url)).text()
    const j = JSON.parse(raw)
    if (!j || j.error) return null
    return { plain: j.plainLyrics || '', synced: j.syncedLyrics || '' }
  } catch {
    return null
  }
}

/** Дополнительный источник текста через наш хаб (audset.net): plain + синхронный LRC, если есть. */
export async function getAudsetLyrics(artist: string, title: string, base?: string, duration?: number, strictTitle?: boolean): Promise<Lyrics | null> {
  const params = new URLSearchParams({ artist, title })
  if (base) params.set('base', base)
  if (duration) params.set('duration', String(Math.round(duration)))
  if (strictTitle) params.set('strict', '1')
  const url = HUB_BASE + '/lyrics-audset?' + params.toString()
  try {
    const tauri = (window as any).__TAURI__
    const raw = tauri?.core?.invoke
      ? await tauri.core.invoke('hub_get', { url })
      : await (async () => {
          const r = await fetch(url, { signal: AbortSignal.timeout(9000) })
          if (!r.ok) throw new Error('http ' + r.status)
          return await r.text()
        })()
    const j = JSON.parse(raw)
    const plain = typeof j?.plain === 'string' ? j.plain.trim() : ''
    const synced = typeof j?.synced === 'string' ? j.synced : ''
    return plain || synced ? { plain, synced } : null
  } catch {
    return null
  }
}

export type FeatureMap = Record<string, { v: number[]; artist: string; title: string }>

export async function getFeatures(): Promise<FeatureMap> {
  const tauri = (window as any).__TAURI__
  try {
    const raw = tauri?.core?.invoke
      ? await tauri.core.invoke('hub_get', { url: 'http://127.0.0.1:4540/features' })
      : await (await fetch('http://127.0.0.1:4540/features')).text()
    return JSON.parse(raw) ?? {}
  } catch {
    return {}
  }
}

export async function reindex(): Promise<void> {
  const tauri = (window as any).__TAURI__
  try {
    if (tauri?.core?.invoke) {
      await tauri.core.invoke('hub_post', { url: 'http://127.0.0.1:4540/index', body: '{}' })
    } else {
      await fetch('http://127.0.0.1:4540/index', { method: 'POST' })
    }
  } catch {
    /* индексация не критична */
  }
}

export function featureKey(artist?: string, title?: string): string {
  return ((artist || 'Unknown') + '|' + (title || '')).toLowerCase()
}

export async function getStarred(): Promise<Song[]> {
  const r = assertNd(await nd('getStarred2'), 'избранное')
  return r?.starred2?.song ?? []
}

export async function setStar(id: string, star: boolean) {
  return nd(star ? 'star' : 'unstar', { id })
}

// Record the returned ID before readback: a failed read does not mean creation failed.
export async function createProfilePlaylist(name: string, localIds: string[],
  existing: ReadonlySet<string>, recordCreated: (id: string) => void, request = nd): Promise<string> {
  if (!name.trim() || localIds.some(id => typeof id !== 'string' || !id.trim())) {
    throw Error('Некорректные данные локального плейлиста')
  }
  const created = assertNd(await request('createPlaylist', { name, songId: localIds }), 'создание плейлиста')
  const id = created.playlist?.id
  if (created.status !== 'ok' || typeof id !== 'string' || !id.trim() || existing.has(id)) {
    throw Error('Navidrome не подтвердил создание нового плейлиста')
  }
  recordCreated(id)
  const result = assertNd(await request('getPlaylist', { id }), 'проверка плейлиста')
  const playlist = result.playlist
  if (result.status !== 'ok' || playlist?.id !== id || playlist.name !== name) {
    throw Error('Не удалось подтвердить созданный плейлист')
  }
  const entries = playlist.entry === undefined ? [] : playlist.entry
  if (!Array.isArray(entries) || entries.length !== localIds.length ||
      (playlist.songCount !== undefined && playlist.songCount !== localIds.length) ||
      !entries.every((track, index) => track?.id === localIds[index])) {
    throw Error('Состав или порядок песен в созданном плейлисте отличается от архива')
  }
  return id
}

export const profileLikes = {
  async read(): Promise<string[]> {
    const result = assertNd(await nd('getStarred2'), 'избранное')
    const starred = result.starred2
    if (result.status !== 'ok' || !starred || typeof starred !== 'object' || Array.isArray(starred)
      || (starred.song !== undefined && !Array.isArray(starred.song))) {
      throw Error('Не удалось проверить избранное Navidrome')
    }
    return (starred.song ?? []).map((song: Song) => song.id)
  },
  async set(id: string, liked: boolean): Promise<void> {
    const result = assertNd(await setStar(id, liked), 'изменение избранного')
    if (result.status !== 'ok') throw Error('Navidrome не подтвердил изменение избранного')
  },
}

export type Station = { id: string; name: string; kind: string; image: string; color?: string }

export async function hubOnbStatus(): Promise<{ done: boolean; evidence?: number; ts?: number } | null> {
  try { return JSON.parse(await hubCall('/onboarding/status')) } catch { return null }
}

/** Ползунок новизны: 0 — строго по вкусу, 1 — исследовать. */
export function waveNovelty(): number {
  try {
    const raw = localStorage.getItem('mango.novelty')
    if (raw == null || raw === '') return 0.3
    const v = Number(raw)
    return Number.isFinite(v) && v >= 0 ? Math.min(1, v) : 0.3
  } catch { return 0.3 }
}

export function setWaveNovelty(v: number) {
  try { localStorage.setItem('mango.novelty', String(Math.min(1, Math.max(0, v)))) } catch { /* нет хранилища — не беда */ }
}
/**
 * Догрузка волны: хаб отдаёт детерминированную порцию, поэтому без списка
 * уже сыгранного повторный запрос вернул бы те же треки. Шлём повторами
 * `exclude=artist|title` — хаб вычитает их и добирает порцию с запасом.
 */
function waveExcludeQs(exclude?: string[]): string {
  if (!exclude || !exclude.length) return ''
  let out = ''
  for (const k of exclude.slice(-200)) out += '&exclude=' + encodeURIComponent(k)
  return out
}
/**
 * Ответ волны целиком. Хаб больше не отдаёт пустоту молча: если пришлось
 * расширить выдачу (ослабить фильтр услышанного, взять фонд, отбросить профиль),
 * он присылает degraded — и об этом надо сказать человеку, а не подменять тихо.
 */
export type WaveReply = {
  results: HubMedia[]
  /** null — обычная волна; иначе какой ступенью пришлось расширить выдачу. */
  degraded: { step: number; label: string } | null
  /** Заполнено только когда пусто по-настоящему — с советом, что делать. */
  error?: string
  ready?: boolean
  catalogProgress?: { done: number; total: number }
}

export async function hubWaveDetail(limit = 20, seed?: string | number, scope: 'all' | 'own' | 'new' = 'all', novelty?: number, exclude?: string[], salt?: number, previous?: string, onboarding = false, quality?: 'high' | 'eco'): Promise<WaveReply> {
  const nov = novelty == null ? waveNovelty() : novelty
  const q = '/wave?limit=' + limit + (seed ? '&seed=' + encodeURIComponent(String(seed)) : '') + (scope && scope !== 'all' ? '&scope=' + scope : '') + '&novelty=' + Math.min(1, Math.max(0, nov)) + waveExcludeQs(exclude) + (salt ? '&salt=' + Math.abs(Math.floor(salt)) : '')
  try {
    const j = JSON.parse(await hubCall(withNoAi(q + (previous ? '&previous=' + encodeURIComponent(previous) : '') + (onboarding ? '&onboarding=1' : '') + (quality === 'eco' ? '&quality=eco' : ''))))
    const d = j && j.degraded
    return {
      results: (j && j.results) ?? [],
      degraded: d && d.label ? { step: Number(d.step) || 0, label: String(d.label) } : null,
      error: j && typeof j.error === 'string' && j.error ? j.error : undefined,
      ready: Boolean(j && j.ready),
      catalogProgress: j?.catalogPreparing === true && Number.isFinite(j.catalogReadyTracks) && j.catalogMinTracks > 0
        ? { done: j.catalogReadyTracks, total: j.catalogMinTracks } : undefined,
    }
  } catch (e: any) {
    // Не пустой ответ, а сбой: пустой список значит «треков больше нет», и
    // вызывающий имеет право не считать его концом волны.
    return { results: [], degraded: null, error: String((e && e.message) || 'хаб не отвечает') }
  }
}

export async function hubWave(limit = 20, seed?: string | number, scope: 'all' | 'own' | 'new' = 'all', novelty?: number, exclude?: string[], salt?: number): Promise<HubMedia[]> {
  return (await hubWaveDetail(limit, seed, scope, novelty, exclude, salt)).results
}

/**
 * Волна от произвольного трека: artist+title -> /wave?seedArtist&seedTitle.
 * Холодный старт ~2 с, потом кэш.
 *
 * scUrl нужен для треков SoundCloud: их звука нет ни в каталоге, ни в превью,
 * поэтому хаб эмбеддит сам файл по ссылке. Вектор вкуса при этом остаётся один —
 * здесь считается вектор ОДНОГО трека, чтобы было с чем сравнивать.
 */
export async function hubWaveSeed(artist: string, title: string, limit = 20, scope: 'all' | 'own' | 'new' = 'all', novelty?: number, scUrl?: string, exclude?: string[], salt?: number): Promise<HubMedia[]> {
  const nov = novelty == null ? waveNovelty() : novelty
  const q = '/wave?limit=' + limit + '&seedArtist=' + encodeURIComponent(artist || '') + '&seedTitle=' + encodeURIComponent(title || '') + (scUrl ? '&scUrl=' + encodeURIComponent(scUrl) : '') + (scope && scope !== 'all' ? '&scope=' + scope : '') + '&novelty=' + Math.min(1, Math.max(0, nov)) + waveExcludeQs(exclude) + (salt ? '&salt=' + Math.abs(Math.floor(salt)) : '')
  try { return (JSON.parse(await hubCall(withNoAi(q))).results ?? []) } catch { return [] }
}

export type LocalSimilar = { artist: string; title: string; file: string; score: number }

/**
 * «Моя волна по плейлисту»: хаб усредняет векторы нескольких треков, поэтому
 * выдача похожа на весь плейлист, а не на один случайный трек.
 */
export async function hubWavePlaylist(playlistId: string, limit = 24, exclude?: string[]): Promise<HubMedia[]> {
  try {
    const q = '/wave-playlist?playlistId=' + encodeURIComponent(playlistId) + '&limit=' + limit + waveExcludeQs(exclude)
    return (JSON.parse(await hubCall(withNoAi(q))).results ?? []) as HubMedia[]
  } catch { return [] }
}

/** Похожие по звуку треки из локальной библиотеки (вектор из tools/embed.mjs). */
export async function hubLocalSimilar(artist: string, title: string, limit = 12): Promise<LocalSimilar[]> {
  try {
    const q = '/local/similar?artist=' + encodeURIComponent(artist) + '&title=' + encodeURIComponent(title) + '&limit=' + limit
    return (JSON.parse(await hubCall(q)).results ?? []) as LocalSimilar[]
  } catch { return [] }
}

/** Поток трека с YouTube через хаб (кэш на диске, Range) — не зависит от подписки Яндекса. */
export function hubAudioUrl(artist: string, title: string, quality: 'high' | 'eco' = 'high', ytId?: string): string {
  return HUB_BASE + '/yt-audio?artist=' + encodeURIComponent(artist) + '&title=' + encodeURIComponent(title) + '&q=' + quality + videoParam(ytId)
}

export async function hubPlaybackTrace(trace: string, stage: 'playing' | 'progress' | 'error' | 'slow-skip') {
  try {
    await fetch(HUB_BASE + '/api/playback-trace', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trace, stage }),
    })
  } catch { /* Диагностика не должна задерживать или прерывать воспроизведение. */ }
}

function videoParam(ytId?: string) {
  return ytId === undefined ? '' : '&ytId=' + encodeURIComponent(ytId)
}

/**
 * Поправка громкости трека.
 *
 * Замер 2026-12-06 по 236 трекам: медиана -7.7 LUFS при норме -14, разброс
 * между треками 11 дБ, у 201 из 236 пик выше 0 dBFS. Без поправки каждый
 * следующий трек играл громче предыдущего, и ручку крутили вручную.
 *
 * factor — множитель для GainNode. Если хаб ещё не мерил трек, вернётся 1:
 * ждать 0.76 с ради поправки плеер не должен.
 */
export async function hubGain(artist: string, title: string, ytId?: string): Promise<{ db: number; factor: number; lufs: number | null }> {
  try {
    const j = JSON.parse(await hubCall('/yt-gain?artist=' + encodeURIComponent(artist) + '&title=' + encodeURIComponent(title) + videoParam(ytId)))
    const factor = Number(j.factor)
    const db = Number(j.db)
    return {
      db: Number.isFinite(db) ? db : 0,
      factor: Number.isFinite(factor) && factor > 0 ? factor : 1,
      lufs: Number.isFinite(j.lufs) ? j.lufs : null,
    }
  } catch {
    return { db: 0, factor: 1, lufs: null }
  }
}

/** Готовый к проигрыванию URL: стрим через хаб с кэшем ссылок, без скачивания файла. */
export function hubPlayUrl(artist: string, title: string): string {
  return HUB_BASE + '/yt-stream?artist=' + encodeURIComponent(artist) + '&title=' + encodeURIComponent(title)
}

/** Прогрев следующего трека: URL в кэш хаба + открыть коннект к CDN. */
export async function hubPrepare(artist: string, title: string): Promise<boolean> {
  try {
    const j = JSON.parse(await hubCall('/yt-prepare?artist=' + encodeURIComponent(artist) + '&title=' + encodeURIComponent(title)))
    return !!j.ready
  } catch { return false }
}

/**
 * Прогрев ФАЙЛА следующего трека.
 *
 * Замер 2026-12-05: прогрев ссылки не помогал — /yt-audio всё равно заново
 * гонял yt-dlp (~4.6 с) и только потом качал. С готовым файлом клик по треку
 * отдаётся за 0.19 с вместо ~6 с.
 */
export async function hubWarm(artist: string, title: string, ytId?: string, quality: 'high' | 'eco' = 'high'): Promise<boolean> {
  try {
    const j = JSON.parse(await hubCall('/yt-warm?artist=' + encodeURIComponent(artist) + '&title=' + encodeURIComponent(title) + '&q=' + quality + videoParam(ytId)))
    return !!(j.ready || j.queued)
  } catch { return false }
}

/** Прямой аудио-URL с YouTube (yt-dlp на стороне хаба) — чтобы не зависеть от подписки Яндекса. */
export async function hubYtUrl(artist: string, title: string, ytId?: string): Promise<string> {
  try {
    const j = JSON.parse(await hubCall('/yt-url?artist=' + encodeURIComponent(artist) + '&title=' + encodeURIComponent(title) + videoParam(ytId)))
    return j.url || ''
  } catch { return '' }
}

export async function hubStations(): Promise<Station[] | null> {
  try {
    const { results } = JSON.parse(await hubCall('/stations'))
    return Array.isArray(results) ? results : null
  } catch { return null }
}

export async function hubStation(id: string, limit = 25, exclude?: string[]): Promise<HubMedia[]> {
  try { return (JSON.parse(await hubCall(withNoAi('/station?id=' + encodeURIComponent(id) + '&limit=' + limit + (exclude ? waveExcludeQs(exclude) : '&start=1')))).results ?? []) } catch { return [] }
}

export async function hubSimilar(id: string, limit = 20): Promise<HubMedia[]> {
  try { return (JSON.parse(await hubCall(withNoAi('/similar?id=' + encodeURIComponent(id) + '&limit=' + limit))).results ?? []) } catch { return [] }
}

/**
 * Поток SoundCloud по ссылке трека. Хаб сам достаёт прямой URL через yt-dlp
 * и редиректит на /audio-прокси (без прокси эквалайзер молчит на кросс-домене).
 * Возвращает готовый src для <audio> — браузер пройдёт 302 сам.
 */
export function hubScStreamUrl(trackUrl: string): string {
  return HUB_BASE + '/sc-audio?u=' + encodeURIComponent(trackUrl)
}

export type StreamResolveResult = { url: string; preview?: boolean; source?: string; ymId?: string; ymMiss?: string }

export async function hubStreamResolve(id: string, meta?: { artist?: string; title?: string; exactRecording?: boolean }): Promise<StreamResolveResult> {
  const q = new URLSearchParams({ id })
  if (meta?.artist) q.set('artist', meta.artist)
  if (meta?.title) q.set('title', meta.title)
  if (meta?.exactRecording) q.set('exactRecording', '1')
  const j = JSON.parse(await hubCall('/stream-url?' + q.toString()))
  if (!j.url) {
    const err: any = new Error(j.error || 'нет ссылки на поток')
    err.ymMiss = typeof j.ymMiss === 'string' ? j.ymMiss : undefined
    err.code = j.code || ''
    err.unavailable = !!j.unavailable
    throw err
  }
  return { url: String(j.url), preview: j.preview === true, source: j.source, ymId: j.ymId, ...(typeof j.ymMiss === 'string' ? { ymMiss: j.ymMiss } : {}) }
}

export async function hubStreamUrl(id: string): Promise<string> {
  return (await hubStreamResolve(id)).url
}

/** Стрим конкретного ролика YouTube через хаб (для прослушивания оригинала в импорте). */
export function hubYtStreamUrl(artist: string, title: string, ytId?: string): string {
  return HUB_BASE + '/yt-stream?artist=' + encodeURIComponent(artist) + '&title=' + encodeURIComponent(title) + videoParam(ytId)
}

export async function hubOpen(url: string) {
  try { await hubCall('/open?url=' + encodeURIComponent(url)) } catch { /* ignore */ }
}

export async function hubFeedback(trackId: string, type: 'like' | 'dislike' | 'trackFinished' | 'skip') {
  try { await hubCall('/wave/feedback', JSON.stringify({ trackId, type })) } catch { /* не критично */ }
}

export async function saveAudioFilePlaceholder() { /* reserved */ }

export async function saveAudioFile(name: string, dataUrl: string): Promise<string> {
  const tauri = (window as any).__TAURI__
  if (!tauri?.core?.invoke) throw new Error('доступно только в приложении')
  return tauri.core.invoke('save_audio', { name, data: dataUrl })
}

export async function ymLogin(): Promise<{ code?: string; url?: string; already?: boolean; error?: string }> {
  try { return JSON.parse(await hubCall('/ym-login', '{}')) } catch (e) { return { error: String(e) } }
}

/**
 * Состояние Яндекса. `state` — не то же, что `authed`: токен может лежать
 * на диске (authed=true) и при этом быть мёртвым (state='expired'), и тогда
 * поиск молча идёт без Яндекса. Интерфейс должен это показывать.
 */
export type YmState = 'none' | 'ok' | 'expired' | 'unknown'
export async function ymStatus(): Promise<{ authed: boolean; state?: YmState; reason?: string; code?: string; url?: string }> {
  try { return JSON.parse(await hubCall('/ym-status')) } catch { return { authed: false } }
}

export async function ymImport(url: string, limit = 0): Promise<{ jobId?: string; title?: string; count?: number; error?: string }> {
  try { return JSON.parse(await hubCall('/ym-import', JSON.stringify({ url, limit }))) } catch (e) { return { error: String(e) } }
}

export async function ymStop(): Promise<void> {
  try { await hubCall('/ym-stop', '{}') } catch { /* ignore */ }
}

export async function deletePlaylist(id: string) {
  return nd('deletePlaylist', { id })
}

export async function renamePlaylist(id: string, name: string) {
  const r: any = await nd('updatePlaylist', { playlistId: id, name }).catch(() => null)
  const ndOk = r?.status !== 'failed'
  try {
    const raw = await hubCall('/catalog-playlists/rename', JSON.stringify({ id, name }))
    const parsed = raw ? JSON.parse(raw) : { ok: true }
    if (parsed?.error || parsed?.ok === false) throw new Error(parsed.error)
    return parsed
  } catch (e: any) {
    if (ndOk) return r
    throw e
  }
}

// --- мастер первого запуска ---
export type SetupConfig = {
  navidrome: { base: string; user: string; password: string; client: string; version: string }
  paths: { library: string; ffmpeg: string; ffprobe: string; python: string }
  missing: string[]
  /** Не блокеры, а уточнения: мастер показываем, закрыть даём. */
  suggest?: string[]
  library: string
}

export type SetupSaveResult = {
  ok: boolean
  error?: string
  field?: string
  missing?: string[]
  suggest?: string[]
  navidrome?: { ok: boolean; error?: string }
}

/** GET /config — настройки и список того, чего не хватает. */
export async function hubSetupConfig(): Promise<SetupConfig | null> {
  try { return JSON.parse(await hubCall('/config')) } catch { return null }
}

/** POST /config — записать настройки. Сервер проверяет поля атомарно. */
export async function hubSetupSave(patch: unknown): Promise<SetupSaveResult> {
  try { return JSON.parse(await hubCall('/config', JSON.stringify(patch))) } catch (e) { return { ok: false, error: String(e) } }
}

/** Что за машина и что на ней разумно запускать. Считает хаб, не браузер. */
export type HardwareReport = {
  cleanup?: { gpuMb: number; weightsMb: number } | null
  hardware: {
    cpu: string
    cores: number
    ramGb: number
    gpus: { name: string; vramMb: number }[]
    torch: boolean
    /** Веса MuQ в кэше HF: без них torch-путь не стартует. */
    weights?: boolean
    onnx: boolean
    ffmpeg: boolean
    disk: { freeGb: number | null; totalGb: number | null }
  }
  recommendation: {
    backend: 'torch' | 'onnx' | 'none'
    gpu: string
    clips: number
    threads: number
    catalogPerTrackSec: number
    fullTrackSec: number
    seedTracks: number
    /** Сколько треков в первом проходе: столько нужно, чтобы волна заработала. */
    firstPassTracks?: number
    /** Сколько секунд займёт первый проход на этом железе. */
    firstPassSec?: number
    eta: string
    why: string
  }
  /** Что стоит и что можно доустановить. */
  options: HardwareOption[]
  /** Плашка «появилась видеокарта» — только когда отпечаток железа изменился. */
  banner: { gpu: string; vramGb: number; downloadMb: number; text: string; detail: string } | null
}

/** Вариант обработки звука: уже стоит или можно поставить. */
export type HardwareOption = {
  id: 'onnx' | 'torch'
  title: string
  subtitle: string
  downloadMb: number
  installedMb: number
  speed: string
  needs: string
  vpn: boolean
  installed: boolean
  /** torch уже на диске, даже если весов ещё нет. */
  torchInstalled?: boolean
  weights?: boolean
  available: boolean
  reason: string
}

/** Состояние фоновой установки. */
export type InstallState = {
  running: boolean
  backend: string
  startedAt: number
  done: boolean
  error: string
  needsRestart: boolean
  /** Импорт torch прошёл проверку: папка переключена только после неё. */
  verified?: boolean
  /** Сколько мегабайт уже лежит в папке установки — по этому считается полоса. */
  sizeMb?: number
  /** Сколько будет в готовом виде. */
  expectedMb?: number
  /** Пусто, пока идёт pip; weights — когда качаются веса MuQ. */
  phase?: string
  /** Сколько мегабайт весов уже скачано. */
  downloadedMb?: number
  tail: string[]
}

/** Состояние засева каталога на первом запуске (GET /seed). */
export type SeedState = {
  running: boolean
  phase: string
  added: number
  skipped: number
  failed: number
  embedded: number
  remaining: number
  total: number
  startedAt: number
  done: boolean
  error: string
  /** Нужен ли засев: false на полном каталоге — засев не запускаем. */
  needed?: boolean
  /** Каталог уже рабочий: волну можно строить, добивка идёт фоном. */
  usable?: boolean
  /** 1 — широкий быстрый проход, 2 — добор глубины. */
  pass?: number
  /** Сколько треков в минуту выходит на самом деле. 0, пока считать нечего. */
  ratePerMin?: number
}

/** Запустить засев: жанровый каталог + векторы. Идёт фоном на хабе. */
export async function hubSeedStart(): Promise<{ ok: boolean; started?: boolean; already?: boolean; error?: string; queries?: number }> {
  try { return JSON.parse(await hubCall('/seed', '{}')) } catch (e: any) { return { ok: false, error: String((e && e.message) || e) } }
}

export async function hubSeedState(): Promise<SeedState | null> {
  try { return JSON.parse(await hubCall('/seed')) } catch { return null }
}

/** GET /hardware — детект железа и рекомендация по нагрузке. */
export async function hubHardware(): Promise<HardwareReport | null> {
  try {
    const report = JSON.parse(await hubCall('/hardware'))
    return report?.hardware?.disk && Array.isArray(report.options) && report.options.every((o: unknown) => o && typeof o === 'object') ? report : null
  } catch { return null }
}

// Tauri routes requests with a body through hub_post, not DELETE.
export async function hubInstallRemove(weights = false): Promise<{ ok: boolean; error?: string; removedMb?: number; needsRestart?: boolean }> {
  try { return JSON.parse(await hubCall('/hardware/remove', JSON.stringify({weights}))) } catch (e: any) { return { ok: false, error: String((e && e.message) || e) } }
}

/** Комплект: что из ffmpeg/Python/yt-dlp стоит и чего не хватает. */
export type RuntimeState = {
  dir: string
  ffmpeg: { installed: boolean; version: string }
  python: { installed: boolean; version: string }
  ytdlp: { installed: boolean; version: string }
  /** Что имеет смысл докачать: пусто — брать можно из системы. */
  plan: string[]
  running: boolean
  done: boolean
  error: string
  log: string[]
}

export async function hubRuntime(): Promise<RuntimeState | null> {
  try { return JSON.parse(await hubCall('/runtime')) } catch { return null }
}

/** Начать докачку комплекта. Идёт фоном: 250 МБ не мгновенны. */
export async function hubRuntimeFetch(): Promise<{ ok: boolean; started?: boolean; nothing?: boolean; error?: string; plan?: string[] }> {
  try { return JSON.parse(await hubCall('/runtime', '{}')) } catch (e: any) { return { ok: false, error: String((e && e.message) || e) } }
}

export async function hubInstallState(): Promise<InstallState | null> {
  try { return JSON.parse(await hubCall('/hardware/install')) } catch { return null }
}

/** POST /hardware/install — начать установку. Скачивание идёт фоном. */
export async function hubInstallStart(backend: 'torch'): Promise<{ ok: boolean; error?: string; already?: boolean; downloadMb?: number }> {
  try { return JSON.parse(await hubCall('/hardware/install', JSON.stringify({ backend }))) } catch (e) { return { ok: false, error: String(e) } }
}

// --- популярное по странам ---
export type ChartCountry = { code: string; name: string; sources?: string[] }

export type ChartTrack = {
  id: string
  artist: string
  title: string
  album?: string
  genre?: string
  cover?: string
  rank: number
  source?: string
  url?: string
}

export type ChartResult = {
  sources?: string[]
  country: string
  countryName: string
  results: ChartTrack[]
  updatedAt?: number
  feedUpdated?: string
  cached?: boolean
  stale?: boolean
  error?: string
}

/** GET /charts/countries — список стран для фильтра. */
export async function hubChartCountries(): Promise<ChartCountry[]> {
  try { return JSON.parse(await hubCall('/charts/countries')).results ?? [] } catch { return [] }
}

/** GET /charts — популярное в стране. Пусто при недоступности сети. */
export async function hubCharts(country: string, limit = 50, source = 'apple'): Promise<ChartResult> {
  const empty: ChartResult = { country, countryName: '', results: [] }
  try {
    const j = JSON.parse(await hubCall(withNoAi('/charts?country=' + encodeURIComponent(country) + '&limit=' + limit + '&source=' + encodeURIComponent(source))))
    return { ...empty, ...j, results: Array.isArray(j?.results) ? j.results : [] }
  } catch {
    return { ...empty, error: 'чарт недоступен' }
  }
}

// ── Mango 2.3.0: лаборатория волны, полки, обратная связь, внешние источники ──

export type LabTrack = { artist: string; title: string }
export type ShelfReply = {
  releaseRadar: (HubMedia & { releaseDate?: string })[]
  forgotten: (HubMedia & { daysAgo?: number })[]
  updatedAt?: number
  cached?: boolean
  error?: string
}

/** «Забытое» и «Новинки твоих артистов». Пустые полки при сбое сети — не ошибка UI. */
export async function hubShelves(limit = 12): Promise<ShelfReply> {
  try {
    const j = JSON.parse(await hubCall(withNoAi('/shelves?limit=' + limit)))
    return {
      releaseRadar: Array.isArray(j?.releaseRadar) ? j.releaseRadar : [],
      forgotten: Array.isArray(j?.forgotten) ? j.forgotten : [],
      updatedAt: Number(j?.updatedAt) || undefined,
      cached: Boolean(j?.cached),
      error: j?.error,
    }
  } catch (e: any) {
    return { releaseRadar: [], forgotten: [], error: String((e && e.message) || '') }
  }
}

export type ExternalSourcesState = {
  listenbrainzUser: string
  hasListenBrainzToken: boolean
  hasLastFmKey: boolean
}

export async function hubExternalSources(): Promise<ExternalSourcesState> {
  try {
    const j = JSON.parse(await hubCall('/external-sources'))
    return {
      listenbrainzUser: String(j?.listenbrainzUser || ''),
      hasListenBrainzToken: Boolean(j?.hasListenBrainzToken),
      hasLastFmKey: Boolean(j?.hasLastFmKey),
    }
  } catch {
    return { listenbrainzUser: '', hasListenBrainzToken: false, hasLastFmKey: false }
  }
}

export async function hubSaveExternalSources(patch: { listenbrainzUser?: string; listenbrainzToken?: string; lastfmApiKey?: string }): Promise<ExternalSourcesState> {
  const j = JSON.parse(await hubCall('/external-sources', JSON.stringify(patch)))
  return {
    listenbrainzUser: String(j?.listenbrainzUser || ''),
    hasListenBrainzToken: Boolean(j?.hasListenBrainzToken),
    hasLastFmKey: Boolean(j?.hasLastFmKey),
  }
}

export async function hubSnooze(item: { artist: string; title?: string; artistScope?: boolean }): Promise<boolean> {
  try { await hubCall('/snoozes', JSON.stringify(item)); return true } catch { return false }
}

export async function hubSetArtistTuning(artist: string, action: 'less' | 'more' | 'clear'): Promise<boolean> {
  try { await hubCall('/wave/tune', JSON.stringify({ artist, action })); return true } catch { return false }
}

export type SkipReportRow = {
  key: string
  artist: string
  title: string
  starts: number
  skips: number
  earlySkips: number
  finishes: number
  likes: number
  lastTs: number
  skipRate: number
}

export async function hubSkipReport(limit = 12, minSkips = 2): Promise<SkipReportRow[]> {
  try {
    const j = JSON.parse(await hubCall('/wave/skip-report?limit=' + limit + '&minSkips=' + minSkips))
    return Array.isArray(j?.results) ? j.results : []
  } catch { return [] }
}

function labSpec(t: LabTrack): string {
  return String(t.artist || '').trim() + '|' + String(t.title || '').trim()
}

/** Алхимия волны: плюс-треки и минус-треки → вектор вкуса. */
export async function hubWaveAlchemy(plus: LabTrack[], minus: LabTrack[], limit = 24, novelty?: number): Promise<{ results: HubMedia[]; error?: string }> {
  const q = new URLSearchParams()
  q.set('limit', String(limit))
  q.set('novelty', String(novelty == null ? waveNovelty() : novelty))
  for (const t of plus) q.append('plus', labSpec(t))
  for (const t of minus) q.append('minus', labSpec(t))
  try {
    const j = JSON.parse(await hubCall(withNoAi('/wave/alchemy?' + q.toString())))
    return { results: Array.isArray(j?.results) ? j.results : [], error: j?.error }
  } catch (e: any) {
    return { results: [], error: String((e && e.message) || 'хаб не отвечает') }
  }
}

/** Путь от одного трека к другому через промежуточные точки звучания. */
export async function hubWavePath(from: LabTrack, to: LabTrack, steps = 6, limit = 12): Promise<{ results: HubMedia[]; waypoints?: number; error?: string }> {
  const q = new URLSearchParams({
    fromArtist: from.artist, fromTitle: from.title, toArtist: to.artist, toTitle: to.title,
    steps: String(steps), limit: String(limit),
  })
  try {
    const j = JSON.parse(await hubCall(withNoAi('/wave/path?' + q.toString())))
    return { results: Array.isArray(j?.results) ? j.results : [], waypoints: Number(j?.waypoints) || undefined, error: j?.error }
  } catch (e: any) {
    return { results: [], error: String((e && e.message) || 'хаб не отвечает') }
  }
}
