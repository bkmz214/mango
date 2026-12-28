import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'

export function songPath(link) {
  const url = new URL(String(link).trim().replace(/^music\./, 'https://music.'))
  const track = url.pathname.match(/^\/(?:album\/\d+\/)?track\/(\d+)\/?$/)
  if (track && /^https?:$/.test(url.protocol) && /^music\.yandex\.(ru|com|by|kz|uz|ua|com\.tr)$/.test(url.hostname)) return '/tracks/' + track[1]
  throw new Error('Не понял ссылку на песню Яндекс Музыки')
}

export function parseSong(result, apiPath) {
  const track = Array.isArray(result) ? result[0] : result
  if (trackId(track) !== apiPath.split('/').at(-1) || track?.available === false) throw new Error('Песня недоступна в Яндекс Музыке')
  return parsePlaylist({ title: track.title, tracks: [track], trackCount: 1 }, apiPath)
}

export function playlistPath(link) {
  const url = new URL(String(link).trim().replace(/^music\./, 'https://music.'))
  if (/^https?:$/.test(url.protocol) && /^music\.yandex\.(ru|com|by|kz|uz|ua|com\.tr)$/.test(url.hostname)) {
    const user = url.pathname.match(/^\/users\/([^/]+)\/playlists\/(\d+)\/?$/)
    if (user) return `/users/${encodeURIComponent(decodeURIComponent(user[1]))}/playlists/${user[2]}`
    const uuid = url.pathname.match(/^\/playlists?\/([0-9a-f-]{20,64})\/?$/i)
    if (uuid) return '/playlist/' + uuid[1].toLowerCase()
  }
  throw new Error('Не понял ссылку на плейлист Яндекс Музыки')
}

const norm = s => String(s || '').normalize('NFC').toLowerCase().trim().replace(/\s+/g, ' ')
// Bare numeric IDs from the YM preview and from the general catalog are different namespaces.
export function transferSuffix(track) {
  const id = String(track.id || '')
  const ym = id.match(/^ym:(\d+)(?::\d+)?$/)?.[1] || (!track.fromCatalog && /^\d+$/.test(id) ? id : '')
  if (ym) return ` [ym-${ym}]`
  if (id.startsWith('yt:')) return ` [yt-${Buffer.from(id.slice(3)).toString('hex')}]`
  return ` [cat-${createHash('sha256').update(id).digest('hex').slice(0, 20)}]`
}

export function sameRecording(track, song) {
  const suffix = song.path?.match(/\[(?:ym-\d+|yt-[a-f0-9]+|cat-[a-f0-9]{20})\]\.mp3$/i)?.[0]
  if (suffix) return suffix.toLowerCase() === transferSuffix(track).trim() + '.mp3'
  return !!track.artist && norm(track.artist) === norm(song.artist) && norm(track.title) === norm(song.title)
    && track.duration > 0 && song.duration > 0 && Math.abs(track.duration - song.duration) <= 2
}

function trackId(row) {
  const id = String(row?.track?.id || row?.id || '').split(':')[0]
  return /^\d+$/.test(id) ? id : ''
}

function credits(tr) {
  return Array.isArray(tr?.artists) ? tr.artists.map(a => a?.name?.trim()).filter(Boolean).join(', ') : ''
}

export async function recoverPlaylist(pl, apiPath, lookup) {
  if (!Array.isArray(pl?.tracks)) return parsePlaylist(pl, apiPath)
  const ids = new Set()
  for (const row of pl.tracks) {
    const tr = row?.track || row
    if (trackId(row) && (!tr.title?.trim() || !credits(tr))) ids.add(trackId(row))
  }
  const recovered = new Map()
  const pending = [...ids]
  for (let i = 0; i < pending.length; i += 50) {
    const batch = pending.slice(i, i + 50)
    let result
    try { result = await lookup(batch) } catch { break }
    if (!Array.isArray(result)) break
    for (const tr of result) {
      const id = trackId(tr)
      if (batch.includes(id) && tr.title?.trim() && credits(tr)) recovered.set(id, tr)
    }
  }
  return parsePlaylist(pl, apiPath, recovered)
}

