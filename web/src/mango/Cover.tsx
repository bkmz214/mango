import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { HUB_BASE, coverUrl, hubImg, playlistSongs, type Song } from '../api'
import { trackYtId, ytCoverUrl, ytHasMaxres } from './ytCover'
// Navidrome 0.63.2 отдаёт resources/{album,artist}-placeholder.webp с HTTP 200
// без изменения размера. Сравниваем именно файл, а не цвет или размеры обложки.
const placeholders = new Map([
  [69228, '273a4dbd61dfbb0a12d5d8ffe780eb7a3d4d000bc9771c5411cc70ae4dfa8a1f'],
  [546, '521259c652af6d43cb124876106258d93b6b6f7fbe7ad2c73e8345875afe4dcf'],
])

export async function isPlaceholder(blob: Blob) {
  const expected = placeholders.get(blob.size)
  if (!expected) return false
  const bytes = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('') === expected
}

export function songCovers(songs: readonly Song[], liked: boolean) {
  const imported = songs.length > 0 && songs.every(s => s.id.startsWith('cat:ym:'))
  const ordered = liked || imported ? [...songs] : [...songs].reverse()
  const preferred = liked ? -1 : ordered.findIndex(s => s.autoCover)
  if (preferred > 0) ordered.unshift(...ordered.splice(preferred, 1))
  return ordered.flatMap(s => [s.cover?.trim(), s.coverArt ? coverUrl(s.coverArt) : ''])
}

