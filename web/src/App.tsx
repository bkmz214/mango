import { useEffect, useRef, useState } from 'react'
import type { Album, Artist, FeatureMap, HubMedia, Playlist, Song } from './api'
import {
  addToPlaylist, albumList, albumTracks, allSongs, artistSongs, coverUrl, createPlaylist,
  featureKey, getFeatures, getLyrics, hubDownload, hubHealth, hubJobs, hubSearch, hubSearchYT, hubSuggest,
  deletePlaylist, getAllSongs, getStarred, nd, ping, rankByTitle, renamePlaylist, playlistSongs, playlists, reindex, saveAudioFile, searchArtists, searchSongsDeep, setStar, simTitle, streamUrl, ymImport, ymLogin, ymStatus,
} from './api'

type Tab = 'home' | 'search' | 'library' | 'playlists' | 'import'
type Repeat = 'off' | 'all' | 'one'
type IconId = 'sun' | 'moon' | 'cloud' | 'waves' | 'heart' | 'bolt' | 'flame' | 'smile' | 'briefcase' | 'book' | 'dumbbell' | 'car' | 'pot' | 'walk' | 'party' | 'bed' | 'gamepad' | 'sunrise' | 'sunset' | 'clean'
type Cat = { id: string; name: string; hint: string; hue: number; icon: IconId }
type Blocked = { songs: string[]; artists: string[] }

const NAV: { id: Tab; label: string }[] = [
  { id: 'home', label: 'Моя волна' },
  { id: 'search', label: 'Поиск' },
  { id: 'library', label: 'Библиотека' },
  { id: 'playlists', label: 'Плейлисты' },
  { id: 'import', label: 'Импорт' },
]

const NAV_ICONS: Record<string, string> = {
  home: 'M4 14a8 8 0 0 1 16 0M7 14a5 5 0 0 1 10 0M10.5 14a1.5 1.5 0 0 1 3 0',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-3.5-3.5',
  library: 'M4 5h3v14H4zM9 5h3v14H9zM15 5l4 13',
  playlists: 'M4 7h11M4 12h11M4 17h7M18 13v6M15 16h6',
  import: 'M12 4v10m0 0 4-4m-4 4-4-4M4 18h16',
}

const CAT_GROUPS: { title: string; items: Cat[] }[] = [
  { title: 'Настроение', items: [
    { id: 'joy', name: 'Бодрое', hint: 'светло и быстро', hue: 44, icon: 'sun' },
    { id: 'happy', name: 'Радость', hint: 'ярко', hue: 52, icon: 'smile' },
    { id: 'sad', name: 'Грустное', hint: 'тихо и печально', hue: 210, icon: 'cloud' },
    { id: 'dark', name: 'Меланхолия', hint: 'тёмное', hue: 258, icon: 'moon' },
    { id: 'calm', name: 'Спокойное', hint: 'ровно', hue: 188, icon: 'waves' },
    { id: 'love', name: 'Романтика', hint: 'тепло', hue: 338, icon: 'heart' },
    { id: 'energy', name: 'Энергия', hint: 'заряд', hue: 14, icon: 'bolt' },
    { id: 'angry', name: 'Злость', hint: 'жёстко', hue: 0, icon: 'flame' },
  ] },
  { title: 'Занятия', items: [
    { id: 'work', name: 'Работа', hint: 'фокус', hue: 26, icon: 'briefcase' },
    { id: 'study', name: 'Учёба', hint: 'без слов', hue: 200, icon: 'book' },
    { id: 'sport', name: 'Спорт', hint: 'темп', hue: 348, icon: 'dumbbell' },
    { id: 'drive', name: 'Дорога', hint: 'драйв', hue: 8, icon: 'car' },
    { id: 'cook', name: 'Готовка', hint: 'уютно', hue: 36, icon: 'pot' },
    { id: 'walk', name: 'Прогулка', hint: 'легко', hue: 150, icon: 'walk' },
    { id: 'party', name: 'Вечеринка', hint: 'громко', hue: 300, icon: 'party' },
    { id: 'games', name: 'Игры', hint: 'азарт', hue: 268, icon: 'gamepad' },
    { id: 'clean', name: 'Уборка', hint: 'бодро', hue: 172, icon: 'clean' },
    { id: 'sleep', name: 'Сон', hint: 'засыпание', hue: 236, icon: 'bed' },
  ] },
  { title: 'Время суток', items: [
    { id: 'morning', name: 'Утро', hint: 'мягко', hue: 38, icon: 'sunrise' },
    { id: 'day', name: 'День', hint: 'ровно', hue: 48, icon: 'sun' },
    { id: 'evening', name: 'Вечер', hint: 'спокойно', hue: 20, icon: 'sunset' },
    { id: 'night', name: 'Ночь', hint: 'глубоко', hue: 250, icon: 'moon' },
  ] },
]

const CAT_TARGETS: Record<string, number[]> = {
  joy: [0.55, 0.55, 0.35, 0.3, 0.35, 0.55, 0.5],
  sad: [0.25, 0.25, 0.2, 0.3, 0.15, 0.22, 0.3],
  calm: [0.2, 0.2, 0.15, 0.25, 0.12, 0.2, 0.25],
  love: [0.35, 0.4, 0.25, 0.35, 0.2, 0.35, 0.35],
  energy: [0.75, 0.6, 0.5, 0.45, 0.55, 0.7, 0.7],
  angry: [0.8, 0.5, 0.65, 0.6, 0.7, 0.65, 0.75],
  happy: [0.6, 0.7, 0.4, 0.3, 0.4, 0.6, 0.55],
  dark: [0.3, 0.2, 0.25, 0.55, 0.2, 0.25, 0.4],
  work: [0.35, 0.35, 0.2, 0.3, 0.2, 0.4, 0.35],
  study: [0.25, 0.3, 0.15, 0.25, 0.15, 0.3, 0.3],
  sport: [0.8, 0.55, 0.5, 0.5, 0.6, 0.75, 0.7],
  drive: [0.6, 0.45, 0.4, 0.55, 0.45, 0.6, 0.6],
  cook: [0.5, 0.6, 0.35, 0.35, 0.4, 0.5, 0.5],
  walk: [0.45, 0.5, 0.3, 0.35, 0.3, 0.45, 0.45],
  party: [0.75, 0.6, 0.5, 0.5, 0.65, 0.8, 0.65],
  sleep: [0.04, 0.08, 0.06, 0.15, 0.03, 0.05, 0.15],
  games: [0.65, 0.5, 0.45, 0.45, 0.5, 0.6, 0.6],
  clean: [0.55, 0.6, 0.35, 0.35, 0.4, 0.55, 0.5],
  morning: [0.4, 0.55, 0.3, 0.3, 0.3, 0.4, 0.45],
  day: [0.5, 0.5, 0.35, 0.4, 0.35, 0.5, 0.5],
  evening: [0.35, 0.35, 0.25, 0.45, 0.25, 0.4, 0.4],
  night: [0.22, 0.22, 0.18, 0.5, 0.15, 0.25, 0.3],
}

const EQ_BANDS = [60, 230, 910, 3600, 14000]
const EQ_PRESETS: Record<string, number[]> = {
  'Ровно': [0, 0, 0, 0, 0],
  'Басы': [7, 4, 0, -1, -2],
  'Вокал': [-2, 0, 4, 5, 2],
  'Электро': [5, 1, -2, 2, 5],
  'Тихо': [-3, -1, 1, 0, -4],
}

const BLOCK_KEY = 'mango.blocked'

function fmt(sec?: number) {
  if (!sec) return '-:--'
  return Math.floor(sec / 60) + ':' + String(Math.floor(sec % 60)).padStart(2, '0')
}

function shuffle<T>(a: T[]): T[] {
  const c = [...a]
  for (let i = c.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[c[i], c[j]] = [c[j], c[i]]
  }
  return c
}

function normStr(x: string) {
  return (x || '').toLowerCase().replace(/[^a-zа-я0-9]+/gi, ' ').trim()
}


function CatRow({ items, onPick }: { items: Cat[]; onPick: (c: Cat) => void }) {
  const ref = useRef<HTMLDivElement | null>(null)
  const [canL, setCanL] = useState(false)
  const [canR, setCanR] = useState(false)
  const dragRef = useRef({ down: false, x: 0, left: 0, moved: false })

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => {
      setCanL(el.scrollLeft > 4)
      setCanR(el.scrollLeft + el.clientWidth < el.scrollWidth - 4)
    }
    update()
    el.addEventListener('scroll', update)
    window.addEventListener('resize', update)
    return () => {
      el.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [items.length])

  const scroll = (dir: number) => ref.current?.scrollBy({ left: dir * 320, behavior: 'smooth' })

  return (
    <div className="cat-row-wrap">
      <button className={'cat-nav left' + (canL ? ' show' : '')} onClick={() => scroll(-1)} aria-label="Назад">‹</button>
      <div
        className="cat-row"
        ref={ref}
        onWheel={(e) => {
          const el = ref.current
          if (!el) return
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) el.scrollLeft += e.deltaY
        }}
        onMouseDown={(e) => {
          const el = ref.current
          if (!el) return
          dragRef.current = { down: true, x: e.clientX, left: el.scrollLeft, moved: false }
        }}
        onMouseMove={(e) => {
          const el = ref.current
          if (!el || !dragRef.current.down) return
          const dx = e.clientX - dragRef.current.x
          if (Math.abs(dx) > 5) dragRef.current.moved = true
          el.scrollLeft = dragRef.current.left - dx
        }}
        onMouseUp={() => { dragRef.current.down = false }}
        onMouseLeave={() => { dragRef.current.down = false }}
        onClickCapture={(e) => {
          if (dragRef.current.moved) {
            e.preventDefault()
            e.stopPropagation()
            dragRef.current.moved = false
          }
        }}
      >
        {items.map((c) => (
          <button
            key={c.id}
            className="cat-card"
            style={{ background: 'linear-gradient(150deg, hsl(' + c.hue + ' 52% 25%), hsl(' + ((c.hue + 24) % 360) + ' 40% 12%))' }}
            onClick={() => onPick(c)}
          >
            <span className="cat-icon"><CatIcon id={c.icon} size={22} /></span>
            <span className="cat-name">{c.name}</span>
          </button>
        ))}
      </div>
      <button className={'cat-nav right' + (canR ? ' show' : '')} onClick={() => scroll(1)} aria-label="Вперёд">›</button>
    </div>
  )
}