export function parsePlaylist(pl, apiPath, recovered = new Map()) {
  if (!Array.isArray(pl?.tracks) || !pl.tracks.length) throw new Error('Плейлист пуст или недоступен')
  const uid = pl.uid || pl.owner?.uid
  const sourceId = 'ym:' + (pl.playlistUuid || (uid && pl.kind != null ? `${uid}:${pl.kind}` : apiPath))
  const tracks = [], missing = []
  for (const [i, row] of pl.tracks.entries()) {
    const id = trackId(row)
    let tr = row?.track || row
    if (tr?.available !== false && (!tr?.title?.trim() || !credits(tr))) tr = recovered.get(id)
    const artist = credits(tr)
    if (!id || !tr?.title?.trim() || !artist || tr.available === false) { missing.push(i + 1); continue }
    const album = tr.albums?.[0]
    const cover = tr.coverUri || album?.coverUri || ''
    const version = String(tr.version || '').trim()
    const title = version && !norm(tr.title).endsWith(`(${norm(version)})`) ? `${tr.title} (${version})` : tr.title
    const albumYears = (Array.isArray(tr.albums) ? tr.albums : []).map((a) => Number(a && a.year) || 0).filter((y) => y >= 1900 && y <= 2100)
    const selfYear = Number(tr.year) || 0
    if (selfYear >= 1900 && selfYear <= 2100) albumYears.push(selfYear)
    const year = albumYears.length ? Math.min(...albumYears) : 0
    tracks.push({ id, artist, title, album: album?.title || '', albumId: String(album?.id || ''),
      cover: cover ? 'https://' + cover.replace(/^https?:\/\//, '').replace('%%', '600x600') : '',
      duration: Math.round((tr.durationMs || 0) / 1000),
      year })
  }
  if (!tracks.length) throw new Error(`Яндекс не вернул данные ни одного трека из ${missing.length}`)
  return { title: pl.title || 'Яндекс', sourceId, count: tracks.length, tracks, missing, ...(pl.trackCount > pl.tracks.length ? { omitted: pl.trackCount - pl.tracks.length } : {}) }
}

export function selectTracks(pl, body) {
  const { mode, limit, sourceId, trackIds } = body
  const missing = new Set(pl.missing || [])
  const total = pl.count + missing.size
  if (mode !== undefined) {
    if (mode !== 'download' || !Number.isInteger(limit) || limit < 1) throw new Error('Выбери хотя бы один трек')
    if (limit > total) throw new Error(`В плейлисте только ${total} треков. Уменьши количество`)
    let next = 0
    if (sourceId !== pl.sourceId || !Array.isArray(trackIds) || trackIds.length !== limit ||
      trackIds.some((id, i) => id !== (missing.has(i+1) ? null : pl.tracks[next++].id))) throw new Error('Плейлист изменился. Открой предпросмотр заново')
  }
  // До появления предпросмотра limit=0 означал весь плейлист.
  const tracks = limit > 0 ? pl.tracks.slice(0, limit - [...missing].filter(n => n <= limit).length) : pl.tracks
  if (!tracks.length) throw new Error('Среди выбранных треков нет доступных')
  return { ...pl, tracks, count: tracks.length }
}

// One queue per Hub. Store the immutable playlist once; only the compact results
// change between files. A restart never starts a download without user action.
export function createTransfer({ dir, jobs, exists, download, scan, getCatalogPlaylist }) {
  const file = path.join(dir, 'ym-transfer.json')
  const list = path.join(dir, 'ym-transfer-tracks.json')
  function save(name, data) {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(name + '.tmp', JSON.stringify(data))
    fs.renameSync(name + '.tmp', name)
  }
  let state = { status: 'idle' }, tracks = [], worker, job
  let failText = []
  const label = t => `${t.artist} — ${t.title}`
  function status() {
    const { status, title = '', playlistId, sourceId, results = '', error } = state
    const errors = []
    let skipped = 0, downloaded = 0
    for (let i = 0; i < results.length; i++) {
      if (results[i] === 'f') errors.push(label(tracks[i]) + (failText[i] ? ' — ' + failText[i] : ''))
      if (results[i] === 's') skipped++
      if (results[i] === 'd') downloaded++
    }
    return { status, title, playlistId, sourceId, total: results.length, done: downloaded + skipped + errors.length,
      skipped, downloaded, failed: errors.length, errors, error }
  }
  function publish() {
    if (!job) return
    const s = status()
    Object.assign(job, { status: s.status === 'idle' ? 'error' : s.status, done: s.done, total: s.total, skipped: s.skipped,
      failed: s.failed, title: s.title, progress: Math.floor(100 * s.done / (s.total || 1)) })
    if (s.status === 'done') job.log = `скачано ${s.downloaded}, уже было ${s.skipped}, ошибок ${s.failed}`
    if (s.status === 'idle') job.log = 'Импорт отменён'
  }
  function checkpoint() {
    save(file, state)
    publish()
  }
  function attach() {
    job = { downloaded: [], log: state.title }
    tracks.forEach((t, i) => {
      if (['s', 'd'].includes(state.results[i])) job.downloaded.push({ artist: t.artist, title: t.title, skipped: state.results[i] === 's' })
    })
    jobs.set(state.jobId, job)
    publish()
  }
  if (fs.existsSync(file)) {
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (saved.status !== 'idle') {
        const data = JSON.parse(fs.readFileSync(list, 'utf8'))
        if (data.key !== saved.key || data.tracks.length !== saved.results.length) throw new Error('Плейлист изменён')
        tracks = data.tracks
        state = saved
        if (state.status === 'running') state.status = 'paused'
        if (state.status === 'paused') attach()
      }
    } catch { state = { status: 'error', error: 'Не удалось восстановить импорт. Открой плейлист заново' } }
  }
  async function run() {
    let dirty = false
    try {
      for (let offset = 0; offset < tracks.length; offset += 50) {
        for (let i = offset; i < Math.min(offset + 50, tracks.length); i++) {
          if (state.status !== 'running') return
          if (state.results[i] !== '-') continue
          const t = tracks[i]
          job.log = `[${i + 1}/${tracks.length}] ${label(t)}`
          let result
          try {
            const skip = await exists(t)
            if (state.status !== 'running') return
            if (!skip) {
              await download(t, () => {}, pct => { if (job) job.trackPct = pct })
              dirty = true
            }
            result = skip ? 's' : 'd'
          } catch (e) {
            result = 'f'
            // Показываем безопасную причину (HTTP-код, недоступность, проверка звука), но не внутренние тексты с путями/токенами.
            const msg = String(e?.message || e)
            failText[i] = /HTTP\s*\d{3}|Яндекс|недоступ|проверка звука|не тот файл|deezer/i.test(msg)
              ? msg.replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').slice(0, 120)
              : ''
          }
          if (state.status === 'idle') return
          if (result !== 'f') job.downloaded.push({ artist: t.artist, title: t.title, skipped: result === 's' })
          state.results = state.results.slice(0, i) + result + state.results.slice(i + 1)
          checkpoint()
        }
        if (dirty) { await scan(); dirty = false }
        await new Promise(resolve => setImmediate(resolve))
      }
      if (state.status === 'running') { state.status = 'done'; checkpoint() }
    } finally { if (dirty) await scan() }
  }
  function launch() {
    state.status = 'running'
    delete state.error
    checkpoint()
    if (!worker) worker = run().catch(() => {
      state.status = 'error'
      state.error = 'Не удалось сохранить прогресс импорта или обновить библиотеку'
      publish()
    }).finally(() => { worker = null; if (state.status === 'running') launch() })
  }
  function start(pl, jobId, playlistId) {
    if (worker || ['running', 'paused'].includes(state.status)) throw new Error('Сначала заверши или отмени текущий импорт')
    const key = `${Date.now()}-${jobId}`
    save(list, { key, tracks: pl.tracks })
    tracks = pl.tracks
    state = { key, jobId, playlistId, sourceId: pl.sourceId, title: pl.title, results: '-'.repeat(tracks.length) }
    attach()
    launch()
  }
  function startPlaylist({ playlistId, title, trackIds }, jobId) {
    if (typeof playlistId !== 'string' || !playlistId.trim() || typeof title !== 'string' ||
      !Array.isArray(trackIds) || !trackIds.length) throw new Error('Не выбран плейлист или треки для скачивания')
    const catalog = getCatalogPlaylist(playlistId)
    if (!Array.isArray(catalog?.tracks)) throw new Error('Плейлист не найден')
    const byId = new Map(catalog.tracks.map(t => [String(t.id), t]))
    const selected = [...new Set(trackIds)].map(id => {
      if (typeof id !== 'string' || !id.trim() || id.startsWith('cat:') || !byId.has(id)) {
        throw new Error('Состав плейлиста изменился. Открой его заново')
      }
      const { artist, title, album, cover, duration } = byId.get(id)
      if (!artist?.trim() || !title?.trim()) throw new Error('Для скачивания нужны название трека и исполнитель')
      return { id, fromCatalog: true, artist, title, album, cover, duration }
    })
    start({ title: title.trim() || catalog.name || 'Плейлист', sourceId: `catalog:${playlistId}`, tracks: selected }, jobId, playlistId)
    return { jobId, count: selected.length }
  }
  function control(action) {
    if (action === 'cancel') {
      const id = state.jobId || job?.id
      state = { status: 'idle' }
      job = null
      tracks = []
      failText = []
      if (id) jobs.delete(id)
      checkpoint()
    } else if (action === 'pause' && state.status === 'running') {
      state.status = 'paused'
      checkpoint()
    } else if (action === 'resume' && state.status === 'paused') launch()
    else if (action === 'retry' && ['done', 'error'].includes(state.status) && state.results) {
      for (let i = 0; i < state.results.length; i++) if (state.results[i] === 'f') failText[i] = ''
      state.results = state.results.replaceAll('f', '-')
      attach()
      launch()
    } else throw new Error('Действие недоступно для текущего состояния импорта')
    return status()
  }
  return { status, start, startPlaylist, control, wait: () => worker }
}