// История и рекомендации часто хранят только миниатюру. Меняем размер
// на этапе показа, оставляя URL миниатюры последним резервом.
function largeSources(src: string): string[] {
  if (!/^https?:\/\//i.test(src)) return []
  try {
    const url = new URL(src)
    const local = ['127.0.0.1', 'localhost'].includes(url.hostname)
    if (local && /\/getCoverArt(?:\.view)?$/i.test(url.pathname)) {
      return [src.replace(/([?&]size=)\d{1,3}(?=&|$)/, (_, prefix) => prefix + '1000')]
    }
    const proxy = local && url.pathname === '/img'
    const target = proxy ? new URL(url.searchParams.get('u') || '') : url
    if (target.search || !/^https?:$/.test(target.protocol)) return []
    const host = target.hostname
    const deezer = /(^|\.)dzcdn\.net$/.test(host) && target.pathname.startsWith('/images/cover/')
    const apple = /\.mzstatic\.com$/.test(host)
    const yandex = /^avatars\.(yandex\.net|mds\.yandex\.net)$/.test(host)
    if (!deezer && !apple && !yandex) return []
    const match = /\/(\d{2,3})x\1(?=[a-z.-][^/]*$|$)/i.exec(target.pathname)
    if (!match) return []
    return (deezer ? [1000, 500] : [1000]).filter(size => size > Number(match[1])).map(size => {
      const large = new URL(target.href)
      large.pathname = target.pathname.replace(match[0], `/${size}x${size}`)
      if (!proxy) return large.href
      url.searchParams.set('u', large.href)
      return url.href
    })
  } catch { return [] }
}

type Props = { src?: string; songId?: string; large?: boolean; fallback?: ReactNode; songs?: readonly Song[]; alternatives?: readonly (string | undefined)[]; onWaveLoad?: (image: HTMLImageElement) => void; ytId?: string }

const defaultFallback = (
  <span className="cover-fallback" aria-hidden="true">
    <svg viewBox="0 0 24 24" width="38%" height="38%" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 18V5l12-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="18" cy="16" r="3" />
    </svg>
  </span>
)

export function Cover({ src, songId, large, songs, alternatives, fallback, onWaveLoad, ytId }: Props) {
  const url = src?.trim() || ''
  const youtubeId = ytId || trackYtId({ cover: url })
  const [hasMaxres, setHasMaxres] = useState(false)
  useEffect(() => {
    setHasMaxres(false)
    if (!large || !youtubeId) return
    let live = true
    void ytHasMaxres(youtubeId).then(ok => { if (live) setHasMaxres(ok) })
    return () => { live = false }
  }, [large, youtubeId])
  const fb = fallback === undefined ? defaultFallback : fallback
  if (url.startsWith('http://127.0.0.1:4540/playlist-cover?')) {
    return <PlaylistCover key={url} src={url} songs={songs} fallback={fb} onWaveLoad={onWaveLoad} />
  }
  const ytSources = large && youtubeId
    ? (hasMaxres ? [ytCoverUrl(youtubeId, 'maxresdefault')] : []).concat(ytCoverUrl(youtubeId, 'hqdefault')).map(hubImg)
    : []
  const preview = large ? alternatives?.find(s => !!s && s !== url) || url : ''
  const fileArt = songId && /^[A-Za-z0-9_-]{16,}$/.test(songId) ? coverUrl('mf-' + songId) : ''
  const saved = fileArt ? HUB_BASE + '/import-art?id=' + songId : ''
  return <Images urls={[...ytSources, ...(large ? largeSources(url) : []), url, ...alternatives || [], fileArt, saved]} preview={preview} fallback={fb} onWaveLoad={onWaveLoad} />
}

function PlaylistCover({ src, songs, fallback, onWaveLoad }: Props & { src: string }) {
  const params = new URL(src).searchParams
  const liked = params.get('liked') === '1'
  const id = params.get('id') || ''
  const [loaded, setLoaded] = useState<Song[]>()
  useEffect(() => {
    if (songs || !id) return
    let active = true
    playlistSongs(id).catch(() => []).then(list => { if (active) setLoaded(list) })
    return () => { active = false }
  }, [songs, id])
  const list = songs ?? loaded
  const urls = useMemo(() => {
    const tracks = songCovers(list || [], liked)
    let custom = false
    try { custom = localStorage.getItem('mango.customPlaylistCover.' + id) === '1' } catch { /* нет хранилища */ }
    if (custom) return [src, ...tracks]
    // Пустой список не должен возвращать старую обложку из кэша Hub.
    if (list) return list.length ? [...tracks, src] : []
    return id ? [] : [src]
  }, [src, id, liked, list])
  return <Images urls={urls} fallback={fallback} onWaveLoad={onWaveLoad} />
}

function Images({ urls, fallback, onWaveLoad, preview }: Props & { urls: (string | undefined)[]; preview?: string }) {
  const candidates = [...new Set(urls.filter((s): s is string => !!s))]
  return <Candidates key={candidates.join('\n')} urls={candidates} preview={preview} fallback={fallback} onWaveLoad={onWaveLoad} />
}

function Candidates({ urls, fallback, onWaveLoad, preview }: Props & { urls: string[]; preview?: string }) {
  const [index, setIndex] = useState(0)
  const [loaded, setLoaded] = useState('')
  const src = urls[index]
  if (preview && index < urls.indexOf(preview)) return <>
    <Image key={src} src={src} pending={loaded !== src} ready={() => setLoaded(src)} onWaveLoad={onWaveLoad} skip={() => setIndex(index + 1)} />
    {loaded !== src && <Image key={preview} src={preview} fallback={fallback} onWaveLoad={onWaveLoad} skip={() => {}} />} 
  </>
  return src ? <Image key={src} src={src} fallback={fallback} onWaveLoad={onWaveLoad} skip={() => setIndex(index + 1)} /> : fallback ?? null
}

function Image({ src, fallback, skip, onWaveLoad, pending, ready }: Props & { src: string; skip: () => void; pending?: boolean; ready?: () => void }) {
  const [displayOnly, setDisplayOnly] = useState(false)
  const image = useRef<HTMLImageElement>(null)
  const holder = useRef<HTMLSpanElement>(null)
  const painted = useRef<HTMLImageElement | null>(null)
  function paint(el: HTMLImageElement) {
    if (onWaveLoad && painted.current !== el) {
      painted.current = el
      onWaveLoad(el)
    }
  }
  const inspect = /\/getCoverArt(?:\.view)?\?|\/playlist-cover\?/i.test(src)
  // fetch+blob для локальной обложки запускаем только когда карточка
  // действительно близко к вьюпорту. В jsdom IntersectionObserver нет —
  // там грузим сразу, чтобы тесты и SSR-подобные среды не ждали.
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    if (visible || !inspect) return
    const el = holder.current
    if (!el || typeof IntersectionObserver === 'undefined') { setVisible(true); return }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { setVisible(true); io.disconnect() }
    }, { rootMargin: '200px' })
    io.observe(el)
    return () => io.disconnect()
  }, [visible, inspect])
  const [resolved, setResolved] = useState<string | null>(inspect ? '' : src)
  useEffect(() => {
    if (!inspect || !visible) return
    const abort = new AbortController()
    let objectUrl = ''
    async function check() {
      try {
        const r = await fetch(src, { signal: abort.signal })
        if (!r.ok) return setResolved(null)
        const blob = await r.blob()
        if (await isPlaceholder(blob)) return setResolved(null)
        if (!abort.signal.aborted) {
          objectUrl = URL.createObjectURL(blob)
          setResolved(objectUrl)
        }
      } catch {
        // Сторонний сервер может разрешить <img>, но не чтение байтов через CORS.
        if (!abort.signal.aborted) setResolved(src)
      }
    }
    void check()
    return () => {
      abort.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [src, inspect, visible])
  useEffect(() => { if (resolved === null) skip() }, [resolved, skip])
  const sample = onWaveLoad && !displayOnly
  useEffect(() => {
    const el = image.current
    if (el?.complete && el.naturalWidth) paint(el)
  }, [resolved, displayOnly, onWaveLoad])
  if (inspect && !visible) return <span ref={holder} className="cover-lazy" aria-hidden="true" style={{ display: 'inline-block', width: '100%', height: '100%' }}>{fallback ?? null}</span>
  return resolved ? <img ref={image} key={displayOnly ? 'plain' : 'initial'} className="real-cover"
    crossOrigin={sample ? 'anonymous' : undefined} src={resolved} alt="" draggable={false}
    loading="lazy" decoding="async"
    style={pending ? {display:'none'} : undefined}
    onLoad={e => { ready?.(); paint(e.currentTarget) }}
    onError={sample ? () => setDisplayOnly(true) : skip} /> : fallback ?? null
}