function splitQuery(q: string): { title: string; artist: string }[] {
  const w = q.trim().split(/\s+/).filter(Boolean)
  if (w.length < 2) return [{ title: q, artist: '' }]
  const out = [
    { title: q, artist: '' },
    { title: w.slice(0, -1).join(' '), artist: w[w.length - 1] },
  ]
  if (w.length > 3) out.push({ title: w.slice(0, w.length - 2).join(' '), artist: w.slice(-2).join(' ') })
  return out
}

function rankNet(list: HubMedia[], q: string): HubMedia[] {
  const interps = splitQuery(q)
  const scored = list.map((item) => {
    let best = 0
    for (const it of interps) {
      const ts = simTitle(it.title, item.title)
      const as = it.artist ? simTitle(it.artist, item.artist) : 0
      const s = it.artist ? ts * 2 + as * 1.1 : ts * 2
      if (s > best) best = s
    }
    const bonus = item.source === 'yandex' ? 0.12 : item.source === 'deezer' ? 0.08 : item.source === 'itunes' ? 0.06 : 0
    return { item, score: best + bonus }
  })
  scored.sort((a, b) => b.score - a.score)
  return scored.map((x) => x.item)
}

function normVec(v: number[]): number[] {
  const out = [...v]
  out[0] = Math.min(1, out[0] * 3)
  return out
}

function dist(a: number[], b: number[]): number {
  let s = 0
  for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2
  return Math.sqrt(s)
}

function loadBlocked(): Blocked {
  try {
    const j = JSON.parse(localStorage.getItem(BLOCK_KEY) || '{}')
    return { songs: j.songs || [], artists: j.artists || [] }
  } catch {
    return { songs: [], artists: [] }
  }
}

function CatIcon({ id, size = 17 }: { id: IconId; size?: number }) {
  const paths: Record<string, string> = {
    sun: 'M12 5v2m0 10v2M5 12H3m18 0h-2M7 7 5.6 5.6M17 17l1.4 1.4M17 7l1.4-1.4M7 17l-1.4 1.4M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z',
    moon: 'M20 14.5A8 8 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z',
    cloud: 'M6 16a4 4 0 1 1 .8-7.9A5 5 0 0 1 16.5 9 3.5 3.5 0 0 1 16 16z',
    waves: 'M2 12c2 0 2-3 4-3s2 3 4 3 2-3 4-3 2 3 4 3M2 17c2 0 2-3 4-3s2 3 4 3 2-3 4-3 2 3 4 3',
    heart: 'M12 20s-7-4.6-7-9.3A3.9 3.9 0 0 1 12 8a3.9 3.9 0 0 1 7 2.7C19 15.4 12 20 12 20z',
    bolt: 'M13 2 4 14h6l-1 8 9-12h-6z',
    flame: 'M12 22c4 0 6-2.7 6-6 0-4-4-5-4-9 0 0-2 1.5-2 4 0 1.5-1 2-1 2s-1-.7-1-2c0-1-2 1-2 2.5C8 17 8 22 12 22z',
    smile: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8.5 10h.01M15.5 10h.01M8 14.5c1 1.4 2.4 2 4 2s3-.6 4-2',
    briefcase: 'M4 8h16v11H4zM9 8V5h6v3',
    book: 'M5 4h9a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM17 7h2v13h-2',
    dumbbell: 'M3 10v4M6 8v8M18 8v8M21 10v4M6 12h12',
    car: 'M4 15l1.5-5h13L20 15v3h-3M4 18h3M4 15h16M7 18h10',
    pot: 'M4 10h16v5a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4zM8 6v2M12 5v3M16 6v2',
    walk: 'M13 5.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM11 21l2-5-3-3 1-4 3 2 3 1',
    party: 'M5 19 19 5M9 5h10v10',
    bed: 'M3 18v-7h13a4 4 0 0 1 4 4v3M3 11V7M7 11V9h4v2',
    gamepad: 'M6 8h12a4 4 0 0 1 0 8H6a4 4 0 0 1 0-8zM8 12h2m-1-1v2',
    sunrise: 'M12 3v4M5.5 9.5 4 8M18.5 9.5 20 8M2 18h20M7 18a5 5 0 0 1 10 0',
    sunset: 'M12 3v4M5.5 9.5 4 8M18.5 9.5 20 8M2 18h20M7 18a5 5 0 0 1 10 0M12 11v4',
    clean: 'M9 3h4l1 6H8zM8 9h6l2 12H6z',
  }
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[id] || paths.sun} />
    </svg>
  )
}

function loadJSON<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

export default function App() {
  const [online, setOnline] = useState<boolean | null>(null)
  const [hubOk, setHubOk] = useState<boolean | null>(null)
  const [tab, setTab] = useState<Tab>('home')
  const [query, setQuery] = useState('')
  const [note, setNote] = useState('')

  const [lib, setLib] = useState<Song[]>(() => loadJSON<Song[]>('mango.libCache', []))
  const [albums, setAlbums] = useState<Album[]>([])
  const [list, setList] = useState<Playlist[]>([])
  const [songs, setSongs] = useState<Song[]>([])
  const [artists, setArtists] = useState<Artist[]>([])
  const [albumTitle, setAlbumTitle] = useState('')
  const [plOpen, setPlOpen] = useState<Playlist | null>(null)
  const [plQuery, setPlQuery] = useState('')
  const [pinned, setPinned] = useState<string[]>(() => loadJSON<string[]>('mango.pinned', []))
  const [plCtx, setPlCtx] = useState<{ p: Playlist; x: number; y: number } | null>(null)
  const [alCtx, setAlCtx] = useState<{ a: Album; x: number; y: number } | null>(null)

  const [net, setNet] = useState(false)
  const [nets, setNets] = useState<HubMedia[]>([])
  const [busy, setBusy] = useState('')
  const [dlPct, setDlPct] = useState<Record<string, number>>({})
  const [suggest, setSuggest] = useState<HubMedia[]>([])
  const [obSuggest, setObSuggest] = useState<HubMedia[]>([])

  const [queue, setQueue] = useState<Song[]>([])
  const [idx, setIdx] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [pos, setPos] = useState(0)
  const [dur, setDur] = useState(0)
  const [volume, setVolume] = useState(0.8)
  const [repeat, setRepeat] = useState<Repeat>('off')

  const [eqOpen, setEqOpen] = useState(false)
  const [eqOn, setEqOn] = useState(true)
  const [eq, setEq] = useState<number[]>([0, 0, 0, 0, 0])
  const [lyricsOpen, setLyricsOpen] = useState(false)
  const [lyrics, setLyrics] = useState<string | null>(null)
  const [lyrLines, setLyrLines] = useState<{ t: number; text: string }[]>([])
  const [lyrActive, setLyrActive] = useState(-1)
  const lyrRef = useRef<HTMLDivElement | null>(null)

  const [blocked, setBlocked] = useState<Blocked>(loadBlocked)
  const [feats, setFeats] = useState<FeatureMap>({})
  const [taste, setTaste] = useState<Record<string, number>>(() => loadJSON('mango.taste', {}))
  const [covers, setCovers] = useState<Record<string, string>>(() => loadJSON('mango.covers', {}))
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({ 'Настроение': true })
  const [activeCat, setActiveCat] = useState<string>('')
  const [plCovers, setPlCovers] = useState<Record<string, string>>(() => loadJSON('mango.plcovers', {}))
  const [autoCovers, setAutoCovers] = useState<Record<string, string>>({})
  const [ctx, setCtx] = useState<{ song: Song; x: number; y: number } | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)
  const [coverTarget, setCoverTarget] = useState<string>('')

  const [obQ, setObQ] = useState('')
  const [obRes, setObRes] = useState<HubMedia[]>([])
  const [obBusy, setObBusy] = useState('')
  const [obDone, setObDone] = useState(0)
  const [obSkip, setObSkip] = useState(false)
  const [starred, setStarred] = useState<Record<string, boolean>>({})
  const [importTarget, setImportTarget] = useState<string>('')
  const audioInputRef = useRef<HTMLInputElement | null>(null)
  const [ymAuthed, setYmAuthed] = useState(false)
  const [ymCode, setYmCode] = useState('')
  const [ymUrl, setYmUrl] = useState('')
  const [ymLink, setYmLink] = useState('')
  const [ymJob, setYmJob] = useState('')
  const [ymLog, setYmLog] = useState('')
  const [ymLimit, setYmLimit] = useState('50')

  const audio = useRef<HTMLAudioElement | null>(null)
  const previewRef = useRef<HTMLAudioElement | null>(null)
  const [previewId, setPreviewId] = useState('')
  const ctxRef = useRef<AudioContext | null>(null)
  const filtersRef = useRef<BiquadFilterNode[]>([])
  const startRef = useRef<{ id: string; t: number } | null>(null)

  const current = queue[idx]
  const isBlocked = (s?: Song) => !!s && (blocked.songs.includes(s.id) || blocked.artists.includes((s.artist || '').toLowerCase()))
  const empty = lib.length === 0

  useEffect(() => { localStorage.setItem(BLOCK_KEY, JSON.stringify(blocked)) }, [blocked])

  useEffect(() => {
    if (!note) return
    const t = window.setTimeout(() => setNote(''), 6000)
    return () => window.clearTimeout(t)
  }, [note])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return
      if (e.code === 'Space') { e.preventDefault(); setPlaying((v) => !v) }
      if (e.code === 'ArrowRight' && e.shiftKey) next()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [queue.length, repeat])
  useEffect(() => { localStorage.setItem('mango.pinned', JSON.stringify(pinned)) }, [pinned])

  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const songs2 = await getStarred()
        if (!alive) return
        const map: Record<string, boolean> = {}
        for (const s of songs2) map[s.id] = true
        setStarred(map)
      } catch { /* без избранного */ }
    })()
    return () => { alive = false }
  }, [])
  useEffect(() => { localStorage.setItem('mango.taste', JSON.stringify(taste)) }, [taste])
  useEffect(() => { localStorage.setItem('mango.covers', JSON.stringify(covers)) }, [covers])
  useEffect(() => {
    try { localStorage.setItem('mango.plcovers', JSON.stringify(plCovers)) } catch { /* overflow */ }
  }, [plCovers])

  useEffect(() => {
    let alive = true
    ;(async () => {
      const map: Record<string, string> = {}
      for (const p of list) {
        try {
          const songsOf = await playlistSongs(p.id)
          const last = songsOf[songsOf.length - 1]
          if (last?.coverArt) map[p.id] = coverUrl(last.coverArt)
        } catch { /* ignore */ }
      }
      if (alive) setAutoCovers(map)
    })()
    return () => { alive = false }
  }, [list.length])
  useEffect(() => {
    try { localStorage.setItem('mango.libCache', JSON.stringify(lib.slice(0, 800))) } catch { /* ignore */ }
  }, [lib])

  useEffect(() => {
    let alive = true
    ;(async () => {
      const ok = (await ping()) === true
      if (!alive) return
      setOnline(ok)
      if (!ok) return
      try {
        const [a, p, ls] = await Promise.all([albumList('random', 12), playlists(), allSongs(500)])
        const full = await getAllSongs().catch(() => [] as Song[])
        if (!alive) return
        setAlbums(a)
        setList(p)
        setLib(full.length ? full : ls)
        setFeats(await getFeatures())
      } catch (e) { setNote(String(e)) }
    })()
    return () => { alive = false }
  }, [])

  useEffect(() => {
    let alive = true
    const tick = async () => {
      const ok = await hubHealth()
      if (alive) setHubOk(ok)
    }
    tick()
    const id = window.setInterval(tick, 10000)
    return () => { alive = false; window.clearInterval(id) }
  }, [])

  useEffect(() => {
    const q = query.trim()
    if (q.length < 1) { setSuggest([]); return }
    const timer = window.setTimeout(async () => {
      try {
        const r = await hubSuggest(q)
        setSuggest(r.slice(0, 10))
      } catch { /* молча */ }
    }, 150)
    return () => window.clearTimeout(timer)
  }, [query])

  useEffect(() => {
    const q = obQ.trim()
    if (q.length < 1) { setObSuggest([]); return }
    const timer = window.setTimeout(async () => {
      try {
        let r = await hubSearch(q)
        if (!r.length && q.length >= 3) r = await hubSearchYT(q)
        setObSuggest(r.slice(0, 5))
      } catch { /* молча */ }
    }, 240)
    return () => window.clearTimeout(timer)
  }, [obQ])

  function ensureGraph() {
    if (!audio.current || ctxRef.current) return
    try {
      const ctx = new AudioContext()
      const src = ctx.createMediaElementSource(audio.current)
      const filters = EQ_BANDS.map((f, i) => {
        const node = ctx.createBiquadFilter()
        node.type = i === 0 ? 'lowshelf' : i === EQ_BANDS.length - 1 ? 'highshelf' : 'peaking'
        node.frequency.value = f
        node.Q.value = 1
        return node
      })
      const gain = ctx.createGain()
      src.connect(filters[0])
      for (let i = 0; i < filters.length - 1; i++) filters[i].connect(filters[i + 1])
      filters[filters.length - 1].connect(gain)
      gain.connect(ctx.destination)
      ctxRef.current = ctx
      filtersRef.current = filters
    } catch { /* без эквалайзера */ }
  }

  useEffect(() => {
    ensureGraph()
    filtersRef.current.forEach((f, i) => { f.gain.value = eqOn ? eq[i] : 0 })
  }, [eq, eqOn])

  useEffect(() => {
    if (current && audio.current && !isBlocked(current)) {
      audio.current.src = streamUrl(current.id)
      if (playing) audio.current.play().catch(() => setPlaying(false))
    }
  }, [current?.id])

  useEffect(() => {
    if (!lyrLines.length) return
    let active = -1
    for (let i = 0; i < lyrLines.length; i++) if (lyrLines[i].t <= pos + 0.25) active = i
    if (active !== lyrActive) {
      setLyrActive(active)
      const el = lyrRef.current?.querySelector('[data-on="1"]') as HTMLElement | null
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }
  }, [pos, lyrLines.length])

  useEffect(() => {
    let alive = true
    const tick = async () => {
      const st = await ymStatus()
      if (!alive) return
      setYmAuthed(!!st.authed)
      if (st.code) setYmCode(st.code)
      if (st.url) setYmUrl(st.url)
      if (ymJob) {
        const jobs = await hubJobs()
        const j: any = jobs.find((x) => x.id === ymJob)
        if (j) {
          const done = j.done ?? 0
          const total = j.total ?? 0
          const track = j.trackPct ?? 0
          setYmLog('выполнено ' + done + ' из ' + total + ' · ' + (j.progress ?? 0) + '%' + (track ? ' · текущий трек ' + track + '%' : '') + ' · ' + (j.log || ''))
        }
        if (j && (j.status === 'done' || j.status === 'error')) {
          setYmLog(j.log || 'готово')
          setYmJob('')
          const fresh = await allSongs(400)
          setLib(fresh)
          const dl: { title: string; artist: string }[] = j.downloaded || []
          if (j.status === 'done' && dl.length) {
            const name = 'Яндекс · ' + (j.title || 'плейлист')
            try {
              await createPlaylist(name)
              const pls = await playlists()
              const pl = pls.find((x) => x.name === name)
              if (pl) {
                let added = 0
                for (const t of dl) {
                  const key = (t.title || '').toLowerCase().slice(0, 12)
                  const hit = fresh.find((x) => (x.title || '').toLowerCase().includes(key))
                  if (hit) { try { await addToPlaylist(pl.id, hit.id); added++ } catch { /* skip */ } }
                }
                setList(await playlists())
                setNote('Плейлист «' + name + '» готов: ' + added + ' треков')
              }
            } catch (e) { setNote(String(e)) }
          }
        }
      }
    }
    tick()
    const id = window.setInterval(tick, 4000)
    return () => { alive = false; window.clearInterval(id) }
  }, [ymJob])

  // часть библиотеки без звуковых векторов — считаем их в фоне, чтобы категории работали
  useEffect(() => {
    if (!lib.length) return
    const missing = lib.filter((s) => !feats[featureKey(s.artist, s.title)]).length
    if (!missing) return
    let alive = true
    reindex()
    const timer = window.setInterval(async () => {
      try {
        const f = await getFeatures()
        if (!alive) return
        setFeats(f)
        if (!lib.some((s) => !f[featureKey(s.artist, s.title)])) window.clearInterval(timer)
      } catch { /* индекс не критичен */ }
    }, 7000)
    return () => { alive = false; window.clearInterval(timer) }
  }, [lib.length])

  useEffect(() => { if (audio.current) audio.current.volume = volume }, [volume])

  useEffect(() => {
    if (!audio.current) return
    if (playing) { ctxRef.current?.resume(); audio.current.play().catch(() => setPlaying(false)) }
    else audio.current.pause()
  }, [playing])

  useEffect(() => {
    if (!current) return
    const prev = startRef.current
    if (prev && prev.id !== current.id) {
      const secs = (Date.now() - prev.t) / 1000
      const ps = queue.find((x) => x.id === prev.id)
      if (ps) award(ps, secs > 30 ? 2 : -1)
    }
    startRef.current = { id: current.id, t: Date.now() }
    nd('scrobble', { id: current.id, submission: 'true' }).catch(() => {})
  }, [current?.id])

  useEffect(() => {
    const missing = lib.filter((x) => !covers[featureKey(x.artist, x.title)]).slice(0, 30)
    if (!missing.length) return
    let cancelled = false
    ;(async () => {
      await new Promise((r) => window.setTimeout(r, 2500))
      for (const t of missing) {
        if (cancelled) return
        try {
          const res = await hubSearch((t.artist || '') + ' ' + t.title)
          const wantTitle = normStr(t.title || '')
          const wantArtist = normStr(t.artist || '')
          const hit = res.find((r) => {
            if (!r.cover) return false
            const rt = normStr(r.title)
            const ra = normStr(r.artist)
            const titleOk = rt.includes(wantTitle) || wantTitle.includes(rt)
            const artistOk = !wantArtist || ra.includes(wantArtist) || wantArtist.includes(ra)
            return titleOk && artistOk
          })
          if (hit?.cover) setCovers((m) => ({ ...m, [featureKey(t.artist, t.title)]: hit.cover as string }))
        } catch { /* ignore */ }
        await new Promise((r) => window.setTimeout(r, 250))
      }
    })()
    return () => { cancelled = true }
  }, [lib.length])

  function award(song: Song, delta: number) {
    setTaste((t) => ({ ...t, [song.id]: Math.max(-12, Math.min(20, (t[song.id] || 0) + delta)) }))
  }

  function playFrom(l: Song[], i: number) {
    setQueue(l)
    setIdx(i)
    setPlaying(true)
  }

  function prev() {
    if (!queue.length) return
    if (audio.current && audio.current.currentTime > 4) { audio.current.currentTime = 0; return }
    setIdx((i) => (i - 1 + queue.length) % queue.length)
    setPlaying(true)
  }

  function seek(e: React.MouseEvent<HTMLDivElement>) {
    const el = e.currentTarget
    const rect = el.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    if (audio.current && dur) audio.current.currentTime = ratio * dur
  }

  function next() {
    if (!queue.length) return
    if (repeat === 'one') {
      if (audio.current) { audio.current.currentTime = 0; audio.current.play().catch(() => {}) }
      return
    }
    if (repeat === 'off' && idx === queue.length - 1) { setPlaying(false); return }
    setIdx((i) => (i + 1) % queue.length)
    setPlaying(true)
  }

  function clearCategory() {
    setActiveCat('')
    buildWave('taste')
  }

  function buildWave(mode: 'taste' | 'discovery' = 'taste') {
    setActiveCat('')
    const pool = lib.filter((s) => !isBlocked(s))
    if (!pool.length) { setNote('Нет треков: библиотека пуста или всё заблокировано'); return }
    const known = pool.filter((s) => feats[featureKey(s.artist, s.title)])
    let ordered: Song[] = []
    if (known.length >= 2 && Object.keys(taste).length > 0) {
      const seeds = pool
        .filter((s) => (taste[s.id] || 0) > 0 && feats[featureKey(s.artist, s.title)])
        .sort((a, b) => (taste[b.id] || 0) - (taste[a.id] || 0))
        .slice(0, 8)
      if (seeds.length) {
        const profile = [0, 0, 0, 0, 0, 0, 0]
        for (const s of seeds) {
          const v = normVec(feats[featureKey(s.artist, s.title)].v)
          for (let i = 0; i < 7; i++) profile[i] += v[i] / seeds.length
        }
        ordered = known
          .map((s) => {
            const v = normVec(feats[featureKey(s.artist, s.title)].v)
            const sim = 1 / (1 + dist(v, profile))
            const bias = ((taste[s.id] || 0) + 5) / 10
            return { s, score: sim * 0.75 + bias * 0.25 }
          })
          .sort((a, b) => b.score - a.score)
          .map((x) => x.s)
      }
    }
    if (!ordered.length) ordered = shuffle(pool)
    if (mode === 'discovery') {
      const familiar = new Set(Object.entries(taste).filter(([, v]) => v > 0).map(([k]) => k))
      const fresh = ordered.filter((s) => !familiar.has(s.id))
      ordered = (fresh.length ? fresh : ordered).slice(0, Math.max(5, Math.floor(ordered.length * 0.5)))
    }
    setQueue(ordered)
    setIdx(0)
    setPlaying(true)
    setNote(known.length ? 'Волна по звучанию и вкусу' : 'Пока случайно: послушай треки — вкус начнёт собираться')
  }

  function runCategory(c: Cat) {
    const pool = lib.filter((s) => !isBlocked(s))
    if (!pool.length) { setNote('Библиотека пуста'); return }
    const target = CAT_TARGETS[c.id]
    const known = pool.filter((s) => feats[featureKey(s.artist, s.title)])
    if (known.length >= 3 && target) {
      // приводим признаки к 0..1 по библиотеке: иначе громкость у всех одинаковая
      const vecs = known.map((s) => normVec(feats[featureKey(s.artist, s.title)].v))
      const mins = vecs[0].map((_, i) => Math.min(...vecs.map((v) => v[i])))
      const maxs = vecs[0].map((_, i) => Math.max(...vecs.map((v) => v[i])))
      const unit = (v: number[]) => v.map((x, i) => (maxs[i] - mins[i] > 1e-6 ? (x - mins[i]) / (maxs[i] - mins[i]) : 0.5))
      const sorted = known
        .map((s, i) => ({ s, d: dist(unit(vecs[i]), target) }))
        .sort((a, b) => a.d - b.d)
        .map((x) => x.s)
      // 3 самых близких к настроению + разный замес из похожей части, без того что уже играло
      const band = sorted.slice(0, Math.max(8, Math.ceil(sorted.length * 0.75)))
      const used = new Set(queue.map((s) => s.id))
      const fresh = band.filter((s) => !used.has(s.id))
      const pool2 = fresh.length >= 5 ? fresh : band
      const head = pool2.slice(0, 3)
      const rest = shuffle(pool2.filter((s) => !head.some((h) => h.id === s.id))).slice(0, 22)
      setQueue([...head, ...rest])
      setIdx(0)
      setPlaying(true)
      setActiveCat(c.name)
      setNote('«' + c.name + '»: по звучанию')
      return
    }
    setQueue(shuffle(pool).slice(0, 20))
    setIdx(0)
    setPlaying(true)
    setActiveCat(c.name)
    setNote('«' + c.name + '»: считаю звук в фоне — пока случайная подборка')
    reindex().then(() => window.setTimeout(async () => setFeats(await getFeatures()), 20000))
  }

  async function openAlbum(a: Album) {
    try {
      setSongs(await albumTracks(a.id))
      setAlbumTitle(a.name)
      setTab('library')
    } catch (e) { setNote(String(e)) }
  }

  async function openPlaylist(p: Playlist) {
    setPlOpen(p)
    setAlbumTitle('Плейлист · ' + p.name)
    setTab('playlists')
    try { setSongs(await playlistSongs(p.id)) } catch (e) { setNote(String(e)) }
  }

  function runSearch() {
    setSuggest([])
    if (net) void searchNet()
    else void doSearch()
  }

  async function doSearch() {
    const q = query.trim()
    if (!q) {
      setNet(false)
      setTab('search')
      setAlbumTitle('Библиотека')
      setNote('Введи название или исполнителя — Enter ищет по всей библиотеке')
      return
    }
    setSuggest([])
    setNet(false)
    setTab('search')
    setAlbumTitle('Библиотека: ' + q)
    setNote('ищу…')
    const local = rankByTitle(lib.filter((x) => simTitle(q, (x.title || '') + ' ' + (x.artist || '')) > 0.42), q)
    if (local.length) setSongs(local)
    try {
      const [s, a] = await Promise.all([searchSongsDeep(q), searchArtists(q)])
      const merged = new Map<string, Song>()
      for (const x of [...s, ...local]) if (!merged.has(x.id)) merged.set(x.id, x)
      const all = rankByTitle([...merged.values()], q)
      setSongs(all)
      setArtists(a)
      setNote('Нашлось ' + all.length + ' · похожие по названию сверху')
    } catch (e) { setNote(String(e)) }
  }

  async function searchByArtist(name: string) {
    try { setSongs(await artistSongs(name)); setAlbumTitle('Артист · ' + name) } catch (e) { setNote(String(e)) }
  }

  function pickSuggestion(t: HubMedia) {
    setSuggest([])
    setNets([t])
    setNet(true)
    setTab('search')
    setAlbumTitle('Интернет: ' + t.artist + ' — ' + t.title)
  }

  async function searchNet() {
    const q = query.trim()
    if (!q) {
      setNet(true)
      setTab('search')
      setAlbumTitle('Интернет')
      setNote('Введи название — ищу в каталоге (Deezer, Яндекс) и на YouTube')
      return
    }
    setSuggest([])
    setNet(true)
    setTab('search')
    setAlbumTitle('Интернет: ' + q)
    setNote('ищу в каталоге…')
    try {
      const fast = await hubSearch(q)
      setNets(rankNet(fast, q))
      setNote('каталог ' + fast.length + ' — подтягиваю youtube…')
      const slow = await hubSearchYT(q)
      const merged = rankNet([...fast, ...slow.filter((x) => !fast.some((y) => y.id === x.id))], q)
      setNets(merged)
      setNote(merged.length
        ? 'каталог ' + fast.length + ' · youtube ' + slow.length + ' · всего ' + merged.length + ' — похожие по названию сверху'
        : 'Ничего не нашлось. Попробуй короче или латиницей (например «mango», а не «манго фанк»).')
    } catch (e) { setNote(String(e)) }
  }

  async function obSearch() {
    const q = obQ.trim()
    if (!q) return
    setObSuggest([])
    setNote('ищу…')
    try {
      const [fast, slow] = await Promise.all([hubSearch(q), hubSearchYT(q)])
      setObRes(rankNet([...fast, ...slow.filter((x) => !fast.some((y) => y.id === x.id))], q))
      setNote('найдено: каталог ' + fast.length + ', youtube ' + slow.length)
    } catch (e) { setNote(String(e)) }
  }

  async function downloadJob(item: HubMedia, onDone?: () => void) {
    setBusy(item.id)
    try {
      const jobId = await hubDownload(item)
      const timer = window.setInterval(async () => {
        try {
          const jobs = await hubJobs()
          const j = jobs.find((x) => x.id === jobId)
          if (!j) return
          setDlPct((m) => ({ ...m, [item.id]: j.progress ?? (j.status === 'done' ? 100 : 0) }))
          if (j.status === 'done' || j.status === 'error') {
            window.clearInterval(timer)
            setBusy('')
            if (j.status === 'done') {
              const full = await getAllSongs().catch(() => [] as Song[])
              setLib(full.length ? full : await allSongs(500))
              onDone?.()
            } else setNote(j.log)
          }
        } catch { window.clearInterval(timer); setBusy('') }
      }, 1500)
    } catch (e) {
      setNote(String(e))
      setBusy('')
    }
  }

  async function playlistFromAlbum(a: Album) {
    try {
      const tracks = await albumTracks(a.id)
      if (!tracks.length) { setNote('В альбоме нет треков'); return }
      const name = a.name + (a.artist && a.artist !== a.name ? ' · ' + a.artist : '')
      await createPlaylist(name)
      const pls = await playlists()
      const pl = pls.find((x) => x.name === name)
      if (pl) for (const t of tracks) { try { await addToPlaylist(pl.id, t.id) } catch { /* skip */ } }
      setList(await playlists())
      setNote('Плейлист создан: ' + name)
    } catch (e) { setNote(String(e)) }
  }

  async function newPlaylist() {
    const name = window.prompt('Название плейлиста')
    if (!name) return
    try { await createPlaylist(name); setList(await playlists()) } catch (e) { setNote(String(e)) }
  }

  async function addTo(pl: Playlist, song: Song) {
    try {
      await addToPlaylist(pl.id, song.id)
      setNote(song.title + ' → ' + pl.name)
      window.setTimeout(() => setNote(''), 2500)
    } catch (e) { setNote(String(e)) }
  }

  async function toggleStar(song: Song) {
    const next = !starred[song.id]
    setStarred((m) => ({ ...m, [song.id]: next }))
    try {
      await setStar(song.id, next)
      setNote(next ? 'В избранном: ' + song.title : 'Убрано из избранного')
    } catch (e) {
      setStarred((m) => ({ ...m, [song.id]: !next }))
      setNote(String(e))
    }
  }

  async function importToPlaylist(files: FileList, playlistId: string) {
    const target = list.find((x) => x.id === playlistId)
    if (!target) return
    const AUDIO_RE = /\.(mp3|flac|m4a|aac|ogg|opus|wav|aiff|alac|wma)$/i
    const audioFiles = Array.from(files).filter((f) => /^audio\//.test(f.type) || AUDIO_RE.test(f.name))
    const skipped = files.length - audioFiles.length
    if (!audioFiles.length) { setNote('Это не аудио: нужны mp3, flac, m4a, aac, ogg, opus, wav'); return }
    setNote('загружаю ' + audioFiles.length + ' файлов в библиотеку…' + (skipped ? ' (пропущено ' + skipped + ')' : ''))
    for (const file of audioFiles) {
      const dataUrl = await new Promise<string>((resolve) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.readAsDataURL(file)
      })
      try { await saveAudioFile(file.name, dataUrl) } catch { /* пропуск */ }
    }
    await nd('startScan')
    window.setTimeout(async () => {
      const fresh = await allSongs(400)
      setLib(fresh)
      let added = 0
      for (const file of audioFiles) {
        const base = file.name.replace(/\.[^.]+$/, '').toLowerCase()
        const hit = fresh.find((s) => (s.title || '').toLowerCase().includes(base) || base.includes((s.title || '').toLowerCase()))
        if (hit) {
          try { await addToPlaylist(target.id, hit.id); added++ } catch { /* skip */ }
        }
      }
      setSongs(await playlistSongs(target.id))
      setList(await playlists())
      setNote('Добавлено в плейлист: ' + added)
    }, 4000)
  }

  async function startYmLogin() {
    const r = await ymLogin()
    if (r.already) { setYmAuthed(true); setNote('Яндекс уже подключён'); return }
    if (r.error) { setNote(r.error); return }
    setYmCode(r.code || '')
    setYmUrl(r.url || 'https://ya.ru/device')
  }

  async function runYmImport() {
    const link = ymLink.trim()
    if (!link) return
    const r = await ymImport(link, Number(ymLimit) || 0)
    if (r.error) { setNote(r.error); return }
    setYmJob(r.jobId || '')
    setNote('Импорт: ' + (r.title || '') + ', треков ' + (r.count ?? 0))
  }

  async function removePlaylist(p: Playlist) {
    try {
      await deletePlaylist(p.id)
      setList(await playlists())
      if (plOpen?.id === p.id) { setPlOpen(null); setSongs([]) }
      setNote('Плейлист удалён: ' + p.name)
    } catch (e) { setNote(String(e)) }
  }

  async function renamePl(p: Playlist) {
    const name = window.prompt('Новое название', p.name)
    if (!name) return
    try {
      await renamePlaylist(p.id, name)
      setList(await playlists())
      if (plOpen?.id === p.id) setPlOpen({ ...p, name })
    } catch (e) { setNote(String(e)) }
  }

  function togglePin(p: Playlist) {
    setPinned((m) => (m.includes(p.id) ? m.filter((x) => x !== p.id) : [...m, p.id]))
  }

  function blockSong(s: Song) {
    setBlocked((b) => ({ ...b, songs: [...new Set([...b.songs, s.id])] }))
    setNote('Трек заблокирован: ' + s.title)
  }

  function blockArtist(s: Song) {
    setBlocked((b) => ({ ...b, artists: [...new Set([...b.artists, (s.artist || '').toLowerCase()])] }))
    setNote('Артист заблокирован: ' + s.artist)
  }

  function unblock(s: Song) {
    setBlocked((b) => ({
      songs: b.songs.filter((x) => x !== s.id),
      artists: b.artists.filter((x) => x !== (s.artist || '').toLowerCase()),
    }))
    setNote('Разблокировано: ' + s.title)
  }

  function togglePreview(item: HubMedia) {
    const el = previewRef.current
    if (!item.preview) {
      setNote('У этого результата нет 30-секундного превью — только скачивание')
      return
    }
    if (!el) return
    if (previewId === item.id) {
      el.pause()
      setPreviewId('')
      return
    }
    try {
      audio.current?.pause()
      setPlaying(false)
      el.pause()
      el.src = item.preview
      el.load()
      el.volume = 0.9
      void el.play()
      setPreviewId(item.id)
    } catch {
      setNote('Не удалось включить превью')
    }
  }

  async function openLyrics() {
    if (!current) return
    setLyricsOpen(true)
    setLyrics(null)
    setLyrLines([])
    setLyrActive(-1)
    const l = await getLyrics(current.artist || '', current.title, current.duration)
    const synced = l?.synced || ''
    if (synced) {
      const parsed: { t: number; text: string }[] = []
      for (const raw of synced.split(String.fromCharCode(10))) {
        const matches = raw.match(/\[(\d+):(\d+(?:\.\d+)?)\]/g)
        if (!matches) continue
        const text = raw.replace(/\[[^\]]*\]/g, '').trim()
        if (!text) continue
        for (const m of matches) {
          const mm = m.match(/\[(\d+):(\d+(?:\.\d+)?)\]/)
          if (!mm) continue
          parsed.push({ t: Number(mm[1]) * 60 + Number(mm[2]), text })
        }
      }
      parsed.sort((a, b) => a.t - b.t)
      if (parsed.length) {
        setLyrLines(parsed)
        return
      }
    }
    setLyrics(l?.plain || 'Текст не найден для этого трека')
  }

  useEffect(() => {
    const noMenu = (e: MouseEvent) => e.preventDefault()
    window.addEventListener('contextmenu', noMenu)
    return () => window.removeEventListener('contextmenu', noMenu)
  }, [])

  function closeMenus() {
    setCtx(null)
    setAlCtx(null)
    setPlCtx(null)
  }

  useEffect(() => {
    window.addEventListener('click', closeMenus)
    window.addEventListener('scroll', closeMenus, true)
    window.addEventListener('blur', closeMenus)
    return () => {
      window.removeEventListener('click', closeMenus)
      window.removeEventListener('scroll', closeMenus, true)
      window.removeEventListener('blur', closeMenus)
    }
  }, [])

  function pickPlaylistCover(id: string) {
    setCoverTarget(id)
    fileRef.current?.click()
  }

  function onCoverFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file || !coverTarget) return
    if (!/^image\//.test(file.type) && !/\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(file.name)) {
      setNote('Для обложки нужна картинка: jpg, png, webp или gif')
      e.target.value = ''
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      const img = new Image()
      img.onload = () => {
        const size = 400
        const canvas = document.createElement('canvas')
        canvas.width = size
        canvas.height = size
        const g = canvas.getContext('2d')
        if (!g) return
        const side = Math.min(img.width, img.height)
        g.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size)
        const url = canvas.toDataURL('image/jpeg', 0.86)
        setPlCovers((m) => ({ ...m, [coverTarget]: url }))
        setNote('Обложка плейлиста обновлена')
      }
      img.src = String(reader.result)
    }
    reader.readAsDataURL(file)
    e.target.value = ''
  }

  function queueNext(song: Song) {
    setQueue((q) => {
      const copy = q.filter((x) => x.id !== song.id)
      const at = copy.findIndex((x) => x.id === queue[idx]?.id)
      copy.splice(at >= 0 ? at + 1 : 0, 0, song)
      return copy
    })
    setNote('Играет следующим: ' + song.title)
  }

  function queueLast(song: Song) {
    setQueue((q) => [...q.filter((x) => x.id !== song.id), song])
    setNote('В конец очереди: ' + song.title)
  }

  function waveByTrack(song: Song) {
    const base = feats[featureKey(song.artist, song.title)]
    const pool = lib.filter((s) => s.id !== song.id && !isBlocked(s))
    if (!base) {
      setQueue([song, ...shuffle(pool)])
      setIdx(0)
      setPlaying(true)
      return
    }
    const v0 = normVec(base.v)
    const ordered = pool
      .filter((s) => feats[featureKey(s.artist, s.title)])
      .map((s) => ({ s, d: dist(normVec(feats[featureKey(s.artist, s.title)].v), v0) }))
      .sort((a, b) => a.d - b.d)
      .map((x) => x.s)
    setQueue([song, ...ordered])
    setIdx(0)
    setPlaying(true)
    setNote('Волна по треку: ' + song.title)
  }

  let washHue = 18
  if (current) {
    let hh = 0
    for (let i = 0; i < (current.title || '').length; i++) hh = (hh * 31 + (current.title || '').charCodeAt(i)) % 360
    washHue = hh
  }

  const showOnboarding = online === true && empty && !obSkip

  return (
    <div className="app" style={{ ['--wash' as any]: washHue }}>
      <aside className="sidebar">
        <div className="brand"><img className="brand-logo" src="/logo.png" alt="" /><div className="brand-name">Mango</div></div>
        <nav className="nav">
          {NAV.map((n) => (
            <button key={n.id} className={'nav-item' + (tab === n.id ? ' active' : '')} onClick={() => { setTab(n.id); setSongs([]); setArtists([]); setAlbumTitle(''); setPlOpen(null); closeMenus() }}>
              <span className="nav-ico">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d={NAV_ICONS[n.id]} /></svg>
              </span>
              {n.label}
            </button>
          ))}
        </nav>
        <div className="side-label">Сервер</div>
        <div className="nav">
          <div className="nav-item">
            <span className="status-dot" style={{ background: online ? '#5bd07a' : online === false ? '#e0554a' : '#4a4b51' }} />
            {online === null ? 'проверяю…' : online ? 'Navidrome · онлайн' : 'Navidrome · offline'}
          </div>
          <div className="nav-item">
            <span className="status-dot" style={{ background: hubOk ? '#5bd07a' : hubOk === false ? '#e0554a' : '#4a4b51' }} />
            {hubOk === null ? 'проверяю…' : hubOk ? 'Hub · онлайн' : 'Hub · offline'}
          </div>
        </div>
        <div className="side-bottom">
          <div className="user-chip"><div className="user-avatar">B</div><div><div className="user-name">Bkmz</div><div className="user-role">свой сервер</div></div></div>
        </div>
      </aside>

      <main className="main">
        <div className="topbar">
          <div className="search" onMouseLeave={() => setSuggest([])}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#6c6d74" strokeWidth="2"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <input
              placeholder="Трек, исполнитель, альбом…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onBlur={() => window.setTimeout(() => setSuggest([]), 180)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); runSearch() }
                if (e.key === 'Escape') setSuggest([])
              }}
              onFocus={async () => {
                const qf = query.trim()
                if (qf.length >= 2 && !suggest.length) setSuggest((await hubSuggest(qf)).slice(0, 10))
              }}
            />
            {suggest.length > 0 && (
              <div className="suggest">
                {suggest.map((t) => (
                  <button key={t.id} className="suggest-row" onClick={() => pickSuggestion(t)}>
                    <div className="cover mini" style={t.cover ? { backgroundImage: 'url(' + t.cover + ')', backgroundSize: 'cover' } : undefined} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="suggest-title">{t.title}</div>
                      <div className="suggest-artist">{t.artist}{t.source ? ' · ' + t.source : ''}</div>
                    </div>
                    <span className="suggest-dur">{fmt(t.duration)}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <button className="btn-ghost" onClick={() => setTab('import')}>Импорт</button>
        </div>

        <div className="scroll">
          {online === false && <div className="banner warn">Сервер не отвечает — перезапусти Mango Music.</div>}
          {note && <div className="banner">{note}</div>}

          {tab === 'home' && (
            <>
              <section className="hero">
                {current && (
                  <div className="hero-bg" style={{ backgroundImage: 'url(' + (current.coverArt ? coverUrl(current.coverArt) : (covers[featureKey(current.artist, current.title)] || '')) + ')' }} />
                )}
                <div className="hero-content">
                  <div className="hero-kicker">персональный поток</div>
                  <h1 className="hero-title">Моя волна</h1>
                  <p className="hero-sub">{empty ? 'Библиотека пуста: добавь музыку через «Поиск → В интернете».' : 'Подбор из твоей библиотеки, без заблокированного.'}</p>
                  <div className="hero-modes">
                    <button className="mode-chip on" onClick={() => buildWave('taste')}>По вкусу</button>
                    <button className="mode-chip" onClick={() => buildWave('discovery')}>Неизвестное</button>
                  </div>
                </div>
                <div className="hero-actions">
                  <button className="btn-play" onClick={() => buildWave('taste')}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
                    Включить
                  </button>
                  <button className="btn-ghost" onClick={() => { setQueue(shuffle(queue)); setIdx(0); setPlaying(true) }}>Встряхнуть</button>
                </div>
              </section>

              {CAT_GROUPS.map((g) => {
                const open = !!openGroups[g.title]
                return (
                  <div key={g.title} className="cat-group">
                    <button className="cat-group-head" onClick={() => setOpenGroups((m) => ({ ...m, [g.title]: !open }))}>
                      <span className={'cat-arrow' + (open ? ' open' : '')}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="m9 6 6 6-6 6" /></svg>
                      </span>
                      <span className="section-title">{g.title}</span>
                      <span className="section-more">{g.items.length}</span>
                    </button>
                    {open && <CatRow items={g.items} onPick={runCategory} />}
                  </div>
                )
              })}

              {activeCat && (
                <div className="cat-active">
                  <span className="cat-active-label">Играет категория</span>
                  <span className="cat-active-name">{activeCat}</span>
                  <button className="cat-active-close" title="Убрать и вернуть мою волну" onClick={clearCategory}>✕</button>
                </div>
              )}

              <div className="section-head"><div className="section-title">Плейлисты</div><button className="btn-ghost" onClick={newPlaylist}>Создать</button></div>
              <div className="grid">
                {list.map((p) => (
                  <button key={p.id} className="card" onClick={() => openPlaylist(p)}>
                    <div className="card-art" style={(plCovers[p.id] || autoCovers[p.id]) ? { backgroundImage: 'url(' + (plCovers[p.id] || autoCovers[p.id]) + ')' } : undefined} />
                    <div className="card-name">{p.name}</div>
                    <div className="card-sub">{p.songCount ?? 0} треков</div>
                  </button>
                ))}
                {!list.length && <div className="muted">Плейлистов пока нет — создай и добавляй треки кнопкой «+».</div>}
              </div>

              <div className="section-head"><div className="section-title">Свежее в библиотеке</div><div className="section-more">{lib.length} треков</div></div>
              <TrackTable songs={lib.slice(0, 5)} onPlay={playFrom} withCover playlists={list} onAdd={addTo} blocked={blocked} onUnblock={unblock} covers={covers} onCtx={(s, e) => { setAlCtx(null); setPlCtx(null); setCtx({ song: s, x: e.clientX, y: e.clientY }) }} starred={starred} onStar={toggleStar} currentId={current?.id} />
            </>
          )}

          {tab === 'search' && (
            <>
              <div className="section-head">
                <div className="section-title">{albumTitle || 'Поиск'}</div>
                <div className="search-modes">
                  <span className="section-more">{net ? nets.length + ' в каталоге' : songs.length + ' в библиотеке'}</span>
                  <button className={'mode-chip' + (!net ? ' on' : '')} onClick={doSearch}>В библиотеке</button>
                  <button className={'mode-chip' + (net ? ' on' : '')} onClick={searchNet}>В интернете</button>
                </div>
              </div>
              {net ? (
                <div>
                  {nets.map((t) => (
                    <div key={t.id} className="net-row">
                      <div className="cover" style={t.cover ? { backgroundImage: 'url(' + t.cover + ')', backgroundSize: 'cover' } : undefined} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="track-title">{t.title}</div>
                        <div className="track-artist">{t.artist}{t.album ? ' · ' + t.album : ''}{t.source ? ' · ' + t.source : ''}</div>
                      </div>

                      <button className="ctl" title="Послушать 30 секунд" onClick={() => togglePreview(t)}>
                        {previewId === t.id
                          ? <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M7 5h3v14H7zm7 0h3v14h-3z" /></svg>
                          : <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>}
                      </button>
                      {typeof t.match === 'number' && <span className="match-badge" title="Насколько название похоже на запрос">{t.match}%</span>}
                      <div className="track-dur">{fmt(t.duration)}</div>
                      <button className="btn-ghost" disabled={busy === t.id} onClick={() => downloadJob(t)}>
                        {busy === t.id ? 'качаю ' + (dlPct[t.id] ?? 0) + '%' : 'Скачать'}
                      </button>
                    </div>
                  ))}
                  {!nets.length && <div className="muted">Введи название сверху и нажми Enter — ищем в каталоге и YouTube.</div>}
                </div>
              ) : (
                <>
                  {artists.length > 0 && (
                    <div className="artist-chips">
                      {artists.map((a) => (
                        <button key={a.id} className="artist-chip" onClick={() => searchByArtist(a.name)}>{a.name}</button>
                      ))}
                    </div>
                  )}
                  {songs.length
                    ? <TrackTable songs={songs} onPlay={playFrom} withCover playlists={list} onAdd={addTo} blocked={blocked} onUnblock={unblock} covers={covers} onCtx={(s, e) => { setAlCtx(null); setPlCtx(null); setCtx({ song: s, x: e.clientX, y: e.clientY }) }} starred={starred} onStar={toggleStar} currentId={current?.id} />
                    : <div className="muted">Введи название и нажми Enter: ищем по всей библиотеке, похожие по названию — сверху. Или переключи на «В интернете».</div>}
                </>
              )}
            </>
          )}

          {tab === 'library' && (
            <>
              <div className="section-head"><div className="section-title">{albumTitle || 'Альбомы'}</div><div className="section-more">{albums.length}</div></div>
              {songs.length
                ? <TrackTable songs={songs} onPlay={playFrom} withCover playlists={list} onAdd={addTo} blocked={blocked} onUnblock={unblock} covers={covers} onCtx={(s2, e) => { setAlCtx(null); setPlCtx(null); setCtx({ song: s2, x: e.clientX, y: e.clientY }) }} starred={starred} onStar={toggleStar} currentId={current?.id} />
                : (
                  <div className="grid">
                    {albums.map((a) => (
                      <button
                        key={a.id}
                        className="card"
                        onClick={() => openAlbum(a)}
                        onContextMenu={(e) => { e.preventDefault(); setCtx(null); setPlCtx(null); setAlCtx({ a, x: e.clientX, y: e.clientY }) }}
                      >
                        <div className="card-art" style={a.coverArt ? { backgroundImage: 'url(' + coverUrl(a.coverArt) + ')' } : (() => {
                          let h = 0
                          for (let i = 0; i < a.name.length; i++) h = (h * 31 + a.name.charCodeAt(i)) % 360
                          return { background: 'linear-gradient(140deg, hsl(' + h + ' 48% 30%), hsl(' + ((h + 46) % 360) + ' 42% 16%))' }
                        })()} />
                        <div className="card-name">{a.name}</div>
                        <div className="card-sub">{a.artist && a.artist !== a.name ? a.artist : (a.songCount ? a.songCount + ' треков' : '')}</div>
                      </button>
                    ))}
                  </div>
                )}

              <div className="section-head" style={{ marginTop: 26 }}><div className="section-title">Все треки</div><div className="section-more">{lib.length}</div></div>
              <TrackTable songs={lib} onPlay={playFrom} withCover playlists={list} onAdd={addTo} blocked={blocked} onUnblock={unblock} covers={covers} onCtx={(s2, e) => { setAlCtx(null); setPlCtx(null); setCtx({ song: s2, x: e.clientX, y: e.clientY }) }} starred={starred} onStar={toggleStar} currentId={current?.id} />
            </>
          )}

          {tab === 'playlists' && (
            <>
              {plOpen ? (
                <>
                  <section className="pl-hero">
                    <button className="pl-cover-single" onClick={() => pickPlaylistCover(plOpen.id)} title="Нажми, чтобы поставить свою обложку">
                      {(plCovers[plOpen.id] || autoCovers[plOpen.id])
                        ? <img src={plCovers[plOpen.id] || autoCovers[plOpen.id]} alt="" />
                        : <span className="pl-cover-hint">+ обложка</span>}
                    </button>
                    <div className="pl-info">
                      <div className="pl-kicker">плейлист</div>
                      <h1 className="pl-title">{plOpen.name}</h1>
                      <div className="pl-meta">{songs.length} треков · {fmt(songs.reduce((a, s) => a + (s.duration || 0), 0))}</div>
                      <div className="pl-actions">
                        <button className="btn-play" onClick={() => songs.length && playFrom(songs, 0)}>
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
                          Слушать
                        </button>
                        <button className="btn-ghost" onClick={() => { setPlOpen(null); setSongs([]); setPlQuery('') }}>← Все плейлисты</button>
                        <button className="btn-ghost" onClick={() => {
                          const local = new Set(lib.map((s) => s.id))
                          const missing = songs.filter((s) => !local.has(s.id))
                          setNote(missing.length ? 'Не на устройстве: ' + missing.length : 'Все ' + songs.length + ' треков уже на устройстве')
                        }}>Скачать все</button>
                        {plOpen.id !== '__starred' && (
                          <button className="btn-ghost" onClick={() => { setImportTarget(plOpen.id); audioInputRef.current?.click() }}>Импорт с ПК</button>
                        )}
                      </div>
                    </div>
                  </section>
                  <div className="pl-search">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#6c6d74" strokeWidth="2"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
                    <input placeholder="Поиск трека в плейлисте" value={plQuery} onChange={(e) => setPlQuery(e.target.value)} />
                  </div>
                  {songs.length
                    ? <TrackTable
                        songs={songs.filter((s) => !plQuery.trim() || ((s.title || '') + ' ' + (s.artist || '')).toLowerCase().includes(plQuery.trim().toLowerCase()))}
                        onPlay={playFrom}
                        withCover
                        playlists={list}
                        onAdd={addTo}
                        blocked={blocked}
                        onUnblock={unblock}
                        covers={covers}
                        onCtx={(s, e) => { setAlCtx(null); setPlCtx(null); setCtx({ song: s, x: e.clientX, y: e.clientY }) }} starred={starred} onStar={toggleStar} currentId={current?.id}
                      />
                    : <div className="empty"><div className="empty-title">В плейлисте пусто</div><div className="empty-text">Добавляй треки кнопкой «+» в «Импорте» или «Библиотеке» — и выбери этот плейлист.</div></div>}
                </>
              ) : (
                <>
                  <div className="section-head"><div className="section-title">Плейлисты</div><button className="btn-ghost" onClick={newPlaylist}>Создать</button></div>
                  <div className="grid">
                    <button className="card" onClick={async () => {
                      setPlOpen({ id: '__starred', name: 'Понравилось' })
                      setAlbumTitle('Понравилось')
                      try { setSongs(await getStarred()) } catch (e) { setNote(String(e)) }
                    }}>
                      <div className="card-art" style={{ background: 'linear-gradient(140deg, #4a1f2c, #17181c)', display: 'grid', placeItems: 'center' }}>
                        <svg width="34" height="34" viewBox="0 0 24 24" fill="#ff6a3d"><path d="M12 20s-7-4.6-7-9.3A3.9 3.9 0 0 1 12 8a3.9 3.9 0 0 1 7 2.7C19 15.4 12 20 12 20z" /></svg>
                      </div>
                      <div className="card-name">Понравилось</div>
                      <div className="card-sub">{Object.values(starred).filter(Boolean).length} треков</div>
                    </button>
                    {[...list].sort((a, b) => (pinned.includes(b.id) ? 1 : 0) - (pinned.includes(a.id) ? 1 : 0)).map((p) => (
                      <button
                        key={p.id}
                        className="card"
                        onClick={() => openPlaylist(p)}
                        onContextMenu={(e) => { e.preventDefault(); setCtx(null); setAlCtx(null); setPlCtx({ p, x: e.clientX, y: e.clientY }) }}
                      >
                        <div className="card-art" style={(plCovers[p.id] || autoCovers[p.id]) ? { backgroundImage: 'url(' + (plCovers[p.id] || autoCovers[p.id]) + ')' } : undefined}>
                          {pinned.includes(p.id) && <span className="pin-badge" title="Закреплён">📌</span>}
                        </div>
                        <div className="card-name">{p.name}</div>
                        <div className="card-sub">{p.songCount ?? 0} треков</div>
                      </button>
                    ))}
                    {!list.length && <div className="muted">Ещё нет плейлистов.</div>}
                  </div>
                </>
              )}
            </>
          )}

          {tab === 'import' && (
            <>
              <div className="section-head"><div className="section-title">Импорт из Яндекс.Музыки</div><div className="section-more">{ymAuthed ? 'подключён' : 'нужен вход'}</div></div>

              {!ymAuthed ? (
                <div className="import-card">
                  <div className="muted">Войди по коду — один раз. Откроется страница Яндекса, введи код и подтверди.</div>
                  <div className="import-row">
                    <button className="btn-play" onClick={startYmLogin}>Получить код</button>
                    {ymCode && <span className="import-code">{ymCode}</span>}
                    {ymUrl && <span className="muted">{ymUrl}</span>}
                  </div>
                </div>
              ) : (
                <div className="import-card">
                  <div className="muted">Вставь ссылку на свой плейлист: music.yandex.ru/users/…/playlists/…</div>
                  <div className="import-row">
                    <input className="import-input" value={ymLink} onChange={(e) => setYmLink(e.target.value)} placeholder="https://music.yandex.ru/users/.../playlists/1001" />
                    <label className="import-limit-box">
                      <span>скачать первые</span>
                      <input className="import-limit" value={ymLimit} onChange={(e) => setYmLimit(e.target.value.replace(/[^0-9]/g, ''))} placeholder="все" />
                      <span>треков</span>
                    </label>
                    <button className="btn-play" onClick={runYmImport} disabled={!!ymJob}>{ymJob ? 'импортирую…' : 'Импортировать'}</button>
                  </div>
                  {ymLog && <div className="muted">{ymLog}</div>}
                </div>
              )}

              <div className="section-head" style={{ marginTop: 22 }}><div className="section-title">Скачанные треки</div><div className="section-more">{lib.length}</div></div>
              <div className="muted" style={{ marginBottom: 12 }}>Добавляй в плейлисты кнопкой «+». Новое качается через «Поиск → В интернете».</div>
              <TrackTable songs={lib} onPlay={playFrom} withCover playlists={list} onAdd={addTo} blocked={blocked} onUnblock={unblock} covers={covers} onCtx={(s, e) => { setAlCtx(null); setPlCtx(null); setCtx({ song: s, x: e.clientX, y: e.clientY }) }} starred={starred} onStar={toggleStar} currentId={current?.id} />
            </>
          )}
        </div>
      </main>

      <footer className="player">
        <div className="now" title="двойной клик — заблокировать трек" onDoubleClick={() => current && blockSong(current)}>
          <div className="card-art mini" style={current?.coverArt ? { backgroundImage: 'url(' + coverUrl(current.coverArt) + ')' } : current ? { backgroundImage: 'url(' + (covers[featureKey(current.artist, current.title)] || '') + ')' } : undefined} />
          <div style={{ minWidth: 0 }}>
            <div className="now-title">{current?.title ?? 'ничего не играет'}</div>
            <div className="now-artist">{current?.artist ?? '—'}</div>
          </div>
          {current && (
            <button className="ctl" title="Не нравится артист" onClick={() => blockArtist(current)}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="9" /><path d="M6 6l12 12" /></svg>
            </button>
          )}
          {current && (
            <button className="ctl" title="Текст песни" onClick={openLyrics}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 6h16M4 11h12M4 16h8" /></svg>
            </button>
          )}
        </div>

        <div className="player-center">
          <div className="controls">
            <button className="ctl" onClick={() => setRepeat(repeat === 'off' ? 'all' : repeat === 'all' ? 'one' : 'off')} title={'Повтор: ' + repeat}>
              {repeat === 'one'
                ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17 2l4 4-4 4" /><path d="M3 11V9a4 4 0 014-4h14" /><path d="M7 22l-4-4 4-4" /><path d="M21 13v2a4 4 0 01-4 4H3" /></svg>
                : <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" opacity={repeat === 'all' ? 1 : 0.45}><path d="M17 2l4 4-4 4" /><path d="M3 11V9a4 4 0 014-4h14" /><path d="M7 22l-4-4 4-4" /><path d="M21 13v2a4 4 0 01-4 4H3" /></svg>}
            </button>
            <button className="ctl" onClick={prev} title="Предыдущий"><svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><path d="M6 6h2v12H6zM20 6v12l-8.5-6z" /></svg></button>
            <button className="ctl play" onClick={() => setPlaying((p) => !p)}>
              {playing
                ? <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M7 5h3v14H7zm7 0h3v14h-3z" /></svg>
                : <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>}
            </button>
            <button className="ctl" onClick={next}><svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><path d="M16 6h2v12h-2zM6 18l8.5-6L6 6z" /></svg></button>
          </div>
          <div className="progress">
            <div className="bar seekable" onClick={seek} title="Перемотать">
              <i style={{ width: dur ? (pos / dur) * 100 + '%' : '0%' }} />
            </div>
            <div className="times"><span>{fmt(pos)}</span><span>{fmt(dur || current?.duration)}</span></div>
          </div>
        </div>

        <div className="player-right">
          <button className={'ctl' + (eqOpen ? ' active' : '')} title="Эквалайзер" onClick={() => setEqOpen((v) => !v)}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 20V10M10 20V4M16 20v-7M22 20V8" /></svg>
          </button>
          <div className="volume">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M11 5 6 9H3v6h3l5 4V5z" /><path d="M16 9a4 4 0 0 1 0 6" /></svg>
            <input type="range" min={0} max={1} step={0.01} value={volume} onChange={(e) => setVolume(Number(e.target.value))} />
          </div>
          <span className="q-count">{queue.length ? idx + 1 + '/' + queue.length : '—'}</span>
        </div>

        <audio ref={previewRef} onEnded={() => setPreviewId('')} />
        <audio ref={audio} crossOrigin="anonymous" onTimeUpdate={(e) => setPos(e.currentTarget.currentTime)} onLoadedMetadata={(e) => setDur(e.currentTarget.duration)} onEnded={next} />
      </footer>

      {eqOpen && (
        <div className="eq-panel">
          <div className="eq-head">
            <span>Настройки звука</span>
            <div className="eq-switch" onClick={() => setEqOn((v) => !v)} role="switch" aria-checked={eqOn}>
              <i className={eqOn ? 'on' : ''} />
            </div>
          </div>
          <div className="eq-scale"><span>12 dB</span><span>0 dB</span><span>-12 dB</span></div>
          <div className="eq-bands">
            {EQ_BANDS.map((f, i) => (
              <div key={f} className="eq-band">
                <div className="eq-track">
                  <span className="eq-zero" />
                  <input type="range" min={-12} max={12} step={1} value={eq[i]} onChange={(e) => { const v = [...eq]; v[i] = Number(e.target.value); setEq(v) }} />
                </div>
                <span className="eq-freq">{f >= 1000 ? f / 1000 + 'k' : f}</span>
                <b>{eq[i] > 0 ? '+' + eq[i] : eq[i]}</b>
              </div>
            ))}
          </div>
          <div className="eq-presets">
            {Object.keys(EQ_PRESETS).map((p) => (
              <button key={p} className={'mode-chip' + (JSON.stringify(eq) === JSON.stringify(EQ_PRESETS[p]) ? ' on' : '')} onClick={() => setEq(EQ_PRESETS[p])}>{p}</button>
            ))}
          </div>
          <button className="btn-ghost eq-reset" onClick={() => setEq([0, 0, 0, 0, 0])}>Сбросить</button>
        </div>
      )}

      {lyricsOpen && (
        <div className="lyrics-panel">
          <div className="eq-head">
            <span>Текст · {current?.title}</span>
            <button className="btn-ghost" onClick={() => setLyricsOpen(false)}>закрыть</button>
          </div>
          <div className="lyrics-body" ref={lyrRef}>
            {lyrLines.length
              ? lyrLines.map((l, i) => (
                  <div key={i} data-on={i === lyrActive ? '1' : '0'} className={'lyr-line' + (i === lyrActive ? ' on' : '')}>
                    {l.text}
                  </div>
                ))
              : <div className="lyr-line on">{lyrics ?? 'ищу текст…'}</div>}
          </div>
        </div>
      )}

      {showOnboarding && (
        <div className="onboard">
          <div className="onboard-card">
            <div className="onboard-kicker">первый запуск</div>
            <h2>Добавь 5 песен — настроим вкус</h2>
            <p className="onboard-sub">На них посчитаются звуковые векторы, и «Моя волна» начнёт подбирать по звучанию, а не случайно. Ищи что угодно — качаем из интернета.</p>
            <div className="onboard-search">
              <div style={{ flex: 1, position: 'relative' }}>
                <input
                  value={obQ}
                  onChange={(e) => setObQ(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { if (obSuggest.length) { setObRes(obSuggest); setObSuggest([]) } else obSearch() } }}
                  placeholder="Например: Кино — Группа крови"
                  style={{ width: '100%' }}
                />
                {obSuggest.length > 0 && (
                  <div className="suggest">
                    {obSuggest.map((t) => (
                      <button key={t.id} className="suggest-row" onClick={() => { setObRes([t]); setObSuggest([]) }}>
                        <div className="cover mini" style={t.cover ? { backgroundImage: 'url(' + t.cover + ')', backgroundSize: 'cover' } : undefined} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div className="suggest-title">{t.title}</div>
                          <div className="suggest-artist">{t.artist}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <button className="btn-play" onClick={obSearch}>Найти</button>
            </div>
            <div className="onboard-progress">{obDone} из 5 добавлено</div>
            <div className="onboard-results">
              {obRes.map((t) => (
                <div key={t.id} className="net-row">
                  <div className="cover" style={t.cover ? { backgroundImage: 'url(' + t.cover + ')', backgroundSize: 'cover' } : undefined} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="track-title">{t.title}</div>
                    <div className="track-artist">{t.artist}{t.source ? ' · ' + t.source : ''}</div>
                  </div>
                  {!t.preview && <span className="no-preview">без превью</span>}
                  <button className="ctl" title="Послушать" onClick={() => togglePreview(t)}>
                    {previewId === t.id
                      ? <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M7 5h3v14H7zm7 0h3v14h-3z" /></svg>
                      : <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>}
                  </button>
                  <button className="btn-ghost" disabled={obBusy === t.id} onClick={() => { setObBusy(t.id); downloadJob(t, () => { setObDone((n) => n + 1); setObBusy('') }) }}>
                    {obBusy === t.id ? 'качаю ' + (dlPct[t.id] ?? 0) + '%' : 'Добавить'}
                  </button>
                </div>
              ))}
            </div>
            <button className="btn-ghost onboard-skip" onClick={() => setObSkip(true)}>Пропустить, я сам</button>
          </div>
        </div>
      )}

      <input ref={fileRef} type="file" accept="image/*,.jpg,.jpeg,.png,.webp,.gif,image/jpeg,image/png,image/webp,image/gif" style={{ display: 'none' }} onChange={onCoverFile} />
      <input
        ref={audioInputRef}
        type="file"
        accept="audio/*,.mp3,.flac,.m4a,.aac,.ogg,.opus,.wav,audio/mpeg,audio/flac,audio/mp4,audio/x-m4a,audio/aac,audio/ogg,audio/wav"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => { if (e.target.files && e.target.files.length && importTarget) importToPlaylist(e.target.files, importTarget); e.target.value = '' }}
      />

      {alCtx && (
        <div className="ctx-menu" style={{ left: alCtx.x, top: alCtx.y }} onClick={(e) => e.stopPropagation()}>
          <button onClick={() => { openAlbum(alCtx.a); setAlCtx(null) }}><span className="ctx-ico"><svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg></span>Открыть альбом</button>
          <button onClick={() => { playlistFromAlbum(alCtx.a); setAlCtx(null) }}><span className="ctx-ico"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M4 7h11M4 12h11M4 17h7M18 13v6M15 16h6" /></svg></span>Создать плейлист из альбома</button>
        </div>
      )}

      {plCtx && (
        <div className="ctx-menu" style={{ left: plCtx.x, top: plCtx.y }} onClick={(e) => e.stopPropagation()}>
          <button onClick={() => { openPlaylist(plCtx.p); setPlCtx(null) }}><span className="ctx-ico"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M8 5v14l11-7z" /></svg></span>Открыть</button>
          <button onClick={() => { togglePin(plCtx.p); setPlCtx(null) }}><span className="ctx-ico"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M12 17v5M8 3h8l-1 5 3 3H6l3-3z" /></svg></span>{pinned.includes(plCtx.p.id) ? 'Открепить' : 'Закрепить'}</button>
          <button onClick={() => { renamePl(plCtx.p); setPlCtx(null) }}><span className="ctx-ico"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M4 20h4L20 8l-4-4L4 16z" /></svg></span>Переименовать</button>
          <button onClick={() => { removePlaylist(plCtx.p); setPlCtx(null) }}><span className="ctx-ico"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></svg></span>Удалить плейлист</button>
        </div>
      )}

      {ctx && (
        <div className="ctx-menu" style={{ left: ctx.x, top: ctx.y }} onClick={(e) => e.stopPropagation()}>
          <button onClick={() => { playFrom([ctx.song], 0); setCtx(null) }}><span className="ctx-ico"><svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg></span>Играть</button>
          <button onClick={() => { queueNext(ctx.song); setCtx(null) }}><span className="ctx-ico"><svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M16 6h2v12h-2zM6 18l8.5-6L6 6z" /></svg></span>Играть следующим</button>
          <button onClick={() => { queueLast(ctx.song); setCtx(null) }}><span className="ctx-ico"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M4 6h10M4 11h10M4 16h7M17 11v7M14 15h7" /></svg></span>В конец очереди</button>
          <button onClick={() => { setNote('Файл уже на устройстве: ' + ctx.song.title); setCtx(null) }}><span className="ctx-ico"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M12 4v10m0 0 4-4m-4 4-4-4M4 18h16" /></svg></span>На устройстве</button>
          <button onClick={() => { waveByTrack(ctx.song); setCtx(null) }}><span className="ctx-ico"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M4 14a8 8 0 0 1 16 0M7 14a5 5 0 0 1 10 0M10.5 14a1.5 1.5 0 0 1 3 0" /></svg></span>Моя волна по треку</button>
          <button onClick={() => { award(ctx.song, 3); setNote('Нравится: ' + ctx.song.title); setCtx(null) }}><span className="ctx-ico"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M12 20s-7-4.6-7-9.3A3.9 3.9 0 0 1 12 8a3.9 3.9 0 0 1 7 2.7C19 15.4 12 20 12 20z" /></svg></span>Нравится</button>
          <button onClick={() => { blockSong(ctx.song); setCtx(null) }}><span className="ctx-ico"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M12 20s-7-4.6-7-9.3A3.9 3.9 0 0 1 12 8a3.9 3.9 0 0 1 7 2.7C19 15.4 12 20 12 20zM8 8l8 8" /></svg></span>Не нравится</button>
          <button onClick={() => {
            const names = list.map((p, i) => i + 1 + '. ' + p.name).join(String.fromCharCode(10))
            const pick = window.prompt('В какой плейлист? (номер) ' + names)
            const n = Number(pick)
            if (n >= 1 && n <= list.length) addTo(list[n - 1], ctx.song)
            setCtx(null)
          }}><span className="ctx-ico"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M4 7h11M4 12h11M4 17h7M18 13v6M15 16h6" /></svg></span>Добавить в плейлист</button>
          <button onClick={async () => {
            try { await navigator.clipboard.writeText(ctx.song.artist + ' — ' + ctx.song.title) } catch { /* ignore */ }
            setNote('Скопировано: ' + ctx.song.title)
            setCtx(null)
          }}><span className="ctx-ico"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M9 9h9v11H9zM6 15H4V4h9v2" /></svg></span>Скопировать название</button>
        </div>
      )}
    </div>
  )
}

function TrackTable({ songs, onPlay, withCover, playlists, onAdd, blocked, onUnblock, covers, onCtx, starred, onStar, currentId }: {
  songs: Song[]
  onPlay: (l: Song[], i: number) => void
  withCover?: boolean
  playlists?: Playlist[]
  onAdd?: (pl: Playlist, s: Song) => void
  blocked?: Blocked
  onUnblock?: (s: Song) => void
  covers?: Record<string, string>
  onCtx?: (s: Song, e: React.MouseEvent) => void
  starred?: Record<string, boolean>
  onStar?: (s: Song) => void
  currentId?: string
}) {
  return (
    <table className="tracks">
      <tbody>
        {songs.map((s, i) => {
          const bad = !!blocked && (blocked.songs.includes(s.id) || blocked.artists.includes((s.artist || '').toLowerCase()))
          const own = covers && covers[featureKey(s.artist, s.title)]
          let hue = 0
          for (let i = 0; i < s.title.length; i++) hue = (hue * 31 + s.title.charCodeAt(i)) % 360
          const placeholder = 'linear-gradient(140deg, hsl(' + hue + ' 45% 32%), hsl(' + ((hue + 40) % 360) + ' 40% 18%))'
          return (
            <tr key={s.id} className="track-row" onClick={() => onPlay(songs, i)} onContextMenu={(e) => { if (onCtx) { e.preventDefault(); onCtx(s, e) } }} style={{ cursor: 'pointer', opacity: bad ? 0.45 : 1 }}>
              <td className="track-num">
                {currentId && currentId === s.id
                  ? <span className="eq-bars"><i /><i /><i /></span>
                  : i + 1}
              </td>
              <td>
                <div className="track-main">
                  {withCover && <div className="cover" style={own ? { backgroundImage: 'url(' + own + ')', backgroundSize: 'cover' } : { background: placeholder }} />}
                  <div>
                    <div className="track-title">{s.title}{bad ? ' · заблокирован' : ''}</div>
                    <div className="track-artist">{s.artist ?? '—'}{s.album && s.album !== 'Импорт' ? ' · ' + s.album : ''}</div>
                  </div>
                </div>
              </td>
              <td style={{ width: 30 }}>
                {onStar && (
                  <button
                    className="star-btn"
                    title={starred && starred[s.id] ? 'Убрать из избранного' : 'В избранное'}
                    onClick={(e) => { e.stopPropagation(); onStar(s) }}
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24"
                      fill={starred && starred[s.id] ? '#ff6a3d' : 'none'}
                      stroke={starred && starred[s.id] ? '#ff6a3d' : 'currentColor'}
                      strokeWidth="1.7">
                      <path d="M12 20s-7-4.6-7-9.3A3.9 3.9 0 0 1 12 8a3.9 3.9 0 0 1 7 2.7C19 15.4 12 20 12 20z" />
                    </svg>
                  </button>
                )}
              </td>
              <td style={{ width: 26 }}>
                <span className="local-badge" title="Файл на устройстве">✓</span>
              </td>
              <td className="track-dur">{fmt(s.duration)}</td>
              <td style={{ width: 40 }}>
                {bad && onUnblock && <button className="add-btn" title="Разблокировать" onClick={(e) => { e.stopPropagation(); onUnblock(s) }}>↺</button>}
              </td>
              <td style={{ width: 34 }}>
                {!bad && playlists && playlists.length > 0 && onAdd && (
                  <button className="add-btn" title="Добавить в плейлист" onClick={(e) => {
                    e.stopPropagation()
                    const names = playlists.map((p, i2) => i2 + 1 + '. ' + p.name).join('\n')
                    const pick = window.prompt('В какой плейлист? (номер)\n' + names)
                    const n = Number(pick)
                    if (n >= 1 && n <= playlists.length) onAdd(playlists[n - 1], s)
                  }}>+</button>
                )}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
