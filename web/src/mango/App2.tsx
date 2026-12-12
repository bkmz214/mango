import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { isAiTagged } from '../ai-tags'
import { aiKeyOf, hubAiMarks, hubAiMarkAdd, hubAiMarkRemove, setNoAi } from '../api'
import { rebuildQueueForAi } from '../ai-queue'
import {
  AudioLines, AudioWaveform, ChevronDown, ChevronLeft, ChevronRight, CloudRain, Disc2, Disc3, Download,
  Film, Flame, Flower2, FolderInput, FolderOpen, Globe, Guitar, Heart, Image as ImageIcon, Leaf, Library,
  ListMusic, ListPlus, Maximize2, Mic2, Moon, Music, PartyPopper, Pause, Pencil, Piano, Play, Plus, Radio, Repeat, Repeat1,
  Search, Settings, Shuffle, SkipBack, SkipForward, Snowflake, Sparkles, Sunrise, ThumbsDown, Trash2, Volume2,
  Waves, X, Zap, GripVertical, MoreHorizontal, Pin, RefreshCw, UserX,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { Album, ChartCountry, ChartResult, HubMedia, Playlist, Song } from './../api'
import {
  addCatalogToPlaylist, addToPlaylist, albumList, albumTracks, coverUrl, createPlaylist, getAllSongs, getLyrics, setPlaylistCover, setTrackCover, trackCovers, searchSongsDeep,
  hubDislike, hubDislikes, hubUndislike, hubDownload, hubFeedback, hubHealth, hubSchema, hubServices, hubImg, hubJobs, hubListen, hubLocalSimilar, hubMix, hubOnbStatus, hubSetupConfig, hubTaste, hubWeekly, hubOpen, hubSearch, hubSearchYT, hubStation, hubStations, hubSuggest, normWords,
  deleteLocalFile, deleteCatalogPlaylist, deletePlaylist, renamePlaylist, removeCatalogFromPlaylist, removeFromPlaylist, hubHistory, hubHistoryAdd, hubSearchAdd, hubSearches, hubWaveDetail, hubWaveSeed, waveNovelty, setWaveNovelty, hubAudioUrl, hubGain, hubWarm, hubYtUrl, hubStreamUrl, hubScStreamUrl, ping, playlistSongs, playlists, saveAudioFile, setStar, getStarred, streamUrl, ymImport, ymLogin, ymStatus,
  hubChartCountries, hubCharts, hubSources, setPlaylistOrder, hubWavePlaylist,
  type SourceProbe, type YmState,
} from './../api'
import Onboarding, { type OnboardingChoice } from './Onboarding'
import Setup from './Setup'
import UpgradeBanner from './UpgradeBanner'
import HardwareSettings from './HardwareSettings'

type Tab = 'wave' | 'search' | 'library' | 'playlists' | 'charts' | 'import'
type Why = {
  kind: string; similarity: number; plays: number | null
  lastPlayedDays: number | null; artistLastDays: number | null; artistDislikes: number
  // Сигналы, которые подняли трек поверх чистого косинуса: тренд, язык, граф.
  trend?: number; lang?: string; affinity?: number
  text: string
}
type Item = {
  key: string; title: string; artist: string; cover?: string; duration?: number
  ymId?: string; songId?: string; preview?: string; source?: string; reason?: string
  // Ссылка трека SoundCloud: хаб достанет по ней прямой поток (/sc-stream).
  scUrl?: string
  // «Почему этот трек»: конкретика из rank.buildWhy (совпадение, прослушивания,
  // дизлайки). Может отсутствовать — тогда показываем ярлык reason.
  why?: Why
  // Трек помечен как сгенерированный ИИ (по тегам файла).
  ai?: boolean
  // Место в живом чарте: 0 или нет — не тренд. Показываем «в топе».
  trend?: number
  // Год выпуска: есть только у каталога. В станциях эр это главный признак.
  year?: number
}
type Dl = { id: string; title: string; artist: string; pct: number; status: string }
type MixTrack = { artist: string; title: string; songId?: string; cover?: string; score: number; reason: string; why?: Why }
type MixState = { ready: boolean; evidence: number; results: MixTrack[] }
type PickItem = { key?: string; title: string; artist: string; songId?: string; mediaId?: string; cover?: string; preview?: string; scUrl?: string; source?: string }
type CtxState = {
  x: number; y: number; item: PickItem
  // Меню от кнопки «⋯» привязано к её прямоугольнику, а не к точке клика:
  // при активации с клавиатуры (Enter/Space) clientX/clientY приходят нулями,
  // и меню улетало в левый нижний угол. anchor='button' => x это правый край
  // кнопки, up — кромка, от которой разворачиваемся вверх.
  anchor?: 'cursor' | 'button'
  up?: number
  // У трека, альбома и плейлиста разные действия: один общий набор врал бы.
  // playlistPage — меню из шапки открытого плейлиста, там набор шире.
  kind: 'track' | 'album' | 'playlist' | 'playlistPage'
  albumId?: string
  pl?: Playlist
  fromPlaylist?: boolean; index?: number
}

const EQ_BANDS = [60, 170, 310, 600, 1000, 3000, 6000, 12000, 14000, 16000]
const EQ_PRESETS: Record<string, number[]> = {
  'Ровно': [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  'Басы': [8, 7, 5, 3, 1, 0, -1, -2, -3, -4],
  'Вокал': [-2, -1, 0, 2, 4, 5, 4, 2, 1, 0],
  'Электро': [6, 4, 2, 0, -1, 1, 3, 4, 4, 3],
  'Тихо': [-4, -3, -1, 0, 0, 1, 0, -1, -2, -3],
}

/** Акценты темы: 5 пресетов, выбор хранится в localStorage `mango.accent`. */
const ACCENTS: { id: string; name: string; color: string }[] = [
  { id: 'mango', name: 'Манго', color: '#ffb020' },
  { id: 'orange', name: 'Оранж', color: '#ff7a3d' },
  { id: 'mint', name: 'Мята', color: '#34d399' },
  { id: 'lavender', name: 'Лаванда', color: '#a78bfa' },
  { id: 'coral', name: 'Коралл', color: '#ff6b6b' },
]
const DEFAULT_ACCENT = '#ff7a3d'

/** Ключ дизлайка: artist|title в нижнем регистре — как на хабе. */
/**
 * Превращает состояние сервисов в одну строку для человека.
 *
 * Раньше «Navidrome не запустился» было только строкой в логе: окно
 * открывалось, библиотека была пустой, и отличить «нет музыки» от «сервис
 * упал» было нельзя. Пустой объект = приложение ещё не отчиталось, молчим.
 */
const SERVICE_LABELS: Record<string, string> = {
  navidrome: 'Navidrome',
  hub: 'хаб',
  embedder: 'эмбеддер',
}

function describeServiceProblem(sv: Record<string, { state: string; detail?: string }>): string {
  const bad = Object.entries(sv || {}).filter(([, v]) => v && v.state && v.state !== 'ok')
  if (!bad.length) return ''
  const parts = bad.map(([k, v]) => {
    const name = SERVICE_LABELS[k] || k
    return v.detail ? `${name}: ${v.detail}` : name
  })
  return 'Не запустилось — ' + parts.join('; ') + '. Библиотека может быть неполной.'
}

function dislikeKeyOf(artist?: string, title?: string) {
  return (String(artist || '') + '|' + String(title || '')).toLowerCase().trim()
}

/** Источник трека: локальная библиотека, Яндекс, YouTube, Deezer, iTunes. */
function sourceOf(it: Item): { id: string; label: string } {
  const s = String(it.source || '').toLowerCase()
  const key = String(it.key || '')
  if (it.songId || key.startsWith('s:')) return { id: 'local', label: 'в библиотеке' }
  if (s === 'catalog' || key.startsWith('cat:')) return { id: 'catalog', label: 'не в библиотеке' }
  if (it.ymId || s.includes('yandex') || s === 'ym' || key.startsWith('ym:')) return { id: 'yandex', label: 'яндекс' }
  if (s.includes('youtube') || s === 'yt' || key.startsWith('yt:')) return { id: 'youtube', label: 'youtube' }
  if (s.includes('deezer') || s === 'dz' || key.startsWith('dz:')) return { id: 'deezer', label: 'deezer' }
  if (s.includes('itunes') || s.includes('apple') || key.startsWith('it:')) return { id: 'itunes', label: 'itunes' }
  if (s.includes('soundcloud')) return { id: 'other', label: 'soundcloud' }
  return { id: 'other', label: '' }
}

/** Маленький бейдж источника: в строке трека или поверх карточки. */
function SourceBadge({ item, card }: { item: Item; card?: boolean }) {
  const s = sourceOf(item)
  if (!s.label) return null
  return <span className={'src-badge src-' + s.id + (card ? ' card-badge' : '')} title={'Источник: ' + s.label}>{s.label}</span>
}

const fmt = (s?: number) => (!s ? '-:--' : Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0'))

/**
 * Обложка любого происхождения. В разных местах `cover` — то id Navidrome
 * (`mf-…`), то готовый http-URL (каталог, чарты). Один помощник вместо двух веток
 * в каждой карточке: http идёт через прокси хаба, id — в getCoverArt.
 */
function artUrl(cover?: string): string {
  const s = String(cover || '')
  if (!s) return ''
  return /^https?:\/\//i.test(s) ? hubImg(s) : coverUrl(s)
}

/** Время обновления чарта: «сегодня 14:20» / «27.11 14:20». Пусто — строки нет. */
/** Приветствие по времени суток — крупная строка в начале главной. */
function greetFor(hour = new Date().getHours()): string {
  if (hour < 5) return 'Доброй ночи'
  if (hour < 12) return 'Доброе утро'
  if (hour < 18) return 'Добрый день'
  return 'Добрый вечер'
}

function fmtUpdated(iso?: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return ''
  const hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
  const today = new Date()
  const same = d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate()
  return same ? 'сегодня ' + hm : String(d.getDate()).padStart(2, '0') + '.' + String(d.getMonth() + 1).padStart(2, '0') + ' ' + hm
}
/** «01 - Artist - Title.mp3» -> «01artisttitle»: сравнение имени файла с названием трека. */
const normName = (s: string) => String(s || '').toLowerCase().replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[^a-zа-яё0-9]+/gi, '')

type HistRow = { artist: string; title: string; cover?: string; songId?: string; ymId?: string; source?: string; scUrl?: string }

/** Локальное зеркало истории: хаб может быть недоступен, а «Недавние» должны жить. */
function localHist(): HistRow[] {
  try {
    const v = JSON.parse(localStorage.getItem('mango.hist') || '[]')
    return Array.isArray(v) ? v.slice(0, 20) : []
  } catch { return [] }
}

function hubToItem(h: HubMedia): Item {
  const ymId = String(h.id || '').startsWith('ym:') ? String(h.id).slice(3) : undefined
  // SoundCloud-результат узнаём по id sc:… и храним его url: без него трек
  // из поиска нельзя ни играть, ни скачать.
  const scUrl = String(h.id || '').startsWith('sc:') ? String(h.url || '') : undefined
  return { key: String(h.id), title: h.title || '', artist: h.artist || '', cover: hubImg(h.cover), duration: h.duration, ymId, songId: h.songId, preview: h.preview, source: h.source, reason: h.reason, scUrl, trend: h.trend, year: h.year, why: h.why }
}
function songToItem(s: Song): Item {
  // Каталожный трек: нет songId, зато есть прямой cover/preview.
  if (String(s.id || '').startsWith('cat:')) {
    return { key: String(s.id), title: s.title || '', artist: s.artist || '', cover: s.cover || '', duration: s.duration, preview: s.preview, source: 'catalog' }
  }
  return { key: 's:' + s.id, title: s.title || '', artist: s.artist || '', cover: s.coverArt ? coverUrl(s.coverArt) : '', duration: s.duration, songId: s.id, ai: isAiTagged(s) }
}

/**
 * «Все версии трека». Одна песня живёт в десятке вариантов — slowed, speed up,
 * nightcore, ремикс, live. Отдельная страница трека показывает их рядом,
 * вместо ручного поиска по десяти запросам.
 */
const VERSION_WORDS = /(slowed|slow|speed\s?up|sped\s?up|nightcore|remix|rmx|live|instrumental|karaoke|acapella|acappella|extended|radio\s?edit|bass\s?boost|8d|reverb|hardstyle|hardtekk?|phonk|mylancore|hoodtrap|cover|минус|замедлен|ускорен)/i

/**
 * Тип версии и стиль — разные вещи, и у трека их может быть два сразу:
 * «MONTAGEM ESTRELA POLAR HARDSTYLE (SLOWED)» — это и Slowed, и Hardstyle.
 * Поэтому не один kind, а набор тегов.
 */
type VersionKind =
  | 'original' | 'slowed' | 'superslowed' | 'ultraslowed' | 'speedup' | 'nightcore'
  | 'remix' | 'live' | 'cover' | 'instr'
  | 'hardstyle' | 'hardtekk' | 'phonk' | 'mylancore' | 'hoodtrap' | 'funk' | 'other'

const VERSION_LABELS: Record<VersionKind, string> = {
  original: 'Оригинал', slowed: 'Slowed', superslowed: 'Super Slowed', ultraslowed: 'Ultra Slowed',
  speedup: 'Speed up', nightcore: 'Nightcore', remix: 'Ремикс', live: 'Live', cover: 'Кавер', instr: 'Минус',
  hardstyle: 'Hardstyle', hardtekk: 'Hardtekk', phonk: 'Phonk', mylancore: 'Mylancore',
  hoodtrap: 'Hoodtrap', funk: 'Funk', other: 'Другое',
}
const VERSION_ORDER: VersionKind[] = [
  'original', 'slowed', 'superslowed', 'ultraslowed', 'speedup', 'nightcore', 'remix', 'live', 'cover', 'instr',
  'hardstyle', 'hardtekk', 'phonk', 'mylancore', 'hoodtrap', 'funk', 'other',
]

/** Все теги трека. Порядок важен: «Ultra Slowed» проверяем раньше обычного slowed. */
function versionTags(title: string): VersionKind[] {
  const t = String(title || '')
  const out: VersionKind[] = []
  const add = (k: VersionKind) => { if (!out.includes(k)) out.push(k) }
  if (/ultra\s*slow/i.test(t)) add('ultraslowed')
  else if (/super\s*slow/i.test(t)) add('superslowed')
  else if (/\bslow(ed)?\b|замедлен/i.test(t)) add('slowed')
  if (/speed\s?up|sped\s?up|ускорен/i.test(t)) add('speedup')
  if (/nightcore/i.test(t)) add('nightcore')
  if (/remix|rmx/i.test(t)) add('remix')
  if (/\blive\b|концерт/i.test(t)) add('live')
  if (/instrumental|karaoke|минус/i.test(t)) add('instr')
  if (/\bcover\b|кавер/i.test(t)) add('cover')
  if (/hardstyle/i.test(t)) add('hardstyle')
  if (/hardtekk?/i.test(t)) add('hardtekk')
  if (/phonk/i.test(t)) add('phonk')
  if (/mylancore/i.test(t)) add('mylancore')
  if (/hoodtrap/i.test(t)) add('hoodtrap')
  if (/\bfunk\b/i.test(t)) add('funk')
  if (!out.length) return ['original']
  return out
}

/** Главный тег: по нему строка сортируется и получает цвет. */
function versionKind(title: string): VersionKind {
  return versionTags(title)[0] || 'original'
}

/** Название без пометки версии: по нему ищем родственников и режем чужие песни. */
function baseTitle(title: string): string {
  let t = String(title || '')
  // группы в скобках, где есть слово-версия: «(Slowed)», «[Speed Up]»
  t = t.replace(/[([{][^)\]}]*[)\]}]/g, (m) => (VERSION_WORDS.test(m) ? ' ' : m))
  // хвост через тире: «zany - slowed»
  t = t.replace(/\s*[-–—]\s*([^-–—]*)$/, (m) => (VERSION_WORDS.test(m) ? ' ' : m))
  // хвост без разделителя: «SPHERE Super Slowed»
  t = t.replace(/\s+(super\s+|ultra\s+)?(slowed|speed\s?up|sped\s?up|nightcore|remix|instrumental)$/i, '')
  return t.replace(/\s+/g, ' ').trim()
}

/** Длительность словами: в шапке плейлиста «1 ч 12 мин» читается лучше секунд. */
function fmtLong(sec: number): string {
  const m = Math.round((Number(sec) || 0) / 60)
  if (m < 1) return ''
  if (m < 60) return m + ' мин'
  return Math.floor(m / 60) + ' ч ' + (m % 60) + ' мин'
}

const NAV: { id: Tab; label: string; icon: LucideIcon }[] = [
  { id: 'wave', label: 'Моя волна', icon: AudioWaveform },
  { id: 'search', label: 'Поиск', icon: Search },
  { id: 'charts', label: 'Популярное', icon: Globe },
  { id: 'library', label: 'Библиотека', icon: Library },
  { id: 'playlists', label: 'Плейлисты', icon: ListMusic },
  { id: 'import', label: 'Импорт', icon: FolderInput },
]

/** Единый сет иконок: lucide 24x24, stroke 1.75, round caps. */
const STROKE = 1.75

const ST_GRADS: [string, string][] = [
  ['#ff7a3d', '#5c2130'], ['#ff4d8d', '#3a1f4d'], ['#ffb020', '#5a3410'],
  ['#7c5cff', '#241d4d'], ['#22c1a0', '#123a37'], ['#ff6b6b', '#3d1a24'],
  ['#4dabff', '#14263d'], ['#c86bff', '#2a1a3d'], ['#ffd166', '#4a3410'],
  ['#5ce1a6', '#123326'],
]
const hashOf = (s: string) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 997; return h }

/** Монограмма: до 2 букв (кириллица/латиница), цифры и символы пропускаем; без букв — первая цифра. */
function monoOf(raw?: string) {
  const s = String(raw || '').trim()
  const letters = s.match(/[A-Za-zА-Яа-яЁё]/g)
  if (letters && letters.length) return letters.slice(0, 2).join('').toUpperCase()
  const digit = s.match(/\d/)
  return digit ? digit[0] : '?'
}
/** Фон плитки из ST_GRADS по hashOf(название); в CSS приглушается (opacity .55). */
function monoGrad(raw?: string): React.CSSProperties {
  const g = ST_GRADS[hashOf(String(raw || '')) % ST_GRADS.length]
  return { ['--mono-a' as any]: g[0], ['--mono-b' as any]: g[1] } as React.CSSProperties
}
const ST_ICONS: [RegExp, LucideIcon][] = [
  [/агресс|зл|хардкор|метал|панк/i, Flame],
  [/весен|цвет|радост|добр/i, Flower2],
  [/груст|печаль|мрачн|тоск/i, CloudRain],
  [/зим|снег|новый год/i, Snowflake],
  [/красив|эпичн|миров|величеств/i, Sparkles],
  [/крут|энерг|бол|мощ|гимн/i, Zap],
  [/лето|солн|пляж/i, Sunrise],
  [/мечтат|мистич|ночь|луна|колыбельн|сон/i, Moon],
  [/осен|фолк|кельт|лист/i, Leaf],
  [/спокой|медитац|волн|отдых|релакс/i, Waves],
  [/сентимент|романт|любов|сердц|свидан/i, Heart],
  [/рок|гитар|метал/i, Guitar],
  [/рэп|хип|микрофон/i, Mic2],
  [/электро|техно|хаус|транс|edm|диско|фонк|бейс|брейк|дабстеп/i, Disc3],
  [/реггетон|лат|афро|бачата|сальса/i, PartyPopper],
  [/джаз|соул|фанк|бибоп|блюз/i, Disc2],
  [/классик|опер|вокал|пиан|симфон/i, Piano],
  [/фильм|сериал|мульт|игр|кино|саундтрек/i, Film],
  [/инди|альтернатив|пост|шугейз/i, Radio],
  [/поп|эстрад|шансон|танц/i, Music],
]
function stationIcon(name: string): LucideIcon {
  for (const [re, icon] of ST_ICONS) if (re.test(name)) return icon
  return Music
}

/** 1 раз / 2 раза / 5 раз — иначе получается «2 раз». */
function times(n: number): string {
  const n10 = n % 10, n100 = n % 100
  if (n10 === 1 && n100 !== 11) return n + ' раз'
  if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return n + ' раза'
  return n + ' раз'
}

/** «A, B, C, D» -> «A, B +2», чтобы строка артистов не разъезжалась. */
function shortArtists(raw?: string) {
  const list = String(raw || '').split(',').map((x) => x.trim()).filter(Boolean)
  if (list.length <= 2) return list.join(', ')
  return list.slice(0, 2).join(', ') + ' +' + (list.length - 2)
}
/** «A, B» -> ['a','b']: «похоже по звуку» матчится по любому из артистов. */
const artistTags = (s?: string) => String(s || '').toLowerCase().split(/[,/&]/).map(normWords).filter(Boolean)

function StationCard({ name, color, variant, onClick }: { name: string; color?: string; variant?: 'a' | 'b' | 'c'; onClick: () => void }) {
  const [a] = ST_GRADS[hashOf(name) % ST_GRADS.length]
  const tint = color || a
  const StationGlyph = stationIcon(name)
  return (
    <button
      className={'st-card v' + (variant || 'b')}
      
      onClick={onClick}
      style={{ ['--tint' as any]: tint }}
    >
      <span className="st-mark"><StationGlyph size={24} strokeWidth={STROKE} /></span>
      <span className="st-ghost"><StationGlyph size={96} strokeWidth={1.25} /></span>
      <span className="st-name">{name}</span>
      <span className="st-play"><Play size={12} fill="currentColor" strokeWidth={0} /></span>
    </button>
  )
}

/**
 * Подсказки [data-tip] показывает отдельный fixed-слой.
 * Псевдоэлемент внутри карточки обрезался .rail (overflow:auto) и .rail-wrap
 * (overflow:hidden) — «почему этот трек» в рейлах не появлялся вообще.
 */
function useTipLayer() {
  const [tip, setTip] = useState<{ text: string; x: number; y: number; below: boolean; on: boolean } | null>(null)
  const timer = useRef<number | null>(null)
  const host = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const clear = () => { if (timer.current) { clearTimeout(timer.current); timer.current = null } }
    const hide = () => { clear(); host.current = null; setTip((t) => (t ? { ...t, on: false } : null)) }
    const show = (target: HTMLElement) => {
      const text = target.getAttribute('data-tip')
      if (!text) return
      const r = target.getBoundingClientRect()
      if (!r.width && !r.height) return
      // у самого верха экрана подсказке некуда расти вверх — показываем снизу
      const below = r.top < 64
      setTip({ text, x: r.left + r.width / 2, y: below ? r.bottom + 8 : r.top - 8, below, on: true })
    }
    const over = (e: Event) => {
      const t = (e.target as HTMLElement | null)?.closest?.('[data-tip]') as HTMLElement | null
      // ушли на элемент без подсказки — старую гасим сразу, иначе она висит
      // после смены вкладки, когда pointerout у снятого хоста уже не придёт
      if (!t) { if (host.current) hide(); return }
      if (t === host.current) return
      clear()
      host.current = t
      timer.current = window.setTimeout(() => show(t), 340)
    }
    const out = (e: Event) => {
      const t = (e.target as HTMLElement | null)?.closest?.('[data-tip]') as HTMLElement | null
      if (t && t === host.current) hide()
    }
    document.addEventListener('pointerover', over, true)
    document.addEventListener('pointerout', out, true)
    document.addEventListener('pointerdown', hide, true)
    document.addEventListener('scroll', hide, true)
    return () => {
      document.removeEventListener('pointerover', over, true)
      document.removeEventListener('pointerout', out, true)
      document.removeEventListener('pointerdown', hide, true)
      document.removeEventListener('scroll', hide, true)
      clear()
    }
  }, [])
  return tip
}

/**
 * Одно поведение для всех оверлеев: Esc закрывает, прокрутка фона закрывает,
 * фокус уходит внутрь и возвращается на открывшую кнопку.
 */
function useDismiss(open: boolean, onClose: () => void, ref: { current: HTMLElement | null }, focusFirst = false) {
  const cb = useRef(onClose)
  cb.current = onClose
  useEffect(() => {
    if (!open) return
    const opener = document.activeElement as HTMLElement | null
    const node = ref.current
    if (focusFirst && node) node.focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cb.current() } }
    const onScroll = (e: Event) => {
      const t = e.target
      if (node && t instanceof Node && node.contains(t)) return
      cb.current()
    }
    const onResize = () => cb.current()
    document.addEventListener('keydown', onKey)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onResize)
      if (opener && opener.isConnected && opener.focus) opener.focus({ preventScroll: true })
    }
  }, [open, ref, focusFirst])
}

/** Стрелки внутри меню: иначе Tab уводит фокус в страницу под ним. */
function menuNav(e: React.KeyboardEvent<HTMLElement>) {
  const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End']
  if (!keys.includes(e.key)) return
  e.preventDefault()
  const rows = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button'))
  if (!rows.length) return
  const i = rows.indexOf(document.activeElement as HTMLButtonElement)
  let n = i
  if (e.key === 'ArrowDown') n = i < 0 ? 0 : (i + 1) % rows.length
  else if (e.key === 'ArrowUp') n = i <= 0 ? rows.length - 1 : i - 1
  else if (e.key === 'Home') n = 0
  else n = rows.length - 1
  rows[n].focus()
}

/** Рейл: заголовок-переключатель, стрелки, прокрутка колесом. */
/** Русское склонение: 1 станция, 2 станции, 8 станций. */
function plural(n: number, one: string, few: string, many: string): string {
  const a = Math.abs(n) % 100
  const b = a % 10
  if (a > 10 && a < 20) return many
  if (b > 1 && b < 5) return few
  if (b === 1) return one
  return many
}

function Rail({ title, count, open, onToggle, children, compact, hint, unit }: { title: string; count: number; open: boolean; onToggle: () => void; children: any; compact?: boolean; hint?: string; unit?: 'stations' }) {
  const ref = useRef<HTMLDivElement>(null)
  // края рейла: стрелка гаснет, когда прокручивать некуда
  const [edge, setEdge] = useState({ left: true, right: true })
  const sync = () => {
    const el = ref.current
    if (!el) return
    const left = el.scrollLeft <= 0
    const right = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1
    setEdge((p) => (p.left === left && p.right === right ? p : { left, right }))
  }
  useEffect(() => {
    const el = ref.current
    if (!el) return
    sync()
    el.addEventListener('scroll', sync, { passive: true })
    const ro = new ResizeObserver(sync)
    ro.observe(el)
    return () => { el.removeEventListener('scroll', sync); ro.disconnect() }
  }, [open])
  // React onWheel пассивный: preventDefault в атрибуте не сработает, вешаем нативно
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { e.preventDefault(); el.scrollLeft += e.deltaY }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [open])
  useEffect(() => { sync() })
  const scroll = (dir: number) => {
    const el = ref.current
    if (!el) return
    el.scrollBy({ left: dir * Math.max(320, el.clientWidth * 0.8), behavior: 'smooth' })
  }
  return (
    <>
      <div className="rail-head">
        <button className={'rail-title rail-toggle' + (open ? ' open' : '')} onClick={onToggle} data-tip={open ? 'Свернуть' : 'Развернуть'}>
          <ChevronRight className="rail-chev" size={14} strokeWidth={2} />
          {title}
        </button>
        <div className="rail-tools">
          <button className="rail-arrow" data-tip="Назад" aria-label="Прокрутить рейл назад" disabled={edge.left} onClick={() => scroll(-1)}><ChevronLeft size={14} strokeWidth={2} /></button>
          <button className="rail-arrow" data-tip="Вперёд" aria-label="Прокрутить рейл вперёд" disabled={edge.right} onClick={() => scroll(1)}><ChevronRight size={14} strokeWidth={2} /></button>
          <span className="rail-more">{count} {unit === 'stations' ? plural(count, 'станция', 'станции', 'станций') : plural(count, 'трек', 'трека', 'треков')}</span>
        </div>
      </div>
      {hint ? <div className="rail-hint">{hint}</div> : null}
      <div className={'rail-wrap' + (open ? '' : ' closed')}>
        <div
          className={'rail' + (compact ? '' : ' st')}
          ref={ref}
        >
          {children}
        </div>
      </div>
    </>
  )
}

export default function App2() {
  const [tab, setTab] = useState<Tab>('wave')
  const [online, setOnline] = useState<boolean | null>(null)
  const [hubOk, setHubOk] = useState<boolean | null>(null)
  // Профиль новее приложения: хаб отвечает, но данные не трогает. Это не «хаб
  // упал», и человеку нужен другой текст — «поставь новую версию».
  const [schemaError, setSchemaError] = useState('')
  const [serviceProblem, setServiceProblem] = useState('')
  const [note, setNote] = useState('')
  // Честная пометка деградации волны: какой ступенью пришлось расширить выдачу.
  // null — обычная волна, и тогда в полосе настроек ничего не добавляется.
  const [waveDegraded, setWaveDegraded] = useState<{ step: number; label: string } | null>(null)
  // Сбой хаба — отдельное состояние, не пустая волна: иначе «хаб лёг» выглядит
  // как «треков больше нет» и волна умирает до перезапуска.
  const [waveError, setWaveError] = useState('')

  const [query, setQuery] = useState('')
  // Скрывать треки, помеченные как сгенерированные ИИ (по тегам файла).
  // Ключи треков, помеченных вручную через хаб (/ai-marks).
  const [aiKeys, setAiKeys] = useState<Set<string>>(new Set())
  // Флаг выставляем сразу при инициализации: иначе первые запросы уходят без него.
  setNoAi((() => { try { return localStorage.getItem('hide-ai') === '1' } catch { return false } })())
  const [hideAi, setHideAi] = useState<boolean>(() => {
    try { return localStorage.getItem('hide-ai') === '1' } catch { return false }
  })
  const [sugg, setSugg] = useState<HubMedia[]>([])
  const [suggOpen, setSuggOpen] = useState(true)
  const [sHist, setSHist] = useState<string[]>([])
  const [searchFocus, setSearchFocus] = useState(false)
  const [results, setResults] = useState<HubMedia[]>([])
  // Поиск знает, идёт ли он, был ли он вообще и чем кончился. Без этого сбой
  // хаба и «ничего не нашлось» выглядели на экране одинаково.
  const [searchBusy, setSearchBusy] = useState(false)
  const [searchErr, setSearchErr] = useState('')
  const [searched, setSearched] = useState(false)

  const [lib, setLib] = useState<Song[]>([])
  // Отдельное состояние сбоя: «библиотека пустая» и «библиотека не отдалась»
  // не должны выглядеть одинаково (баг 2026-12-10: 0 треков без объяснения).
  const [libError, setLibError] = useState('')
  const [albums, setAlbums] = useState<Album[]>([])
  const [pls, setPls] = useState<Playlist[]>([])
  const [plOpen, setPlOpen] = useState<Playlist | null>(null)
  const [coverVer, setCoverVer] = useState(0)
  const [coverMap, setCoverMap] = useState<Record<string, string>>({})
  const coverPickRef = useRef<HTMLInputElement | null>(null)
  const coverTargetRef = useRef<{ artist: string; title: string } | null>(null)

  const coverKeyOf = (artist?: string, title?: string) => normWords(artist || '') + '|' + normWords(title || '')
  useEffect(() => { trackCovers().then(setCoverMap).catch(() => {}) }, [])
  const [plSongs, setPlSongs] = useState<Song[]>([])
  // Перетаскивание треков: ключи, а не индексы. plItems фильтруется (скрытие ИИ),
  // поэтому индексы в списке и в plSongs разъезжаются.
  const [dragKey, setDragKey] = useState<string | null>(null)
  const [dropKey, setDropKey] = useState<string | null>(null)
  // Закреплённые плейлисты в сайдбаре — личная настройка, на хабе её нет.
  const [pinned, setPinned] = useState<string[]>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem('mango.pinnedPl') || '[]')
      return Array.isArray(raw) ? raw.map(String) : []
    } catch { return [] }
  })
  function togglePin(id: string) {
    setPinned((cur) => {
      const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]
      try { localStorage.setItem('mango.pinnedPl', JSON.stringify(next)) } catch { /* приватный режим */ }
      return next
    })
  }
  // Поиск внутри открытого плейлиста.
  const [plQuery, setPlQuery] = useState('')
  // Страница трека: все версии одной песни рядом. Обложка в списках ведёт сюда.
  const [songOpen, setSongOpen] = useState<{ artist: string; title: string; cover?: string; songId?: string } | null>(null)
  const [versions, setVersions] = useState<Item[]>([])
  const [verBusy, setVerBusy] = useState(false)
  const [verFilter, setVerFilter] = useState<VersionKind | 'all'>('all')
  // «Добавить в другой плейлист»: сначала выбираем целевой, потом копируем.
  const [copyTo, setCopyTo] = useState<Playlist | null>(null)
  const [plPick, setPlPick] = useState<PickItem | null>(null)
  const [plPickAt, setPlPickAt] = useState({ x: 0, y: 0 })
  const [ctxMenu, setCtxMenu] = useState<CtxState | null>(null)
  const [onbDone, setOnbDone] = useState<boolean>(true)
  // Мастер первого запуска. По умолчанию true: на настроенной машине его быть не должно,
  // и мигать оверлеем при каждом старте нельзя. Флаг опускает только непустой missing.
  const [setupDone, setSetupDone] = useState<boolean>(true)
  // Популярное по странам: список стран и текущий чарт.
  const [chartCountries, setChartCountries] = useState<ChartCountry[]>([])
  const [chartCountry, setChartCountry] = useState<string>('us')
  const [chart, setChart] = useState<ChartResult | null>(null)
  const [chartLoading, setChartLoading] = useState(false)
  const [stars, setStars] = useState<Record<string, boolean>>({})
  const [likedList, setLikedList] = useState<Song[]>([])
  const [weekly, setWeekly] = useState<{ artist: string; title: string; score: number }[]>([])
  const [mix, setMix] = useState<MixState | null>(null)
  const [taste, setTaste] = useState<{ plays: number; artists: { name: string; count: number }[] } | null>(null)
  const [likedOpen, setLikedOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  // Своё подтверждение вместо window.confirm: системный диалог выбивается из темы
  // и блокирует поток, пока его не закроют.
  const [ask, setAsk] = useState<{ text: string; hint?: string; ok: string; run: () => void | Promise<void> } | null>(null)
  const askRef = useRef<HTMLDivElement>(null)
  useDismiss(!!ask, () => setAsk(null), askRef, true)
  // Своё поле ввода вместо window.prompt: системный диалог выбивается из темы
  // и блокирует поток. Одно на создание, переименование и обложку.
  const [askInput, setAskInput] = useState<{ title: string; hint?: string; value: string; placeholder?: string; ok: string; run: (v: string) => void | Promise<void> } | null>(null)
  const askInputRef = useRef<HTMLDivElement>(null)
  // focusFirst = false: фокус ставит autoFocus самого поля, иначе контейнер
  // забирает его у input и печатать некуда.
  useDismiss(!!askInput, () => setAskInput(null), askInputRef, false)
  // «Почему этот трек»: не третья строка в карточке (владелец против), а значок
  // и раскрывающиеся цифры по клику.
  const [whyPop, setWhyPop] = useState<{ x: number; y: number; key: string; why: Why } | null>(null)
  // Диагностика источников: за 5 секунд видно, кто виноват, когда трек не находится.
  const [srcOpen, setSrcOpen] = useState(false)
  const [srcData, setSrcData] = useState<{ at: number; order: string[]; probes: SourceProbe[] } | null>(null)
  const [srcBusy, setSrcBusy] = useState(false)
  const srcRef = useRef<HTMLDivElement>(null)
  useDismiss(srcOpen, () => setSrcOpen(false), srcRef, true)
  async function loadSources() {
    setSrcBusy(true)
    try { setSrcData(await hubSources()) } catch { setSrcData(null) }
    setSrcBusy(false)
  }
  useEffect(() => { if (srcOpen && !srcData) loadSources() }, [srcOpen])
  const whyRef = useRef<HTMLDivElement>(null)
  useDismiss(!!whyPop, () => setWhyPop(null), whyRef, false)
  useLayoutEffect(() => {
    const el = whyRef.current
    if (!el || !whyPop) return
    const pad = 12
    const w = el.offsetWidth || 260
    const h = el.offsetHeight || 160
    let x = whyPop.x
    let y = whyPop.y
    if (x + w + pad > window.innerWidth) x = window.innerWidth - w - pad
    if (y + h + pad > window.innerHeight) y = whyPop.y - h - 44
    el.style.left = Math.max(pad, x) + 'px'
    el.style.top = Math.max(pad, y) + 'px'
  }, [whyPop])
  const tip = useTipLayer()
  const ctxMenuRef = useRef<HTMLDivElement>(null)
  const pickRef = useRef<HTMLDivElement>(null)
  const setRef = useRef<HTMLDivElement>(null)
  useDismiss(!!ctxMenu, () => setCtxMenu(null), ctxMenuRef, true)
  useDismiss(!!plPick, () => setPlPick(null), pickRef, true)
  useDismiss(settingsOpen, () => setSettingsOpen(false), setRef, true)
  // Меню мерим по факту: константа «innerHeight - 200» не знала, что пунктов семь.
  // anchor='button' выравнивает меню по правому краю кнопки «⋯» и разворачивает
  // его вверх от кнопки, а не от точки клика.
  useLayoutEffect(() => {
    const el = ctxMenuRef.current
    if (!el || !ctxMenu) return
    const pad = 12
    const w = el.offsetWidth || 210
    const h = el.offsetHeight || 160
    const x = ctxMenu.anchor === 'button' ? ctxMenu.x - w : ctxMenu.x
    let y = ctxMenu.y
    if (y + h + pad > window.innerHeight) y = (ctxMenu.up ?? ctxMenu.y) - h
    if (y < pad) y = pad
    el.style.left = Math.max(pad, Math.min(x, window.innerWidth - w - pad)) + 'px'
    el.style.top = y + 'px'
  }, [ctxMenu])
  const [crossfade, setCrossfade] = useState<number>(() => { try { return Math.max(0, Math.min(8, Number(localStorage.getItem('mango.crossfade') || 0) || 0)) } catch { return 0 } })
  const [quality, setQuality] = useState<'high' | 'eco'>(() => (localStorage.getItem('mango.quality') === 'eco' ? 'eco' : 'high'))
  const [theme, setTheme] = useState<'graphite' | 'black'>(() => (localStorage.getItem('mango.theme') === 'black' ? 'black' : 'graphite'))

  const [queue, setQueue] = useState<Item[]>([])
  const [idx, setIdx] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [pos, setPos] = useState(0)
  // Позиция меняется 4 раза в секунду, а pos живёт в корне: каждое setPos
  // перерисовывало всё дерево, включая список до 4700 строк. На экране видна
  // только секунда — по ней и обновляемся.
  const posSecRef = useRef(-1)
  const [dur, setDur] = useState(0)
  const [volume, setVolume] = useState(0.85)
  const [big, setBig] = useState(false)
  const [videoId, setVideoId] = useState('')
  const [videoThumb, setVideoThumb] = useState('')
  const [lyrics, setLyrics] = useState<{ t: number; text: string }[]>([])
  const [sim, setSim] = useState<{ artist: string; title: string; score: number }[]>([])

  // история прослушиваний: подтягиваем при старте
  // hideAi в зависимостях: тумблер меняет то, что отдаёт хаб, поэтому данные
  // перезапрашиваем, а не только фильтруем уже загруженное на клиенте.
  useEffect(() => {
    hubHistory(20).then((r) => setHist(r.length ? r : localHist())).catch(() => setHist(localHist()))
    hubSearches().then(setSHist).catch(() => {})
    hubWeekly(18).then(setWeekly).catch(() => {})
    hubTaste().then(setTaste).catch(() => {})
    hubMix(20).then(setMix).catch(() => {})
  }, [hideAi])

  // прогреваем звук следующих треков, чтобы play не ждал yt-dlp
  useEffect(() => {
    if (!queue.length) return
    // Готовим ТРИ трека вперёд — именно ФАЙЛЫ: прогрев ссылки не помогал,
    // /yt-audio всё равно перезапускал yt-dlp на ~4.6 с.
    // Три, а не восемь: при канале ~3 МБ/с докачка делит полосу с играющим
    // треком. Три — это ~9 МБ, следующий трек нужен через минуты, и прогрев
    // успевает. Восемь в чате №23 забирали полосу и первый трек ждал 10 с.
    for (let i = idx + 1; i < Math.min(idx + 4, queue.length); i++) {
      const it = queue[i]
      if (it?.songId || !it?.title) continue
      hubWarm(it.artist || '', it.title).catch(() => {})
    }
    // Первый клик раньше всегда был холодным: грелись только СЛЕДУЮЩИЕ треки,
    // а тот, по которому человек кликнет, — нет. Замер 2026-12-12 на холодном
    // хабе: первый клик 4.1 с (резолв 3.8 с + отдача 1.0 с), второй 2.2 с.
    // Пока ничего не играет, полосу делить не с кем, поэтому греем и текущий:
    // к моменту клика файл уже на диске и играет за 0.02 с.
    if (!playing) {
      const cur = queue[idx]
      if (cur && !cur.songId && cur.title) hubWarm(cur.artist || '', cur.title).catch(() => {})
    }
  }, [queue, idx, playing])

  // прогреваем обложки следующих треков, чтобы в плеере не было пустых квадратов
  useEffect(() => {
    if (!queue.length) return
    for (let i = idx; i < Math.min(idx + 5, queue.length); i++) {
      const cover = queue[i]?.cover
      if (cover) { const im = new Image(); im.src = cover }
    }
  }, [queue, idx])
  const [closed, setClosed] = useState<Record<string, boolean>>({})
  const toggleRail = (id: string) => setClosed((m) => ({ ...m, [id]: !m[id] }))
  const [hist, setHist] = useState<{ artist: string; title: string; cover?: string; songId?: string; ymId?: string; source?: string; scUrl?: string }[]>([])
  const [lyrPlain, setLyrPlain] = useState('')
  const [lyrActive, setLyrActive] = useState(-1)
  const lyrRef = useRef<HTMLDivElement | null>(null)

  const [likes, setLikes] = useState<Record<string, boolean>>({})
  const [eqOpen, setEqOpen] = useState(false)
  const [eqOn, setEqOn] = useState(false)
  const [eq, setEq] = useState<number[]>(() => {
    try {
      const v = JSON.parse(localStorage.getItem('mango.eq') || '[]')
      return Array.isArray(v) && v.length === 10 && v.every((x) => Number.isFinite(Number(x))) ? v.map(Number) : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
    } catch { return [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }
  })
  const [pre, setPre] = useState<number>(() => { try { return Number(localStorage.getItem('mango.pre') || 1) || 1 } catch { return 1 } })
  const [dislikes, setDislikes] = useState<Record<string, boolean>>({})
  // Артисты и языки, которые человек убрал. Отдельно от трековых дизлайков:
  // ключи живут в разных пространствах имён (artist, lang, track).
  const [artistBans, setArtistBans] = useState<string[]>([])
  const [langBans, setLangBans] = useState<string[]>([])
  const [accent, setAccent] = useState<string>(() => { try { return localStorage.getItem('mango.accent') || DEFAULT_ACCENT } catch { return DEFAULT_ACCENT } })
  const [shuffleOn, setShuffleOn] = useState(false)
  const [repeat, setRepeat] = useState<'off' | 'all' | 'one'>('off')
  const [recent, setRecent] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('mango.recent') || '[]') } catch { return [] } })
  const [dl, setDl] = useState<Dl[]>([])
  const [dlOpen, setDlOpen] = useState(false)

  const [stations, setStations] = useState<{ id: string; name: string; kind: string; image: string; color?: string }[]>([])
  const [waveLoading, setWaveLoading] = useState(false)
  const [ymAuthed, setYmAuthed] = useState(false)
  // Отдельно от ymAuthed: токен бывает на месте, а доступ мёртвым.
  const [ymState, setYmState] = useState<YmState>('unknown')
  const [ymCode, setYmCode] = useState('')
  const [ymUrl, setYmUrl] = useState('')
  const [ymLink, setYmLink] = useState('')

  const audio = useRef<HTMLAudioElement | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)
  /** Плейлист, в который попадут файлы, выбранные через «Загрузить с ПК». */
  const pendingPl = useRef<string | null>(null)

  // WebView2 восстанавливает scrollTop при старте — сбрасываем, иначе hero уезжает под шапку.
  useEffect(() => { const el = contentRef.current; if (el) el.scrollTop = 0 }, [tab, plOpen?.id, likedOpen])
  const ctxRef = useRef<AudioContext | null>(null)
  const filtersRef = useRef<BiquadFilterNode[]>([])
  const gainRef = useRef<GainNode | null>(null)
  // Поправка громкости текущего трека (1 = без поправки). Отдельно от `pre`:
  // pre — ручка пользователя, она не должна сбрасываться при смене трека.
  const normRef = useRef(1)
  // true, когда играет волна или станция: там превью запрещено (см. onError).
  const stationModeRef = useRef(false)
  const recentRef = useRef<string[]>([])
  recentRef.current = recent
  const queryRef = useRef('')
  queryRef.current = query
  const srcKeyRef = useRef('')
  const failCountRef = useRef(0)
  const startRef = useRef<{ key: string; at: number }>({ key: '', at: 0 })
  const retryRef = useRef<{ key: string; n: number }>({ key: '', n: 0 })
  /** Сейчас играет 30-секундное превью, а не полный трек. */
  const previewRef = useRef(false)
  /** Ключ трека, который играет файлом из кэша: стрим для него — запасной путь. */
  const streamFallbackRef = useRef<string>('')
  const [reloadTick, setReloadTick] = useState(0)
  const stallRef = useRef<number | undefined>(undefined)
  const searchReqRef = useRef(0)
  const current = queue[idx]

  // пишем трек в историю прослушиваний
  useEffect(() => {
    if (!current?.title) return
    const entry = { artist: current.artist || '', title: current.title, cover: current.cover, songId: current.songId, ymId: current.ymId, source: current.source, scUrl: current.scUrl }
    // Пишем на старте трека, поэтому скипнутый трек тоже остаётся в «Недавних».
    // Локальная копия — на случай, когда хаб недоступен.
    try {
      const k = (x: HistRow) => ((x.artist || '') + '|' + (x.title || '')).toLowerCase()
      const next = [entry, ...localHist().filter((x) => k(x) !== k(entry))].slice(0, 20)
      localStorage.setItem('mango.hist', JSON.stringify(next))
      setHist((h) => (h.length ? h : next))
    } catch { /* нет хранилища — не беда */ }
    hubHistoryAdd(entry)
      .then(() => hubHistory(20).then(setHist).catch(() => {}))
      .catch(() => {})
  }, [current?.key])

  // «похоже по звуку» — локальные векторы из hub (/local/similar)
  useEffect(() => {
    const c = current
    if (!c?.songId || !c.title) { setSim([]); return }
    let alive = true
    hubLocalSimilar(c.artist || '', c.title, 10).then((list) => { if (alive) setSim(list) }).catch(() => {})
    return () => { alive = false }
  }, [current?.songId, current?.title, current?.artist])
  const queueRef = useRef(queue)
  queueRef.current = queue
  // Флаги догрузки волны: один запрос в полёте, признак «каталог кончился» и
  // отложенный next(), который ждёт порцию, потому что очередь уже доиграла.
  const topUpRef = useRef(false)
  const waveDeadRef = useRef(false)
  const pendingNextRef = useRef(false)
  // Соль волны: своя на каждый запуск. Догрузка идёт с той же солью, чтобы
  // порция продолжала ту же волну, а «Обновить» начинает новую.
  const waveSaltRef = useRef(0)
  const newSalt = () => Date.now() % 2147483647
  // Действия плеера в ref: медиа-клавиши и горячие клавиши регистрируются
  // один раз, поэтому им нужны свежие next/prev/seek, а не замыкание
  // первого рендера. Обновляется в конце тела компонента.
  const playerActionsRef = useRef({
    next: (_fromUser?: boolean) => {},
    prev: (_fromUser?: boolean) => {},
    playNext: (_it: PickItem) => {},
    setPlaying: (_v: boolean) => {},
    seekBy: (_sec: number) => {},
    seekTo: (_sec: number) => {},
  })

  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(''), 6000); return () => clearTimeout(t) }, [note])
  useEffect(() => { try { localStorage.setItem('mango.eq', JSON.stringify(eq)) } catch { /* ignore */ } }, [eq])
  useEffect(() => { try { localStorage.setItem('mango.pre', String(pre)) } catch { /* ignore */ } }, [pre])
  useEffect(() => { try { localStorage.setItem('mango.recent', JSON.stringify(recent.slice(-80))) } catch { /* ignore */ } }, [recent])
  useEffect(() => { if (current?.key) setRecent((r) => [...r.filter((x) => x !== current.key), current.key]) }, [current?.key])
  // Медиа-клавиши: клавиатура, наушники, панель ОС, экран блокировки.
  // Раньше выставлялись только метаданные, а обработчиков не было — кнопки
  // play/next на клавиатуре и в наушниках не работали вообще. Обработчики
  // читают playerActionsRef, поэтому не пересоздаются на каждый рендер и не
  // держат устаревшую очередь.
  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    const ms = navigator.mediaSession
    if (current) {
      try {
        ms.metadata = new MediaMetadata({ title: current.title, artist: current.artist, artwork: current.cover ? [{ src: current.cover, sizes: '512x512', type: 'image/jpeg' }] : [] })
      } catch { /* ignore */ }
    }
    const act = (fn: () => void) => { try { fn() } catch { /* ignore */ } }
    const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
      ['play', () => act(() => playerActionsRef.current.setPlaying(true))],
      ['pause', () => act(() => playerActionsRef.current.setPlaying(false))],
      ['stop', () => act(() => playerActionsRef.current.setPlaying(false))],
      ['previoustrack', () => act(() => playerActionsRef.current.prev(true))],
      ['nexttrack', () => act(() => playerActionsRef.current.next(true))],
      ['seekbackward', (d) => act(() => playerActionsRef.current.seekBy(-((d && d.seekOffset) || 10)))],
      ['seekforward', (d) => act(() => playerActionsRef.current.seekBy((d && d.seekOffset) || 10))],
      ['seekto', (d) => act(() => playerActionsRef.current.seekTo((d && d.seekTime) || 0))],
    ]
    for (const [name, fn] of handlers) {
      try { ms.setActionHandler(name, fn) } catch { /* действие не поддерживается */ }
    }
    return () => {
      for (const [name] of handlers) {
        try { ms.setActionHandler(name, null) } catch { /* ignore */ }
      }
    }
  }, [current?.key])

  // Состояние для панели ОС: иначе кнопка на экране блокировки врёт.
  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    try { navigator.mediaSession.playbackState = playing ? 'playing' : 'paused' } catch { /* ignore */ }
  }, [playing])

  // --- bootstrap ---
  const mountedRef = useRef(true)
  // StrictMode монтирует эффект дважды: без повторного true после cleanup
  // флаг оставался false и setOnline не срабатывал никогда.
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false } }, [])
  /** Библиотека грузится отдельно от остального: её нужно уметь перезапросить. */
  async function loadLibrary() {
    const okPing = await ping()
    if (!mountedRef.current) return
    setOnline(okPing)
    if (!okPing) return
    try {
      // Без .catch(() => []): сбой не должен выглядеть как пустая библиотека.
      // Раньше reject превращался в fulfilled [] → setLib([]) стирал список
      // молча, и ни ошибки, ни «Повторить» не появлялось (баг 2026-12-10).
      const res = await Promise.allSettled([albumList('random', 18), playlists(), getAllSongs(), getStarred()])
      if (!mountedRef.current) return
      const [a, p, songs, st] = res
      if (a.status === 'fulfilled') setAlbums(a.value)
      if (p.status === 'fulfilled') setPls(p.value)
      if (songs.status === 'fulfilled') {
        setLib(songs.value)
        setLibError('')
      } else {
        // Прежний список оставляем: показать «0 треков» при живом сервере — хуже ошибки.
        setLibError('Библиотека не загрузилась: ' + (String((songs.reason && songs.reason.message) || songs.reason || 'сеть')))
      }
      if (st.status === 'fulfilled') {
        const starList = st.value
        const map: Record<string, boolean> = {}
        for (const s of starList) map[s.id] = true
        setStars(map)
        setLikedList(starList)
      }
      if (res.every((x) => x.status === 'rejected')) setNote('Navidrome не отдал библиотеку')
    } catch (e) { setNote(String(e)) }
  }
  useEffect(() => { loadLibrary() }, [])

  useEffect(() => {
    let alive = true
    const tick = async () => {
      const ok = await hubHealth()
      if (!alive) return
      setHubOk(ok)
      const sc = await hubSchema()
      if (alive) setSchemaError(sc.error)
      // Сервис мог не подняться: тогда библиотека пустая не потому, что пустая.
      const sv = await hubServices()
      if (alive) setServiceProblem(describeServiceProblem(sv))
    }
    tick(); const id = setInterval(tick, 12000)
    return () => { alive = false; clearInterval(id) }
  }, [])

  useEffect(() => {
    (async () => {
      const st = await ymStatus()
      setYmAuthed(!!st.authed)
      setYmState(st.state || (st.authed ? 'ok' : 'none'))
      if (st.code) setYmCode(st.code)
      if (st.url) setYmUrl(st.url)
      setStations(await hubStations())
    })()
  }, [])

  // --- suggestions ---
  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) { setSugg([]); return }
    if (!suggOpen) return
    const t = setTimeout(async () => {
      const r = await hubSuggest(q)
      if (q !== queryRef.current) return
      setSugg(r.slice(0, 10))
    }, 160)
    return () => clearTimeout(t)
  }, [query, suggOpen])

  // --- audio graph / eq ---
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
      gain.gain.value = pre
      const comp = ctx.createDynamicsCompressor()
      comp.threshold.value = -3
      comp.ratio.value = 12
      comp.attack.value = 0.003
      comp.release.value = 0.25
      src.connect(filters[0])
      for (let i = 0; i < filters.length - 1; i++) filters[i].connect(filters[i + 1])
      filters[filters.length - 1].connect(gain)
      gain.connect(comp)
      comp.connect(ctx.destination)
      gainRef.current = gain
      ctxRef.current = ctx
      filtersRef.current = filters
    } catch { /* без эквалайзера */ }
  }
  useEffect(() => {
    if (eqOn) ensureGraph()
    filtersRef.current.forEach((f, i) => { f.gain.value = eqOn ? eq[i] : 0 })
    if (gainRef.current) gainRef.current.gain.value = pre * normRef.current
  }, [eq, eqOn, pre])

  // настройки в localStorage + тема на корне
  useEffect(() => { try { localStorage.setItem('mango.crossfade', String(crossfade)) } catch { /* ignore */ } }, [crossfade])
  useEffect(() => { try { localStorage.setItem('mango.quality', quality) } catch { /* ignore */ } }, [quality])
  useEffect(() => { try { localStorage.setItem('mango.theme', theme); document.documentElement.dataset.theme = theme } catch { /* ignore */ } }, [theme])
  // акцент: пишем в localStorage и красим корень — переживает перезапуск
  useEffect(() => {
    try { localStorage.setItem('mango.accent', accent) } catch { /* ignore */ }
    const root = document.documentElement
    root.style.setProperty('--accent', accent)
    root.style.setProperty('--mango', accent)
    root.style.setProperty('--grad', 'linear-gradient(100deg, color-mix(in srgb, ' + accent + ' 72%, #fff) 0%, ' + accent + ' 100%)')
    root.style.setProperty('--grad-soft', 'linear-gradient(150deg, color-mix(in srgb, ' + accent + ' 14%, transparent), color-mix(in srgb, ' + accent + ' 6%, transparent))')
  }, [accent])
  // дизлайки с хаба: кнопка помнит состояние между перезапусками
  useEffect(() => {
    hubDislikes().then((list) => {
      const m: Record<string, boolean> = {}
      const bans: string[] = []
      const langs: string[] = []
      for (const x of list) {
        if (x.scope === 'artist') { bans.push(String(x.artist || '').toLowerCase()); continue }
        if (x.scope === 'lang') { langs.push(String(x.lang || '').toLowerCase()); continue }
        m[dislikeKeyOf(x.artist, x.title)] = true
      }
      setDislikes(m)
      setArtistBans(bans)
      setLangBans(langs)
    }).catch(() => {})
  }, [])

  // --- playback core ---
  useEffect(() => {
    if (!current) return
    let cancel = false
    posSecRef.current = -1
    setPos(0)
    setDur(0)
    srcKeyRef.current = ''
    previewRef.current = false
    if (retryRef.current.key !== current.key) retryRef.current = { key: current.key, n: 0 }
    ;(async () => {
      try {
        let url = ''
        // Поправка громкости: спрашиваем ДО старта, а не после. Ответ локальный
        // и дешёвый (паспорт файла), зато громкость не прыгнет через полсекунды
        // после начала — прыжок слышен хуже, чем 20 мс ожидания.
        normRef.current = 1
        if (current.artist && current.title) {
          const g = await hubGain(current.artist, current.title).catch(() => null)
          if (cancel) return
          if (g && Number.isFinite(g.factor) && g.factor > 0) {
            normRef.current = g.factor
            if (gainRef.current) gainRef.current.gain.value = pre * normRef.current
          }
        }
        if (current.songId) {
          url = streamUrl(current.songId)
        } else if (current.scUrl) {
          // SoundCloud: полный трек, а не 30-секундное превью.
          url = hubScStreamUrl(current.scUrl)
        } else if (current.ymId) {
          // у Яндекса сначала прямой поток, yt-audio — только фолбэк
          try { url = await hubStreamUrl(current.ymId) } catch { url = '' }
          if (cancel) return
        }
        // Файл из дискового кэша — раньше прямого стрима.
        // Замер 2026-12-05: googlevideo отдаёт 29 КБ/с (режет провайдер), а yt-dlp
        // качает тот же трек на 180 КБ/с. Стрим на 29 КБ/с не набирает буфер,
        // зависает и падает на 30-секундное превью. Файл качается один раз и
        // потом играет с диска мгновенно, а /yt-warm готовит следующие треки.
        if (!url && current.artist && current.title) {
          url = hubAudioUrl(current.artist, current.title, quality)
          // Дальше — прямой стрим только как запасной путь: он быстрее отдаёт
          // первые байты, но на медленном канале обрывается.
          streamFallbackRef.current = current.key
        }
        // В станции/волне превью не играем: там есть следующий трек.
        if (!url && current.preview && !stationModeRef.current) {
          url = current.preview
          // Превью помечаем: 30 секунд против 4 минут — это не прослушивание.
          // Раньше превью доигрывало до конца и писало finish с весом 1.0,
          // то есть учило модель «обожаю», хотя человек слышал обрывок.
          previewRef.current = true
          setNote('Полный трек не нашёлся — играю превью')
        }
        if (cancel || !url || !audio.current) return
        srcKeyRef.current = current.key
        // внешние потоки идём через хаб: без CORS Web Audio (эквалайзер) глушит звук
        audio.current.src = /^https?:\/\/127\.0\.0\.1:4540/.test(url) ? url : 'http://127.0.0.1:4540/audio?u=' + encodeURIComponent(url)
        audio.current.volume = volume
        if (playing) {
          ensureGraph()
          ctxRef.current?.resume()
          const a = audio.current
          if (crossfade > 0) {
            a.volume = 0
            const target = volume
            const t0 = performance.now()
            const ramp = () => {
              const k = Math.min(1, (performance.now() - t0) / (crossfade * 1000))
              a.volume = Math.max(0, Math.min(1, target * k))
              if (k < 1) requestAnimationFrame(ramp)
            }
            requestAnimationFrame(ramp)
          }
          a.play().catch((e) => { if (e?.name !== 'AbortError') setPlaying(false) })
        }
      } catch (e) { setNote('Не удалось включить: ' + String(e).slice(0, 90)) }
    })()
    return () => { cancel = true }
  }, [current?.key, reloadTick])

  useEffect(() => { if (!audio.current) return; audio.current.volume = volume }, [volume])
  useEffect(() => {
    if (!audio.current) return
    if (playing) {
      if (srcKeyRef.current !== current?.key) return
      ctxRef.current?.resume()
      audio.current.play().catch((e) => { if (e?.name !== 'AbortError') setPlaying(false) })
    }
    else audio.current.pause()
  }, [playing, current?.key])

  // --- lyrics ---
  useEffect(() => {
    if (!big || !current) return
    let alive = true
    setLyrics([]); setLyrPlain(''); setLyrActive(-1)
    ;(async () => {
      const l = await getLyrics(current.artist, current.title, current.duration)
      if (!alive) return
      if (l?.synced) {
        const parsed: { t: number; text: string }[] = []
        for (const raw of l.synced.split(String.fromCharCode(10))) {
          const mm = raw.match(/\[(\d+):(\d+(?:\.\d+)?)\]/)
          if (!mm) continue
          const text = raw.replace(/\[[^\]]*\]/g, '').trim()
          if (text) parsed.push({ t: Number(mm[1]) * 60 + Number(mm[2]), text })
        }
        parsed.sort((a, b) => a.t - b.t)
        if (parsed.length) { setLyrics(parsed); return }
      }
      setLyrPlain(l?.plain || 'Текст не найден')
    })()
    return () => { alive = false }
  }, [big, current?.key])

  useEffect(() => {
    if (!lyrics.length) return
    let active = -1
    for (let i = 0; i < lyrics.length; i++) if (lyrics[i].t <= pos + 0.3) active = i
    if (active !== lyrActive) {
      setLyrActive(active)
      const el = lyrRef.current?.querySelector('[data-on="1"]') as HTMLElement | null
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }
  }, [pos, lyrics.length])

  // Источник волны: свой контур или свой + фонд. Выбор переживает перезапуск.
  const [waveScope, setWaveScope] = useState<'all' | 'own' | 'new'>(() => {
    const v = localStorage.getItem('mango.waveScope')
    return v === 'own' || v === 'new' ? v : 'all'
  })
  useEffect(() => { localStorage.setItem('mango.waveScope', waveScope) }, [waveScope])
  // Затравка волны: трек, от которого играет волна. null — обычная волна по вкусу.
  // Затравка волны. kind нужен, чтобы отличать «волна по треку» от «по плейлисту»:
  // у плейлиста нет артиста, а подпись и кикер у них разные.
  const [waveSeed, setWaveSeed] = useState<{ kind: 'track' | 'playlist' | 'station'; artist: string; title: string; cover?: string; scUrl?: string; playlistId?: string; stationId?: string } | null>(() => {
    // Очередь живёт только в памяти: заход в приложение её обнуляет. Затравку
    // помним, чтобы новая волна продолжилась от того же трека или плейлиста.
    try {
      const v = JSON.parse(localStorage.getItem('mango.waveSeed') || 'null')
      return v && (v.kind === 'track' || v.kind === 'playlist' || v.kind === 'station') && v.title ? v : null
    } catch { return null }
  })
  // Актуальная затравка для listen(): это обычная функция в замыкании, и
  // waveSeed из состояния в ней устаревает. Тот же приём, что у recentRef.
  const waveSeedRef = useRef<{ kind: string; stationId?: string } | null>(null)
  waveSeedRef.current = waveSeed
  // Волна — это очередь, которую можно продолжать. Флаг нужен, чтобы догрузка
  // не подмешивала /wave в плейлист или в результаты поиска.
  const [waveQueue, setWaveQueue] = useState(false)
  // Ставим ref синхронно вместе с состоянием. Через useEffect нельзя: эффект
  // воспроизведения объявлен РАНЬШЕ и на первом треке станции успел бы
  // отработать со старым значением — превью на первом треке проскочило бы.
  const setStationMode = (v: boolean) => { stationModeRef.current = v; setWaveQueue(v) }

  // Ползунок новизны: 0 — строго по вкусу, 1 — исследовать. Переживает перезапуск.
  const [novelty, setNovelty] = useState<number>(() => waveNovelty())
  useEffect(() => { setWaveNovelty(novelty) }, [novelty])
  useEffect(() => {
    try {
      if (waveSeed) localStorage.setItem('mango.waveSeed', JSON.stringify(waveSeed))
      else localStorage.removeItem('mango.waveSeed')
    } catch { /* нет хранилища — не беда */ }
  }, [waveSeed])

  // --- wave ---
  async function startWave(seed?: string, scopeArg?: 'all' | 'own' | 'new') {
    setWaveSeed(null)
    waveSaltRef.current = newSalt()
    setWaveLoading(true)
    try {
      const rep = await hubWaveDetail(24, seed, scopeArg || waveScope, novelty, undefined, waveSaltRef.current)
      // Шаг деградации показываем только когда он был: обычная волна молчит.
      setWaveDegraded(rep.degraded)
      if (!rep.results.length) {
        // Сбой и пустота — разные вещи: при сбое волна не «закончилась», её надо повторить.
        setWaveError(rep.error || '')
        // Хаб сам скажет, что делать, если пусто по-настоящему (каталог и библиотека пусты).
        setNote(rep.error || (scopeArg === 'new' || waveScope === 'new' ? 'Новых треков не осталось — всё уже слушал' : 'Волна пуста — нет треков с векторами'))
        return
      }
      const items = rep.results.map(hubToItem)
      const fresh = items.filter((x) => !recentRef.current.includes(x.key))
      setQueue(fresh.length >= 8 ? fresh : items)
      waveDeadRef.current = false
      setWaveError('')
      setStationMode(true)
      setIdx(0); setPlaying(true); setTab('wave')
    } finally { setWaveLoading(false) }
  }

  /** «Моя волна по треку»: похожее на конкретный трек, даже если его нет на диске. */
  async function startWaveByTrack(artist: string, title: string, cover?: string, scUrl?: string) {
    if (!title) return
    waveSaltRef.current = newSalt()
    setWaveLoading(true)
    setNote('Собираю волну по треку…')
    try {
      // scUrl — только для треков SoundCloud: у них нет каталожного вектора,
      // хаб считает его по самому файлу. Для остальных параметр пустой.
      const r = await hubWaveSeed(artist, title, 24, waveScope, novelty, scUrl, undefined, waveSaltRef.current)
      if (!r.length) { setNote('Не нашёл похожих на этот трек'); return }
      setWaveSeed({ kind: 'track', artist, title, cover, scUrl })
      // Волна по треку идёт своим путём — старая пометка деградации к ней не относится.
      setWaveDegraded(null)
      waveDeadRef.current = false
      setStationMode(true)
      setQueue(r.map(hubToItem)); setIdx(0); setPlaying(true); setTab('wave')
      setNote('')
    } catch { setNote('Не получилось собрать волну по треку') } finally { setWaveLoading(false) }
  }

  // Онбординг спрашиваем у хаба: выбор переживает перезапуск, а не живёт в localStorage.
  useEffect(() => {
    hubOnbStatus().then((s) => { if (!s.done) setOnbDone(false) }).catch(() => {})
  }, [])

  // Мастер первого запуска: показываем, только если хабу не хватает настроек.
  // Hub недоступен — молчим: это не повод требовать пароль.
  //
  // Но «молчим» не значит «спрашиваем один раз». Окно строится раньше, чем
  // поднимается хаб (в lib.rs сервисы запускаются потоками и не ждутся), а
  // первый старт — это SEA-exe плюс миграция схемы. Один запрос в этот момент
  // получал null, setupDone оставался true, и мастер не появлялся до
  // перезапуска приложения: новый человек видел пустой интерфейс без единой
  // подсказки, что делать. Поэтому опрашиваем, пока хаб не ответит.
  useEffect(() => {
    let alive = true
    let tries = 0
    const MAX_TRIES = 40 // ~60 с: холодный старт с миграцией укладывается с запасом
    const ask = () => {
      hubSetupConfig().then((c) => {
        if (!alive) return
        if (!c) {
          if (++tries < MAX_TRIES) setTimeout(ask, 1500)
          return
        }
        const blocking = Array.isArray(c.missing) ? c.missing.length : 0
        const hints = Array.isArray(c.suggest) ? c.suggest.length : 0
        if (blocking || hints) setSetupDone(false)
      }).catch(() => {
        if (alive && ++tries < MAX_TRIES) setTimeout(ask, 1500)
      })
    }
    ask()
    return () => { alive = false }
  }, [])

  // Популярное: список стран берём один раз, чарт — при открытии вкладки и смене страны.
  // Хабу отдаём кэш на час, поэтому переключение туда-обратно не дёргает источник.
  useEffect(() => {
    hubChartCountries().then((list) => { if (list.length) setChartCountries(list) }).catch(() => {})
  }, [])

  useEffect(() => {
    if (tab !== 'charts') return
    let alive = true
    setChartLoading(true)
    hubCharts(chartCountry, 50)
      .then((r) => { if (alive) setChart(r) })
      .catch(() => { if (alive) setChart({ country: chartCountry, countryName: '', results: [], error: 'чарт недоступен' }) })
      .finally(() => { if (alive) setChartLoading(false) })
    return () => { alive = false }
  }, [tab, chartCountry])

  /**
   * Догрузка волны: тот же источник, что собрал очередь, плюс всё уже сыгранное
   * в exclude. Хаб ранжирует детерминированно, поэтому без exclude следующая
   * порция была бы теми же 24 треками.
   */
  async function topUpWave() {
    if (topUpRef.current || waveDeadRef.current) return
    topUpRef.current = true
    const before = queueRef.current
    const exclude = before.slice(-200).map((x) => (x.artist || '') + '|' + (x.title || ''))
    try {
      // Общая волна идёт через detail: у неё есть error, и сбой больше не
      // выглядит как «треков больше нет». Станция и плейлист дают только список,
      // поэтому для них пустоту проверяем живостью хаба ниже.
      let r: HubMedia[] = []
      let fail = ''
      if (waveSeed?.kind === 'station' && waveSeed.stationId) r = await hubStation(waveSeed.stationId, 24, exclude)
      else if (waveSeed?.kind === 'playlist' && waveSeed.playlistId) r = await hubWavePlaylist(waveSeed.playlistId, 24, exclude)
      else if (waveSeed?.kind === 'track') r = await hubWaveSeed(waveSeed.artist, waveSeed.title, 24, waveScope, novelty, waveSeed.scUrl, exclude, waveSaltRef.current)
      else {
        const rep = await hubWaveDetail(24, undefined, waveScope, novelty, exclude, waveSaltRef.current)
        r = rep.results
        fail = rep.error || ''
      }
      const seen = new Set(before.map((x) => x.key))
      const lastKey = before[before.length - 1]?.key
      // Повтор через день — норма, один и тот же трек подряд — уже нет.
      const add = r.map(hubToItem).filter((x) => !seen.has(x.key) && x.key !== lastKey)
      if (!add.length) {
        // Сбой не убивает волну: флаг ставим только когда хаб жив и правда пуст.
        if (!fail) fail = (await hubHealth()) ? '' : 'Хаб не отвечает'
        if (fail) { setWaveError(fail); setNote(fail + ' — волна продолжится, когда он вернётся'); return }
        // Условие выхода обязательно: пустой ответ не должен дёргать хаб снова.
        waveDeadRef.current = true
        if (pendingNextRef.current) { pendingNextRef.current = false; setPlaying(false) }
        setNote('Волна закончилась — новых треков больше нет')
        return
      }
      setWaveError('')
      setQueue((q) => [...q, ...add])
      if (pendingNextRef.current) {
        pendingNextRef.current = false
        setIdx(before.length)
        setPlaying(true)
      }
    } finally { topUpRef.current = false }
  }

  // За 3 трека до конца: холодный /wave идёт около 2 с, на стыке это была бы пауза.
  useEffect(() => {
    if (!waveQueue || waveDeadRef.current || !queue.length) return
    if (queue.length - idx > 3) return
    void topUpWave()
  }, [idx, queue.length, waveQueue])

  /** Событие в /listen: одна попытка, ошибки глотаем — старый хаб не должен мешать. */
  function listen(it: Item | undefined, type: 'start' | 'finish' | 'skip' | 'like' | 'dislike', at?: number, total?: number) {
    if (!it) return
    // Станция едет вместе с событием: по ней станция запоминает, что на ней
    // слушают, и в следующий раз начинает с этого. Обычная волна — без id.
    hubListen({
      type, key: it.key, songId: it.songId, ymId: it.ymId, artist: it.artist, title: it.title, pos: at, dur: total,
      station: waveSeedRef.current?.kind === 'station' ? waveSeedRef.current.stationId : undefined,
      // Превью не участвует во вкусе: 30 с дают ratio 1.0, и finish получал
      // полный вес, как за дослушанный трек целиком.
      preview: previewRef.current || undefined,
    })
  }
  /** start — один раз на включение: первый timeupdate>0 или onPlaying. */
  /** Показать позицию, но не чаще раза в секунду: см. posSecRef. */
  function showPos(t: number, force = false) {
    const sec = Math.floor(Number(t) || 0)
    if (!force && sec === posSecRef.current) return
    posSecRef.current = sec
    setPos(Number(t) || 0)
  }

  function markStart(at: number) {
    if (!current || srcKeyRef.current !== current.key) return
    const now = Date.now()
    if (startRef.current.key === current.key) return
    startRef.current = { key: current.key, at: now }
    listen(current, 'start', at, dur || current.duration)
  }
  /** skip — ушли раньше 30 с, трек не доиграл. */
  function skipEarly(it: Item | undefined) {
    const a = audio.current
    if (!it || !a || startRef.current.key !== it.key) return
    if (a.ended) return
    const t = a.currentTime || 0
    if (t >= 30) return
    listen(it, 'skip', t, a.duration || it.duration)
  }

  function playItem(list: Item[], i: number) {
    if (current && list[i]?.key !== current.key) skipEarly(current)
    setQueue(list); setIdx(i); setPlaying(true)
    // Не волна: догрузка не должна подмешивать сюда треки из /wave.
    setStationMode(false)
  }
  function next(fromUser = false) {
    if (!queue.length) return
    if (current?.ymId && playing) hubFeedback(current.ymId, 'trackFinished')
    if (repeat === 'one') { if (audio.current) { audio.current.currentTime = 0; audio.current.play().catch(() => {}) } return }
    if (fromUser === true) skipEarly(current)
    if (!shuffleOn && repeat === 'off' && idx === queue.length - 1) {
      // Волна не кончается: догружаем следующую порцию и идём дальше.
      // Обычная очередь (плейлист, поиск) по-прежнему встаёт на последнем треке.
      if (waveQueue && !waveDeadRef.current) {
        pendingNextRef.current = true
        void topUpWave()
        return
      }
      setPlaying(false); return
    }
    setIdx((i) => {
      if (!shuffleOn) return (i + 1) % queue.length
      if (queue.length < 2) return i
      let j = i
      while (j === i) j = Math.floor(Math.random() * queue.length)
      return j
    })
    setPlaying(true)
  }

  function prev(fromUser = false) {
    if (!queue.length) return
    if (audio.current && audio.current.currentTime > 4) { audio.current.currentTime = 0; return }
    if (fromUser === true) skipEarly(current)
    setIdx((i) => (i - 1 + queue.length) % queue.length); setPlaying(true)
  }

  /**
   * «Играть следующим» — та кнопка, которой нет у Spotify и на отсутствие
   * которой жалуются чаще всего. Ставит трек СРАЗУ ПОСЛЕ текущего, а не в
   * конец очереди. Если трек уже есть в очереди — переносит его, не дублируя.
   */
  function playNext(it: PickItem) {
    const key = String(it.key || ((it.artist || '') + '|' + (it.title || '')))
    const curKey = queue[idx]?.key
    if (curKey && key === curKey) { setNote('Этот трек уже играет'); return }
    const asItem: Item = {
      key,
      title: it.title || '',
      artist: it.artist || '',
      cover: it.cover,
      songId: it.songId,
      preview: it.preview,
      source: (it as { source?: string }).source,
    }
    const without = queue.filter((x) => x.key !== key)
    const curPos = curKey ? without.findIndex((x) => x.key === curKey) : -1
    const at = curPos >= 0 ? curPos + 1 : without.length
    const nextQueue = [...without.slice(0, at), asItem, ...without.slice(at)]
    const nextIdx = curKey ? nextQueue.findIndex((x) => x.key === curKey) : at
    setQueue(nextQueue)
    if (nextIdx >= 0) setIdx(nextIdx)
    setNote('Следующим: ' + (it.title || 'трек'))
  }

  // Обновляем ref после объявления функций (они хойстятся, но ссылки на
  // state нужны свежие — поэтому присваивание идёт на каждом рендере).
  playerActionsRef.current = {
    next: (u?: boolean) => next(u),
    prev: (u?: boolean) => prev(u),
    playNext,
    setPlaying: (v: boolean) => setPlaying(v),
    seekBy: (sec: number) => {
      const a = audio.current
      if (!a || !Number.isFinite(a.duration)) return
      a.currentTime = Math.max(0, Math.min(a.duration - 0.25, (a.currentTime || 0) + sec))
    },
    seekTo: (sec: number) => {
      const a = audio.current
      if (!a || !Number.isFinite(a.duration)) return
      a.currentTime = Math.max(0, Math.min(a.duration - 0.25, sec))
    },
  }

  /** Перемешать: перетасовываем хвост очереди после текущего трека. */
  function toggleShuffle() {
    const on = !shuffleOn
    setShuffleOn(on)
    if (!on) { setNote('Перемешивание выключено'); return }
    const tail = queue.slice(idx + 1)
    for (let i = tail.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      const t = tail[i]; tail[i] = tail[j]; tail[j] = t
    }
    setQueue([...queue.slice(0, idx + 1), ...tail])
    setNote('Перемешано: ' + tail.length + ' треков')
  }

  /** «Перемешать всё»: тасуем библиотеку и запускаем очередь с нуля. */
  function shuffleAll() {
    if (!libItems.length) return
    const arr = [...libItems]
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      const t = arr[i]; arr[i] = arr[j]; arr[j] = t
    }
    setShuffleOn(true)
    setStationMode(false)
    setQueue(arr); setIdx(0); setPlaying(true); setTab('library')
    setNote('Перемешано всё: ' + arr.length + ' треков')
  }
  function seek(e: React.MouseEvent<HTMLDivElement>) {
    const r = e.currentTarget.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width))
    if (audio.current && dur) audio.current.currentTime = ratio * dur
  }
  /** Клавиатура сик-бара: ←/→ ±5 с, Home/End. */
  function seekKey(e: React.KeyboardEvent<HTMLDivElement>) {
    const total = dur || current?.duration || 0
    const el = audio.current
    if (!el || !total) return
    let t = el.currentTime
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') t += 5
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') t -= 5
    else if (e.key === 'Home') t = 0
    else if (e.key === 'End') t = total
    else return
    e.preventDefault()
    el.currentTime = Math.max(0, Math.min(total, t))
    showPos(el.currentTime, true)
  }
  /** Поток умер или завис: сбрасываем play, объясняем причину и идём дальше. */
  /** Пустая очередь + play = запустить волну: иначе кнопка только щёлкает флагом и молчит. */
  function togglePlayOrStart() {
    if (!current) {
      // Волна заново — но от сохранённой затравки, если она была.
      if (waveSeed?.kind === 'station' && waveSeed.stationId) void playStation({ id: waveSeed.stationId, name: waveSeed.title })
      else if (waveSeed?.kind === 'playlist' && waveSeed.playlistId) void waveByPlaylist({ id: waveSeed.playlistId, name: waveSeed.title } as Playlist)
      else if (waveSeed?.kind === 'track') void startWaveByTrack(waveSeed.artist, waveSeed.title, waveSeed.cover, waveSeed.scUrl)
      else void startWave()
      return
    }
    setPlaying((p) => !p)
  }

  function failAudio(msg: string) {
    if (stallRef.current) clearTimeout(stallRef.current)
    const key = current?.key || ''
    // поток каталога/волны может ещё готовиться на хабе (503 busy): до 3 переподключений
    // В станции — одно: там 3 попытки дали бы 12 с тишины перед пропуском,
    // а следующий трек уже готов. Превью мы убрали, значит ждать нечего.
    const maxRetries = stationModeRef.current ? 1 : 3
    if (key && !current?.songId) {
      if (retryRef.current.key !== key) retryRef.current = { key, n: 0 }
      if (retryRef.current.n < maxRetries) {
        retryRef.current.n++
        setNote(msg + ' — переподключаюсь')
        setPlaying(true)
        window.setTimeout(() => setReloadTick((t) => t + 1), 4000)
        return
      }
    }
    setPlaying(false)
    setNote(msg)
    // не уходим в вечный скип, если вся очередь мертва
    if (++failCountRef.current > Math.max(1, queue.length)) { setNote('Потоки недоступны — стоп'); return }
    next()
  }

  async function toggleLike() {
    if (!current) return
    const on = !likes[current.key]
    setLikes((m) => ({ ...m, [current.key]: on }))
    if (on) listen(current, 'like', pos, dur || current.duration)
    if (current.ymId && on) await hubFeedback(current.ymId, 'like')
    setNote(on ? 'Волна запомнит: «' + current.title + '»' : 'Лайк убран')
  }
  /**
   * Дизлайк артиста целиком.
   *
   * Трековый дизлайк требует выщёлкать каждый трек отдельно, а человек обычно
   * имеет в виду «этого артиста не надо». Кнопка переключает состояние: второй
   * клик возвращает артиста в волну.
   */
  async function toggleArtistBan(artist: string) {
    const name = String(artist || '').trim()
    if (!name) return
    const key = name.toLowerCase()
    const on = artistBans.includes(key)
    if (on) {
      await hubUndislike({ artist: name, scope: 'artist' })
      setArtistBans((list) => list.filter((x) => x !== key))
      setNote('Артист снова в волне')
    } else {
      await hubDislike({ artist: name, scope: 'artist' })
      setArtistBans((list) => [...list, key])
      setNote(name + ' больше не появится в волне')
    }
  }

  /** То же для языка: он не пропадает, а опускается в выдаче. */
  async function toggleLangBan(lang: string, label: string) {
    const code = String(lang || '').trim().toLowerCase()
    if (!code) return
    const on = langBans.includes(code)
    if (on) {
      await hubUndislike({ lang: code, scope: 'lang' })
      setLangBans((list) => list.filter((x) => x !== code))
      setNote(label + ' снова в волне')
    } else {
      await hubDislike({ lang: code, scope: 'lang' })
      setLangBans((list) => [...list, code])
      setNote(label + ' реже в волне')
    }
  }

  async function dislike() {
    if (!current) return
    const key = dislikeKeyOf(current.artist, current.title)
    const on = !dislikes[key]
    setDislikes((m) => ({ ...m, [key]: on }))
    if (on) {
      listen(current, 'dislike', pos, dur || current.duration)
      if (current.ymId) await hubFeedback(current.ymId, 'dislike')
      if (current.artist || current.title) await hubDislike({ artist: current.artist, title: current.title })
      setLikes((m) => ({ ...m, [current.key]: false }))
      setNote('Дизлайк: «' + current.title + '» не попадётся в миксе, пока не уберёшь дизлайк')
      return
    }
    if (current.artist || current.title) await hubUndislike({ artist: current.artist, title: current.title })
    setNote('Вернём в рекомендации: «' + current.title + '»')
  }

  /** Лайк не только текущему треку: на экранах ≤1200 кнопка ♥ в плеере скрыта,
   *  и единственный вход в «Нравится» — меню трека. */
  async function likeItem(it: Item) {
    const on = !likes[it.key]
    setLikes((m) => ({ ...m, [it.key]: on }))
    if (on) listen(it, 'like', 0, it.duration)
    if (it.ymId && on) await hubFeedback(it.ymId, 'like')
    setNote(on ? 'Волна запомнит: «' + (it.title || '') + '»' : 'Лайк убран')
  }

  // --- search ---
  async function runSearch() {
    const q = query.trim()
    if (!q) return
    const rid = ++searchReqRef.current
    setSuggOpen(false); setSugg([]); setTab('search'); setNote('ищу…')
    // Три состояния вместо одного: ищем / пусто / сбой. Раньше сбой
    // выглядел как «ничего не найдено» — и человек считал, что не так назвал трек.
    setSearchBusy(true); setSearchErr(''); setSearched(true)
    try {
      // Локальная библиотека идёт первой и НЕ через hubSearch: хаб отдаёт только
      // каталог (/search → catalogSearch), а файлы, которые уже лежат на диске,
      // в выдаче не появлялись вовсе. Симптом: ищешь трек, который у тебя есть,
      // получаешь каталожную запись без songId, кликаешь — и улетаешь в YouTube,
      // где её нет (RONVXER — SO SOO FUNK: 502 за 8 с при живом локальном файле).
      // searchSongsDeep уже написан в api.ts ровно под это и нигде не вызывался.
      const local = await searchSongsDeep(q).catch(() => [])
      if (rid !== searchReqRef.current) return
      const localItems = local.map((s) => ({
        id: 's:' + s.id,
        title: s.title || '',
        artist: s.artist || '',
        duration: s.duration,
        songId: s.id,
        cover: s.coverArt ? coverUrl(s.coverArt) : '',
        source: 'local',
      }))
      setResults(localItems)
      if (localItems.length) setNote('в библиотеке: ' + localItems.length + ' — подтягиваю каталог…')
      const fast = await hubSearch(q)
      if (rid !== searchReqRef.current) return
      // Локальное не затираем: каталожные записи того же трека без songId только
      // мешают — человек кликнет «не в библиотеке» вместо своего файла.
      const localKeys = new Set(localItems.map((x) => normWords(x.artist) + '|' + normWords(x.title)))
      const fastClean = fast.filter((x) => !localKeys.has(normWords(x.artist) + '|' + normWords(x.title)))
      setResults([...localItems, ...fastClean])
      setNote('в библиотеке ' + localItems.length + ' · каталог ' + fastClean.length + ' — подтягиваю youtube…')
      const slow = await hubSearchYT(q)
      if (rid !== searchReqRef.current) return
      setResults([...localItems, ...fastClean, ...slow.filter((x) => !fastClean.some((y) => y.id === x.id))])
      setNote('библиотека ' + localItems.length + ' · каталог ' + fastClean.length + ' · youtube ' + slow.length)
      hubSearchAdd(q).then(() => hubSearches().then(setSHist).catch(() => {})).catch(() => {})
    } catch (e: any) {
      if (rid !== searchReqRef.current) return
      const msg = String((e && e.message) || e)
      setSearchErr(msg)
      setNote(msg)
    } finally { if (rid === searchReqRef.current) setSearchBusy(false) }
  }

  async function download(h: HubMedia) {
    const id = String(h.id)
    setDl((d) => [...d.filter((x) => x.id !== id), { id, title: h.title || '', artist: h.artist || '', pct: 0, status: 'running' }])
    setDlOpen(true)
    try {
      const jobId = await hubDownload(h)
      // Пропуски считаем: хаб выкидывает задачи через 10 минут (JOB_TTL), и без
      // счётчика опрос крутился до конца сессии каждые 1.2 с.
      let miss = 0
      const timer = setInterval(async () => {
        const j = (await hubJobs()).find((x) => x.id === jobId)
        if (!j) { miss += 1; if (miss >= 5) clearInterval(timer); return }
        miss = 0
        setDl((d) => d.map((x) => (x.id === id ? { ...x, pct: j.progress ?? (j.status === 'done' ? 100 : x.pct), status: j.status } : x)))
        if (j.status === 'done' || j.status === 'error') {
          clearInterval(timer)
          if (j.status === 'done') { getAllSongs().then(setLib).catch(() => {}); setNote('Скачано: ' + h.artist + ' — ' + h.title) }
          else setNote(j.log)
        }
      }, 1200)
    } catch (e) {
      setDl((d) => d.map((x) => (x.id === id ? { ...x, status: 'error' } : x)))
      setNote(String(e))
    }
  }
  const dlActive = dl.filter((x) => x.status === 'running').length

  // --- playlists ---
  async function openPlaylist(p: Playlist) {
    setPlOpen(p); setTab('playlists'); setPlQuery(''); setSongOpen(null)
    // Старый список чистим до запроса: иначе при открытии нового плейлиста
    // секунду висят треки предыдущего.
    setPlSongs([])
    try { setPlSongs(await playlistSongs(p.id)) } catch (e) { setNote(String(e)) }
  }
  function newPlaylist() {
    setAskInput({
      title: 'Новый плейлист',
      value: '',
      placeholder: 'Например, «Ночная дорога»',
      ok: 'Создать',
      run: async (v) => {
        const name = v.trim()
        if (!name) return
        try { await createPlaylist(name); setPls(await playlists()); setNote('Плейлист «' + name + '» создан') } catch (e) { setNote(String(e)) }
      },
    })
  }

  /** Переименование своим полем: window.prompt выбивался из темы. */
  function renamePlaylistAsk(p: Playlist) {
    setAskInput({
      title: 'Название плейлиста',
      hint: 'Enter — сохранить, Esc — отмена',
      value: p.name,
      ok: 'Сохранить',
      run: async (v) => {
        const name = v.trim()
        if (!name || name === p.name) return
        try {
          await renamePlaylist(p.id, name)
          setPls(await playlists())
          setPlOpen((cur) => (cur && cur.id === p.id ? { ...cur, name } : cur))
          setNote('Плейлист переименован')
        } catch (e) { setNote(String(e)) }
      },
    })
  }

  /** Своя обложка плейлиста — тем же полем, без системного prompt. */
  function playlistCoverAsk(p: Playlist) {
    setAskInput({
      title: 'Своя обложка',
      hint: 'Ссылка на картинку. Пусто — вернуть автоматическую (последний трек)',
      value: '',
      placeholder: 'https://…',
      ok: 'Сохранить',
      run: async (v) => {
        try {
          await setPlaylistCover(p.id, v.trim())
          setCoverVer((x) => x + 1)
          setNote(v.trim() ? 'Обложка обновлена' : 'Вернул автоматическую обложку')
        } catch (e) { setNote(String(e)) }
      },
    })
  }

  /** Играть плейлист прямо с карточки, не открывая его. */
  async function playPlaylist(p: Playlist) {
    try {
      const items = (await playlistSongs(p.id)).map(songToItem)
      if (!items.length) { setNote('В плейлисте пока нет треков'); return }
      playItem(items, 0)
    } catch (e) { setNote(String(e)) }
  }

  /** Открыть страницу трека: собрать все версии из библиотеки, каталога и ютуба. */
  async function openSong(artist: string, title: string, cover?: string, songId?: string) {
    if (!title) return
    setSongOpen({ artist, title, cover, songId })
    setVerFilter('all')
    setVersions([])
    setVerBusy(true)
    try { contentRef.current?.scrollTo({ top: 0 }) } catch { /* ignore */ }
    const base = baseTitle(title) || title
    const want = normWords(base)
    const seen = new Map<string, Item>()
    const put = (it: Item) => {
      if (!it.title || seen.has(it.key)) return
      // Чужие песни не нужны: сверяем название без пометки версии.
      // Одного вхождения мало: «POLYCHROME» от другого артиста — не версия
      // «MONTAGEM POLYCHROME». Поэтому короткое имя должно покрывать
      // хотя бы 60% длинного, иначе это другая песня.
      const t = normWords(baseTitle(it.title))
      if (!t) return
      const short = t.length <= want.length ? t : want
      const long = t.length <= want.length ? want : t
      const covers = long.includes(short) && short.length >= long.length * 0.6
      if (t !== want && !covers) return
      seen.set(it.key, it)
    }
    try {
      // 1) своя библиотека — то, что уже на диске
      for (const s of lib) put(songToItem(s))
      // 2) каталог и внешние источники
      try {
        const [cat, yt] = await Promise.all([hubSearch((base + ' ' + (artist || '')).trim()), hubSearchYT(base)])
        for (const h of [...cat, ...yt]) put(hubToItem(h))
      } catch { /* источники не ответили — покажем хотя бы библиотеку */ }
      setVersions([...seen.values()])
    } finally {
      // В finally: исключение выше раньше оставляло «ищу версии…» навсегда.
      setVerBusy(false)
    }
  }

  /** Весь плейлист сразу после текущего трека или в конец очереди.
   *  Треки тянем по id: меню плейлиста открывается и с карточки в списке,
   *  где plItems относится к другому (или вовсе не открытому) плейлисту. */
  async function enqueuePlaylist(mode: 'next' | 'end', pl?: Playlist) {
    const items = pl
      ? (await playlistSongs(pl.id).catch(() => [] as Song[])).map(songToItem)
      : plItems.slice()
    if (!items.length) { setNote('В плейлисте пока нет треков'); return }
    if (mode === 'end') {
      setQueue((q) => [...q, ...items])
      setNote(items.length + ' треков в конце очереди')
      return
    }
    const curKey = queue[idx]?.key
    const keys = new Set(items.map((x) => x.key))
    const rest = queue.filter((x) => !keys.has(x.key))
    const at = curKey ? rest.findIndex((x) => x.key === curKey) + 1 : rest.length
    const nextQ = [...rest.slice(0, at), ...items, ...rest.slice(at)]
    setQueue(nextQ)
    if (curKey) { const ni = nextQ.findIndex((x) => x.key === curKey); if (ni >= 0) setIdx(ni) }
    setNote('Плейлист играет следующим')
  }

  /** Скопировать треки одного плейлиста в другой (не перенос, копия). */
  async function copyPlaylistTo(from: Playlist, to: Playlist) {
    const songs = await playlistSongs(from.id).catch(() => [] as Song[])
    if (!songs.length) { setNote('Копировать нечего'); return }
    setNote('Копирую ' + songs.length + ' треков в «' + to.name + '»…')
    let ok = 0
    for (const s of songs) {
      try {
        if (String(s.id || '').startsWith('cat:')) {
          await addCatalogToPlaylist(to.id, {
            id: String(s.id).slice(4), artist: s.artist, title: s.title, album: s.album,
            cover: s.cover, preview: s.preview, duration: s.duration,
          }, to.name)
        } else {
          await addToPlaylist(to.id, s.id)
        }
        ok++
      } catch { /* один трек не влез — остальные всё равно копируем */ }
    }
    setPls(await playlists().catch(() => pls))
    setNote('Скопировано ' + ok + ' из ' + songs.length + ' в «' + to.name + '»')
  }

  /** «Моя волна по плейлисту»: хаб усредняет векторы треков. */
  async function waveByPlaylist(p: Playlist) {
    setWaveLoading(true)
    setNote('Собираю волну по плейлисту…')
    try {
      const r = await hubWavePlaylist(p.id, 24)
      if (!r.length) { setNote('Не хватило данных: у треков плейлиста нет векторов'); return }
      // Затравка нужна и здесь: иначе снять волну по плейлисту можно было только
      // полной пересборкой, а откуда она взялась — нигде не видно.
      setWaveDegraded(null)
      setWaveSeed({
        kind: 'playlist',
        artist: '',
        title: p.name,
        cover: 'http://127.0.0.1:4540/playlist-cover?id=' + encodeURIComponent(p.id),
        playlistId: p.id,
      })
      waveDeadRef.current = false
      setStationMode(true)
      setQueue(r.map(hubToItem)); setIdx(0); setPlaying(true); setTab('wave'); setSongOpen(null)
      // Тост не нужен: источник волны уже виден в кикере и в затравке рядом с кнопкой.
      setNote('')
    } catch { setNote('Не получилось собрать волну по плейлисту') } finally { setWaveLoading(false) }
  }

  /** Перестановка треков: порядок хранит хаб, Subsonic так не умеет. */
  function reorderPl(fromKey: string, toKey: string) {
    if (!plOpen || fromKey === toKey) return
    const items = plItems.slice()
    const from = items.findIndex((x) => x.key === fromKey)
    const to = items.findIndex((x) => x.key === toKey)
    if (from < 0 || to < 0) return
    const [moved] = items.splice(from, 1)
    items.splice(to, 0, moved)
    const byKey = new Map(plSongs.map((s) => [songToItem(s).key, s]))
    const next = items.map((x) => byKey.get(x.key)).filter((s): s is Song => Boolean(s))
    // Скрытые ИИ-треки не теряем — они уезжают в хвост.
    const shown = new Set(items.map((x) => x.key))
    for (const s of plSongs) if (!shown.has(songToItem(s).key)) next.push(s)
    setPlSongs(next)
    void setPlaylistOrder(plOpen.id, next.map((s) => String(s.id)), plOpen.name).catch((e) => setNote(String(e)))
  }
  async function addTo(p: Playlist, song: Song) {
    try {
      if (String(song.id || '').startsWith('cat:')) {
        // Каталожный трек: сохраняем ссылку, ничего не качаем.
        await addCatalogToPlaylist(p.id, {
          id: String(song.id).slice(4),
          artist: song.artist,
          title: song.title,
          album: song.album,
          cover: song.cover,
          preview: song.preview,
          duration: song.duration,
        }, p.name)
      } else {
        await addToPlaylist(p.id, song.id)
      }
      setNote(song.title + ' → ' + p.name)
    } catch (e) { setNote(String(e)) }
  }

  /** Добавить в плейлист: локальный сразу, каталожный — сначала скачать. */
  async function addToChosen(p: Playlist, item: PickItem) {
    setPlPick(null)
    if (item.songId) { await addTo(p, { id: item.songId, title: item.title } as Song); return }
    // Каталожный трек не качаем — кладём ссылку в плейлист.
    if (String(item.key || '').startsWith('cat:')) {
      try {
        await addCatalogToPlaylist(p.id, {
          id: String(item.key).slice(4),
          artist: item.artist,
          title: item.title,
          cover: (item as any).cover,
          preview: (item as any).preview,
        }, p.name)
        setNote(item.title + ' → ' + p.name)
        try { setPlSongs(await playlistSongs(p.id)) } catch { /* ignore */ }
      } catch (e) { setNote(String(e)) }
      return
    }
    if (!item.mediaId) { setNote('Нет источника для скачивания'); return }
    setNote('Качаю «' + item.title + '» для плейлиста…')
    try {
      const jobId = await hubDownload({ id: item.mediaId, title: item.title, artist: item.artist } as any)
      let done = false
      for (let i = 0; i < 200; i++) {
        await new Promise((res) => setTimeout(res, 1500))
        const j = (await hubJobs()).find((x) => x.id === jobId)
        if (!j) break
        if (j.status === 'error') { setNote('Не скачалось: ' + (j.log || '')); return }
        if (j.status === 'done') { done = true; break }
      }
      if (!done) { setNote('Скачивание не завершилось'); return }
      const all = await getAllSongs().catch(() => [] as Song[])
      setLib(all)
      const want = item.title.toLowerCase().trim()
      const song = all.find((s) => (s.title || '').toLowerCase().trim() === want)
        || all.find((s) => (s.title || '').toLowerCase().includes(want))
        || all.find((s) => want.includes((s.title || '').toLowerCase().trim()) && (s.title || '').length > 3)
      if (!song) { setNote('Скачано, но в библиотеке не нашлось'); return }
      await addTo(p, song)
    } catch (e) { setNote(String(e)) }
  }

  function openPick(item: PickItem, x: number, y: number) {
    setCtxMenu(null)
    setPlPickAt({ x, y })
    setPlPick(item)
  }

  function openCtx(e: React.MouseEvent, item: PickItem, extra: Partial<CtxState> = {}) {
    e.preventDefault()
    e.stopPropagation()
    setPlPick(null)
    setCtxMenu({ x: e.clientX, y: e.clientY, item, kind: 'track', ...extra })
  }
  /** Меню от кнопки «⋯»: позиция считается от её прямоугольника, а не от курсора. */
  function openCtxAt(el: HTMLElement | null, item: PickItem, extra: Partial<CtxState> = {}) {
    setPlPick(null)
    const r = el ? el.getBoundingClientRect() : null
    setCtxMenu({
      x: r ? r.right : 0,
      y: r ? r.bottom + 6 : 0,
      up: r ? r.top - 6 : 0,
      anchor: 'button',
      item,
      kind: 'track',
      ...extra,
    })
  }
  async function toggleStar(s: Song) {
    const v = !stars[s.id]
    setStars((m) => ({ ...m, [s.id]: v }))
    // «Мне нравится» держит свой список: без синхронной правки лайкнутый трек
    // появлялся там только после перезагрузки библиотеки, а снятый — не исчезал.
    setLikedList((list) => (v
      ? (list.some((x) => x.id === s.id) ? list : [s, ...list])
      : list.filter((x) => x.id !== s.id)))
    try { await setStar(s.id, v) } catch {
      setStars((m) => ({ ...m, [s.id]: !v }))
      setLikedList((list) => (v
        ? list.filter((x) => x.id !== s.id)
        : (list.some((x) => x.id === s.id) ? list : [s, ...list])))
    }
  }

  // --- import ---
  async function runYmImport() {
    const link = ymLink.trim(); if (!link) return
    const r = await ymImport(link, 0)
    if (r.error) { setNote(r.error); return }
    setNote('Импорт: ' + (r.title || '') + ', треков ' + (r.count ?? 0))
    let miss = 0
    const t = setInterval(async () => {
      const j: any = (await hubJobs()).find((x) => x.id === r.jobId)
      // Задача пропала из /jobs — это не повод опрашивать вечно.
      if (!j) { miss += 1; if (miss >= 5) clearInterval(t); return }
      miss = 0
      if (j.status === 'done' || j.status === 'error') { clearInterval(t); getAllSongs().then(setLib).catch(() => {}); setNote(j.log || 'готово') }
      else setNote('импорт ' + (j.progress ?? 0) + '%')
    }, 2500)
  }
  async function importFiles(files: FileList) {
    const AUDIO = /\.(mp3|flac|m4a|aac|ogg|opus|wav)$/i
    const ok = Array.from(files).filter((f) => /^audio\//.test(f.type) || AUDIO.test(f.name))
    if (!ok.length) { setNote('Это не аудио'); return }
    setNote('загружаю ' + ok.length + ' файлов…')
    for (const f of ok) {
      const dataUrl = await new Promise<string>((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsDataURL(f) })
      try { await saveAudioFile(f.name, dataUrl) } catch { /* skip */ }
    }
    await new Promise((r) => setTimeout(r, 2500))

    const target = pendingPl.current
    pendingPl.current = null
    const want = ok.map((f) => normName(f.name)).filter(Boolean)

    // Библиотека наполняется асинхронно: до ~8 с ждём, пока новые треки появятся в getAllSongs.
    let all: Song[] = []
    let found: Song[] = []
    for (let i = 0; i < 5; i++) {
      all = await getAllSongs().catch(() => [] as Song[])
      found = all.filter((s) => want.includes(normName(s.title || '')))
      if (found.length || !target) break
      if (i < 4) await new Promise((r) => setTimeout(r, 1500))
    }
    if (all.length) setLib(all)
    if (!target) { setNote('готово'); return }
    if (!found.length) { setNote('Файлы загружены в библиотеку, но совпадений по имени не нашлось — треки можно добавить в плейлист вручную'); return }
    let added = 0
    for (const s of found) {
      try { await addToPlaylist(target, s.id); added++ } catch { /* skip */ }
    }
    try { setPlSongs(await playlistSongs(target)) } catch { /* skip */ }
    try { setPls(await playlists()) } catch { /* skip */ }
    setNote(added ? 'В плейлист добавлено: ' + added + ' из ' + ok.length : 'Не удалось добавить файлы в плейлист')
  }

  // --- stations ---
  const moods = useMemo(() => stations.filter((s) => s.kind === 'mood').slice(0, 14), [stations])
  const genres = useMemo(() => stations.filter((s) => s.kind === 'genre').slice(0, 14), [stations])
  const acts = useMemo(() => stations.filter((s) => s.kind === 'activity').slice(0, 14), [stations])
  // Языковые станции: отдельная полка, потому что это не жанр и не настроение.
  const langs = useMemo(() => stations.filter((s) => s.kind === 'lang').slice(0, 6), [stations])
  // Эпохи: полка по десятилетиям выпуска. Хаб отдаёт только те десятилетия,
  // где год известен у достаточного числа треков — пустой «90-х» не бывает.
  const eras = useMemo(() => stations.filter((s) => s.kind === 'era').slice(0, 8), [stations])
  async function playStation(st: { id: string; name: string }) {
    setTab('wave'); setNote('станция «' + st.name + '»…')
    const r = await hubStation(st.id, 24)
    if (!r.length) { setNote('Станция пуста'); return }
    const items = r.map(hubToItem)
    const fresh = items.filter((x) => !recentRef.current.includes(x.key))
    setQueue(fresh.length >= 8 ? fresh : items)
    // Станция — такая же продолжаемая очередь, как волна: догружаем тем же id.
    setWaveDegraded(null)
    setWaveSeed({ kind: 'station', artist: '', title: st.name, stationId: st.id })
    waveDeadRef.current = false
    setStationMode(true)
    setIdx(0); setPlaying(true)
    setNote('')
  }

  /** Строка трека — не кнопка, но с клавиатуры должна работать как кнопка. */
  const rowKeys = (fn: () => void) => ({
    role: 'button' as const,
    tabIndex: 0,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); fn() }
    },
  })

  // --- shortcuts ---
  // Space — пауза; ←/→ — перемотка 5 с, Shift+←/→ — 30 с; N/P — следующий/
  // предыдущий; ↑/↓ — громкость; M — выключить/включить звук.
  // Раньше работали только Space и Escape.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) return
      // Кнопки исключать нельзя: Chromium фокусирует их на mousedown, и после
      // любого клика Space/←/→/N/P/M переставали работать, а Space заново
      // нажимал последнюю кнопку вместо паузы.
      if (el && el.closest && el.closest('input,textarea,[contenteditable],[role="menu"],[role="textbox"]')) return
      const step = e.shiftKey ? 30 : 5
      switch (e.code) {
        case 'Space':
          // Нативный клик по сфокусированной кнопке важнее: иначе Space делал два дела сразу.
          if (el && el.closest && el.closest('button,[role="button"]')) return
          e.preventDefault(); setPlaying((v) => !v); return
        case 'Escape': setBig(false); setEqOpen(false); setDlOpen(false); return
        case 'ArrowRight': e.preventDefault(); playerActionsRef.current.seekBy(step); return
        case 'ArrowLeft': e.preventDefault(); playerActionsRef.current.seekBy(-step); return
        case 'ArrowUp': e.preventDefault(); setVolume((v) => Math.min(1, Math.round((v + 0.05) * 100) / 100)); return
        case 'ArrowDown': e.preventDefault(); setVolume((v) => Math.max(0, Math.round((v - 0.05) * 100) / 100)); return
        case 'KeyN': playerActionsRef.current.next(true); return
        case 'KeyP': playerActionsRef.current.prev(true); return
        case 'KeyM': setVolume((v) => (v > 0 ? 0 : 0.8)); return
        default: return
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Библиотека — единственный список с тегами файла, поэтому фильтр ИИ живёт здесь.
  useEffect(() => {
    setNoAi(hideAi)
    void hubAiMarks().then((keys) => setAiKeys(new Set(keys)))
  }, [hideAi])

  /** Трек считается ИИ, если помечен вручную или по тегам файла. */
  const isAiItem = useCallback((it: { artist?: string; title?: string; ai?: boolean }) => {
    if (it.ai) return true
    return aiKeys.has(aiKeyOf(it.artist, it.title))
  }, [aiKeys])

  /**
   * Тумблер включили, пока играет помеченный ИИ-трек: уходим на следующий.
   *
   * Очередь индексируется по idx, поэтому вырезать элементы на ходу нельзя —
   * иначе сдвинутся указатели и текущий трек поедет. Пропускаем по одному.
   * Если в очереди вообще нет не-ИИ треков, не дёргаемся: иначе бесконечный цикл.
   */
  // Решение вынесено в rebuildQueueForAi (tools/ai-marks.mjs) и покрыто тестами:
  // в headless-браузере audio.play() падает, playing остаётся false, и проверить
  // скип «вживую» нельзя — а логику проверить нужно.
  useEffect(() => {
    if (!hideAi || !queue.length) return
    const r = rebuildQueueForAi(queue, idx, isAiItem)
    if (!r.skipped) return
    setQueue(r.queue)
    setIdx(r.idx)
    setPlaying(true)
  }, [hideAi, queue, idx, isAiItem])

  /** Пометка/снятие пометки ИИ: пишем в хаб, состояние берём из ответа. */
  async function toggleAiMark(it: { artist?: string; title?: string }) {
    if (!it.title) return
    const on = aiKeys.has(aiKeyOf(it.artist, it.title))
    try {
      const keys = on ? await hubAiMarkRemove(it) : await hubAiMarkAdd(it)
      setAiKeys(new Set(keys))
    } catch (e) { setNote(String(e)) }
  }

  const libItems = useMemo(() => lib.map((s) => {
    const it = songToItem(s)
    const own = coverMap[coverKeyOf(it.artist, it.title)]
    return own ? { ...it, cover: own } : it
  }).filter((it) => !(hideAi && (it.ai || aiKeys.has(aiKeyOf(it.artist, it.title))))), [lib, coverMap, hideAi, aiKeys])
  const mixItems = useMemo<(Item & { reason?: string })[]>(
    () => (mix?.results ?? []).filter((m) => !(hideAi && aiKeys.has(aiKeyOf(m.artist, m.title)))).map((m) => ({
      key: 'mx:' + (m.songId || (m.artist || '') + '|' + (m.title || '')),
      title: m.title || '',
      artist: m.artist || '',
      songId: m.songId,
      // Без обложки карточка рисует монограмму — хаб её уже отдаёт, терялась здесь.
      cover: m.cover || '',
      reason: m.reason,
      why: m.why,
    })),
    [mix, hideAi, aiKeys],
  )
  const plItems = useMemo(() => plSongs.map(songToItem).filter((it) => !(hideAi && (it.ai || aiKeys.has(aiKeyOf(it.artist, it.title))))), [plSongs, hideAi, aiKeys])
  // Поиск внутри плейлиста: слова ищутся по «название + исполнитель», все сразу.
  const plShown = useMemo(() => {
    const q = normWords(plQuery)
    if (!q) return plItems
    const words = q.split(' ').filter(Boolean)
    return plItems.filter((it) => {
      const hay = normWords((it.title || '') + ' ' + (it.artist || ''))
      return words.every((w) => hay.includes(w))
    })
  }, [plItems, plQuery])
  // Закреплённые показываем только те, что реально существуют: плейлист могли удалить.
  const pinnedList = useMemo(() => pinned.map((id) => pls.find((p) => p.id === id)).filter((p): p is Playlist => Boolean(p)), [pinned, pls])
  // Версии трека: фильтр по типу + порядок «оригинал, slowed, speed up, …».
  const songVersions = useMemo(() => {
    const rank = (it: Item) => VERSION_ORDER.indexOf(versionKind(it.title)) * 10 + (it.songId ? 0 : 2)
    return versions.filter((v) => verFilter === 'all' || versionTags(v.title).includes(verFilter)).slice().sort((a, b) => rank(a) - rank(b))
  }, [versions, verFilter])
  const plTotal = useMemo(() => plSongs.reduce((sum, s) => sum + (Number(s.duration) || 0), 0), [plSongs])
  // Чарт в элементы плеера. songId нет: треки не из библиотеки, играем через yt-dlp
  // (механизм тот же, что у волны). Обложка есть сразу — фид её отдаёт.
  const chartItems = useMemo<Item[]>(
    () => (chart?.results ?? []).map((t) => ({
      key: t.id || 'chart:' + (t.artist || '') + '|' + (t.title || ''),
      title: t.title || '',
      artist: t.artist || '',
      cover: t.cover || '',
      source: 'charts',
      reason: t.rank ? '№' + t.rank + ' в ' + (chart?.countryName || 'топе') : undefined,
    })),
    [chart],
  )
  const liked = !!current && !!likes[current.key]
  const disliked = !!current && !!dislikes[dislikeKeyOf(current.artist, current.title)]

  const PlayGlyph = ({ size = 20 }: { size?: number }) => (
    <span key={playing ? 'pause' : 'play'} className="pop" style={{ display: 'grid', placeItems: 'center' }}>
      {playing ? <Pause size={size} fill="currentColor" strokeWidth={STROKE} /> : <Play size={size} fill="currentColor" strokeWidth={STROKE} />}
    </span>
  )

  return (
    <div className="shell">
      {!setupDone && (
        <Setup
          onDone={() => {
            setSetupDone(true)
            setNote('Настройки сохранены')
          }}
        />
      )}
      {setupDone && !onbDone && (
        <Onboarding
          onDone={(c: OnboardingChoice) => {
            try { localStorage.setItem('onb-choice', JSON.stringify(c)) } catch { /* ignore */ }
            setOnbDone(true)
            setNote('Вкус собран — волна учитывает твой выбор')
          }}
        />
      )}
      <aside className="side">
        <div className="brand">
          <div className="brand-orb">🥭</div>
          <div>
            <div className="brand-name">MANGO</div>
            <div className="brand-sub">music</div>
          </div>
        </div>
        <nav className="nav">
          {NAV.map((n) => (
            <button key={n.id} className={'nav-btn' + (tab === n.id ? ' on' : '')} onClick={() => { setTab(n.id); setSugg([]); setSongOpen(null) }}>
              <n.icon size={18} strokeWidth={STROKE} /> <span>{n.label}</span>
            </button>
          ))}
        </nav>
        {pinnedList.length > 0 && (
          <>
            <div className="nav-label">Закреплённые</div>
            <div className="side-pins">
              {pinnedList.map((p) => (
                <div key={p.id} className={'side-pin' + (plOpen?.id === p.id ? ' on' : '')}>
                  <button className="side-pin-main" onClick={() => { void openPlaylist(p) }} data-tip={p.name} aria-label={'Открыть плейлист «' + p.name + '»'}>
                    <span className="side-pin-art" style={{ backgroundImage: "url('http://127.0.0.1:4540/playlist-cover?id=" + encodeURIComponent(p.id) + "&v=" + coverVer + "')" }} />
                    <span className="side-pin-name">{p.name}</span>
                  </button>
                  <button className="side-pin-x" aria-label={'Открепить «' + p.name + '»'} data-tip="Открепить" onClick={() => togglePin(p.id)}><X size={13} strokeWidth={STROKE} /></button>
                </div>
              ))}
            </div>
          </>
        )}
        <div className="side-foot">
          <button className="settings-btn" onClick={() => setSettingsOpen(true)}><Settings size={16} strokeWidth={STROKE} /> <span>Настройки</span></button>
          <div className="dot-row"><span className={'dot ' + (online ? 'ok' : online === false ? 'bad' : '')} /><span>Navidrome</span></div>
          <div className="dot-row"><span className={'dot ' + (hubOk ? 'ok' : hubOk === false ? 'bad' : '')} /><span>Hub</span></div>
          <div className="dot-row" data-tip={ymState === 'expired' ? 'Токен Яндекса истёк — поиск идёт без Яндекса, импорт недоступен. Войди заново в «Импорте»' : ymAuthed ? 'Яндекс подключён' : 'Яндекс не подключён — импорт недоступен'}>
            <span className={'dot ' + (ymState === 'expired' ? 'bad' : ymAuthed ? 'ok' : 'idle')} />
            <span>Яндекс{ymState === 'expired' ? ' — истёк' : ''}</span>
          </div>
        </div>
      </aside>

      <main className="main">
        <UpgradeBanner />
        <div className="top">
          <div className="searchbox">
            <Search size={18} strokeWidth={STROKE} />
            <input
              value={query}
              placeholder="Трек, исполнитель, настроение…"
              onChange={(e) => { setQuery(e.target.value); setSuggOpen(true) }}
              onFocus={() => setSearchFocus(true)}
              onBlur={() => { setSearchFocus(false); setTimeout(() => setSugg([]), 180) }}
              onMouseLeave={() => setSugg([])}
              onKeyDown={(e) => { if (e.key === 'Enter') { setSuggOpen(false); setSugg([]); runSearch() } if (e.key === 'Escape') { setSuggOpen(false); setSugg([]) } }}
            />
            {searchFocus && !query.trim() && sHist.length > 0 && (
              <div className="sugg">
                {sHist.slice(0, 8).map((q) => (
                  <button key={'h' + q} className="sugg-row" onMouseDown={(e) => e.preventDefault()} onClick={() => { setQuery(q); setSearchFocus(false); setTimeout(() => runSearch(), 30) }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="sugg-title">{q}</div>
                      <div className="sugg-sub">недавний запрос</div>
                    </div>
                  </button>
                ))}
              </div>
            )}
            {suggOpen && sugg.length > 0 && (
              <div className="sugg">
                {sugg.map((s) => (
                  <button key={s.id} className="sugg-row" onClick={() => { setSugg([]); setResults([s]); setTab('search') }}>
                    <div className="cover" style={s.cover ? { backgroundImage: 'url(' + s.cover + ')' } : undefined} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="sugg-title">{s.title}</div>
                      <div className="sugg-sub">{s.artist}</div>
                    </div>
                    <span className="track-dur">{fmt(s.duration)}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <button
            className={'ai-toggle' + (hideAi ? ' on' : '')}
            aria-pressed={hideAi}
            data-tip={hideAi ? 'Помеченные ИИ-треки скрыты везде: библиотека, волна, микс, поиск, чарты' : 'Показывать помеченные ИИ-треки'}
            onClick={() => {
              const next = !hideAi
              // Синхронно, до setState: загрузчики данных объявлены выше этого
              // эффекта и на переключении успевают уйти без флага noAi.
              setNoAi(next)
              setHideAi(next)
              try { localStorage.setItem('hide-ai', next ? '1' : '0') } catch { /* приватный режим */ }
            }}
          >
            <Sparkles size={15} strokeWidth={STROKE} />
            <span>Скрывать ИИ</span>
            <span className="ai-switch" aria-hidden="true" />
          </button>
        </div>

        <div className="content tab-in" ref={contentRef} key={tab}>
          {/* Профиль из будущей версии: не «хаб упал», а «данные новее сборки».
              Показываем постоянной строкой — само это не пройдёт. */}
          {schemaError && <div className="schema-block">{schemaError}</div>}
          {serviceProblem && <div className="schema-block">{serviceProblem}</div>}
          {note && <div className="badge-pill" style={{ display: 'inline-block', marginBottom: 14 }}>{note}</div>}

          {songOpen ? (
            <>
              <div className="song-hero">
                <div className="song-hero-art" style={songOpen.cover ? { backgroundImage: "url('" + songOpen.cover + "')" } : undefined} />
                <div className="song-hero-info">
                  <div className="pl-kicker">Трек</div>
                  <h1 className="pl-hero-title">{songOpen.title}</h1>
                  <div className="pl-hero-sub">{songOpen.artist || 'неизвестный исполнитель'}</div>
                  <div className="pl-hero-meta">
                    {verBusy ? 'ищу версии…' : 'версий: ' + versions.length + ' · в библиотеке: ' + versions.filter((v) => v.songId).length}
                  </div>
                  <div className="pl-hero-actions">
                    <button className="btn btn-primary" disabled={!songVersions.length} onClick={() => songVersions.length && playItem(songVersions, 0)}><Play size={15} strokeWidth={STROKE} /><span>Слушать</span></button>
                    <button className="btn" onClick={() => setSongOpen(null)}><ChevronLeft size={15} strokeWidth={STROKE} /><span>Назад</span></button>
                  </div>
                </div>
              </div>
              {versions.length > 1 && (
                <div className="ver-chips">
                  <button className={'chip' + (verFilter === 'all' ? ' on' : '')} onClick={() => setVerFilter('all')}>Все · {versions.length}</button>
                  {VERSION_ORDER.filter((k) => versions.some((v) => versionTags(v.title).includes(k))).map((k) => (
                    <button key={k} className={'chip' + (verFilter === k ? ' on' : '')} onClick={() => setVerFilter(k)}>{VERSION_LABELS[k]} · {versions.filter((v) => versionTags(v.title).includes(k)).length}</button>
                  ))}
                </div>
              )}
              {verBusy && !versions.length && <div className="empty">Ищу версии…</div>}
              {!verBusy && !songVersions.length && <div className="empty">Версий не нашлось — ни в библиотеке, ни в источниках</div>}
              {songVersions.map((it, i) => (
                <div key={it.key} className="track" {...rowKeys(() => playItem(songVersions, i))} onClick={() => playItem(songVersions, i)} onContextMenu={(e) => openCtx(e, { key: it.key, title: it.title, artist: it.artist, songId: it.songId, cover: it.cover, preview: it.preview })}>
                  <div className="track-num">{current?.key === it.key ? <span className={'eq' + (playing ? '' : ' paused')}><i /><i /><i /><i /></span> : i + 1}</div>
                  <div className="cover" style={it.cover ? { backgroundImage: 'url(' + it.cover + ')' } : undefined} />
                  <div className="track-main">
                    <div className="track-title">{it.title}</div>
                    <div className="track-sub">{it.artist}{it.duration ? ' · ' + fmt(it.duration) : ''}</div>
                  </div>
                  {versionTags(it.title).slice(0, 2).map((k) => (
                    <span key={k} className={'ver-badge k-' + k}>{VERSION_LABELS[k]}</span>
                  ))}
                  <SourceBadge item={it} />
                  <button className="ghost-btn icon-btn" data-tip="Играть следующим" aria-label="Играть следующим" onClick={(e) => { e.stopPropagation(); playNext(it) }}><ListPlus size={16} strokeWidth={STROKE} /></button>
                </div>
              ))}
            </>
          ) : (
          <>

          {tab === 'wave' && (
            <>
              <h1 className="greet">{greetFor()}, <span>что послушаем?</span></h1>
              {/* Hero делает одну работу: личность волны и «играть».
                  Настройки (источник, новизна, пересборка) — отдельной полосой ниже:
                  два ряда кнопок разной высоты давали рваный ритм. */}
              <section
                className="hero"
                onContextMenu={(e) => current && openCtx(e, { key: current.key, title: current.title, artist: current.artist, songId: current.songId, cover: current.cover, preview: current.preview })}
              >
                <div className="hero-art"><span className="hero-art-fill" />{current?.cover && <img className="hero-img" src={current.cover} alt="" decoding="async" onError={(e) => { e.currentTarget.style.opacity = '0' }} />}</div>
                <div className="hero-meta">
                  {/* Честная пометка деградации: волна расширила выдачу — говорим об этом
                      прямо, а не подменяем молча. Живёт в кикере: это про источник волны. */}
                  <div className="hero-kicker">
                    {waveSeed ? (waveSeed.kind === 'playlist' ? 'волна по плейлисту' : waveSeed.kind === 'station' ? 'станция' : 'волна по треку') : 'персональный поток'}
                    {waveDegraded && (
                      <span
                        className="kicker-deg"
                        data-tip="Волна не нашла треков по обычным правилам и расширила поиск. Чем дальше шаг, тем шире выборка."
                      >
                        {' · '}{waveDegraded.label}
                      </span>
                    )}
                  </div>
                  <div className="hero-title">{current ? current.title : 'Моя волна'}</div>
                  <p className="hero-sub">{current ? shortArtists(current.artist) : 'Волна по твоему вкусу — из твоей библиотеки и истории'}</p>
                  <div className="hero-play">
                    {/* Надпись внутри кнопки: кружок без текста не говорил, что он делает. */}
                    <button className="play-wide" data-tip={playing ? 'Выключить' : 'Включить'} aria-label={playing ? 'Выключить' : 'Включить'} onClick={togglePlayOrStart}>
                      <PlayGlyph />
                      <span>{playing ? 'Выключить' : 'Включить'}</span>
                    </button>
                    {waveSeed && (
                      <span
                        className="seed-pill"
                        data-tip={waveSeed.kind === 'playlist' ? 'Волна собрана по плейлисту' : waveSeed.kind === 'station' ? 'Играет станция — волна продолжится сама' : 'Волна собрана по этому треку'}
                      >
                        {waveSeed.cover && <img className="seed-pill-art" src={waveSeed.cover} alt="" />}
                        <span className="seed-pill-txt">{waveSeed.artist ? waveSeed.artist + ' — ' : ''}{waveSeed.title}</span>
                        <button className="seed-pill-x" aria-label="Снять затравку" data-tip="Вернуть обычную волну" onClick={() => startWave()}>×</button>
                      </span>
                    )}
                  </div>
                </div>
              </section>

              {/* Тонкая полоса настроек волны: один ряд, все контролы 40 px. */}
              <div className="wave-bar">
                <span className="wave-scope" role="group" aria-label="Источник волны">
                  <button
                    className={'wave-seg' + (waveScope === 'all' ? ' on' : '')}
                    aria-pressed={waveScope === 'all'}
                    data-tip="Свои треки и новое из фонда"
                    onClick={() => { setWaveScope('all'); startWave(undefined, 'all') }}
                  >
                    С новым
                  </button>
                  <button
                    className={'wave-seg' + (waveScope === 'own' ? ' on' : '')}
                    aria-pressed={waveScope === 'own'}
                    data-tip="Только библиотека и история"
                    onClick={() => { setWaveScope('own'); startWave(undefined, 'own') }}
                  >
                    Только моё
                  </button>
                  <button
                    className={'wave-seg' + (waveScope === 'new' ? ' on' : '')}
                    aria-pressed={waveScope === 'new'}
                    data-tip="Только то, что ты ещё ни разу не слушал"
                    onClick={() => { setWaveScope('new'); startWave(undefined, 'new') }}
                  >
                    Только новое
                  </button>
                </span>
                <span className="wave-bar-sep" />
                <label className="wave-novelty">
                  <span>новизна</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.1}
                    value={novelty}
                    aria-label="Новизна волны"
                    onChange={(e) => setNovelty(Number(e.target.value))}
                    onPointerUp={() => startWave()}
                    onKeyUp={() => startWave()}
                  />
                  <output>{Math.round(novelty * 100)}%</output>
                  {/* Пояснение простым языком: «новизна» — слово из мира рекомендаций,
                      обычному человеку оно ничего не говорит. */}
                  <span className="wave-help" tabIndex={0} role="button" aria-label="Что такое новизна"
                    data-tip="Насколько волна уходит от привычного. 0% — почти всё знакомое, как ты обычно слушаешь. 100% — больше незнакомых треков, чтобы найти новое. Двигай и отпусти — волна пересоберётся.">?</span>
                </label>
                {/* Пометка деградации живёт в hero-kicker, а не здесь: на 980 полоса
                    и так в один ряд, и лишний элемент ломал её в два. */}
                <span className="wave-bar-spacer" />
                {/* Единственный вход в пересборку волны: кнопку из топбара убрали,
                    она дублировала эту и работала с любой вкладки. */}
                <button className="wave-bar-btn" disabled={waveLoading} onClick={() => startWave()}>
                  <RefreshCw size={15} strokeWidth={STROKE} />
                  <span>{waveLoading ? '…' : 'Обновить'}</span>
                </button>
                <button className="wave-bar-icon" data-tip="Большой экран" aria-label="Открыть большой экран" onClick={() => setBig(true)}>
                  <Maximize2 size={18} strokeWidth={STROKE} />
                </button>
              </div>

              {/* Сбой хаба — не конец волны: говорим прямо и даём кнопку повтора. */}
              {!!waveError && (
                <div className="net-err" role="alert">
                  <span>{waveError}</span>
                  <button className="btn" onClick={() => startWave()}>Повторить</button>
                </div>
              )}

              {(mix === null || mixItems.length > 0) && (
                <Rail
                  title={mix && !mix.ready ? 'Микс дня (разогрев)' : 'Микс дня'}
                  count={mixItems.length}
                  open={!closed.mix}
                  onToggle={() => toggleRail('mix')}
                  compact
                >
                  {mix === null
                    ? [0, 1, 2, 3, 4, 5].map((i) => (
                        <div key={'mxs:' + i} className="card" aria-hidden>
                          <div className="card-art" style={{ background: 'linear-gradient(100deg,#17171b,#1f1f24,#17171b)' }} />
                          <div className="card-title">…</div>
                          <div className="card-sub">собираю</div>
                        </div>
                      ))
                    : mixItems.map((it, i) => (
                        <div key={it.key} className="card-wrap">
                          <button className="card" data-tip={it.why?.text || it.reason || 'из твоего вкуса'} aria-label={(it.title || 'Трек') + (it.artist ? ' — ' + it.artist : '')} onClick={() => playItem(mixItems, i)} onContextMenu={(e) => openCtx(e, { key: it.key, title: it.title, artist: it.artist, songId: it.songId, cover: it.cover, preview: it.preview })}>
                            <div className="card-art mix-art" style={it.cover ? { ...monoGrad(it.title), backgroundImage: 'url(' + artUrl(it.cover) + ')', backgroundSize: 'cover', backgroundPosition: 'center' } : monoGrad(it.title)}>
                              {/* Монограмма — только заглушка вместо обложки: поверх картинки буквы мешали. */}
                              {!it.cover && <span className="mix-mono">{monoOf(it.title)}</span>}
                              <SourceBadge card item={it} />
                              <span className="card-play" aria-hidden="true" />
                            </div>
                            <div className="card-title">{it.title}</div>
                            <div className="card-sub">{shortArtists(it.artist)}</div>
                          </button>
                          {it.why && (
                            <button
                              className={'why-dot' + (whyPop?.key === it.key ? ' on' : '')}
                              aria-label={'Почему этот трек: ' + it.title}
                              aria-expanded={whyPop?.key === it.key}
                              onClick={(e) => {
                                e.stopPropagation()
                                if (whyPop?.key === it.key) { setWhyPop(null); return }
                                const r = e.currentTarget.getBoundingClientRect()
                                setWhyPop({ x: r.left - 6, y: r.bottom + 8, key: it.key, why: it.why! })
                              }}
                            />
                          )}
                        </div>
                      ))}
                </Rail>
              )}

              {hist.length > 0 && (
                <Rail title="Недавно слушали" count={hist.length} open={!closed.history} onToggle={() => toggleRail('history')} compact>
                  {hist.map((h) => (
                    <button
                      key={'h:' + h.artist + '|' + h.title}
                      className="card"
                      aria-label={h.title + (h.artist ? ' — ' + h.artist : '')}
                      onContextMenu={(e) => openCtx(e, { key: 'h:' + h.artist + '|' + h.title, title: h.title, artist: h.artist, cover: h.cover, songId: h.songId })}
                      onClick={() => {
                        // scUrl из истории: иначе SoundCloud-трек переигрывается через YouTube.
                        const items = hist.map((x) => ({ key: 'h:' + x.artist + '|' + x.title, title: x.title, artist: x.artist, cover: x.cover, songId: x.songId, ymId: x.ymId, source: x.source, scUrl: x.scUrl }))
                        playItem(items, hist.findIndex((x) => x.artist === h.artist && x.title === h.title))
                      }}
                    >
                      <div className="card-art" style={h.cover ? { backgroundImage: 'url(' + h.cover + ')' } : undefined}>
                        <SourceBadge card item={{ key: 'h:' + h.artist + '|' + h.title, title: h.title, artist: h.artist, songId: h.songId, ymId: h.ymId, source: h.source }} />
                        <span className="card-play" aria-hidden="true" />
                      </div>
                      <div className="card-title">{h.title}</div>
                      <div className="card-sub">{shortArtists(h.artist)}</div>
                    </button>
                  ))}
                </Rail>
              )}

              {weekly.length > 0 && (
                <Rail title="Микс недели" count={weekly.length} open={!closed.weekly} onToggle={() => toggleRail('weekly')} compact>
                  {weekly.map((w) => {
                    const li = libItems.findIndex((it) => it.title.toLowerCase().trim() === w.title.toLowerCase().trim())
                    return (
                      <button
                        key={'w:' + w.artist + '|' + w.title}
                        className="card"
                        aria-label={w.title + (w.artist ? ' — ' + w.artist : '')}
                        onClick={() => { if (li >= 0) playItem(libItems, li) }}
                        style={{ cursor: li >= 0 ? 'pointer' : 'default', opacity: li >= 0 ? 1 : 0.55 }}
                      >
                        <div className="card-art" style={li >= 0 && libItems[li].cover ? { backgroundImage: 'url(' + libItems[li].cover + ')' } : undefined}>
                          <span className="card-play" aria-hidden="true" />
                        </div>
                        <div className="card-title">{w.title}</div>
                        <div className="card-sub">{w.artist}</div>
                      </button>
                    )
                  })}
                </Rail>
              )}

              <Rail title="Настроения" count={moods.length} unit="stations" open={!closed.moods} onToggle={() => toggleRail('moods')} hint={stations.some((s) => String(s.id).startsWith('local:')) ? 'настроения — из твоей музыки' : stations.some((s) => String(s.id).startsWith('mood:')) ? 'кластеры каталога' : undefined}>
                {moods.map((s) => <StationCard key={s.id} name={s.name} color={s.color} onClick={() => playStation(s)} />)}
              </Rail>

              <Rail title="Жанры" count={genres.length} unit="stations" open={!closed.genres} onToggle={() => toggleRail('genres')}>
                {genres.map((s) => <StationCard key={s.id} name={s.name} color={s.color} onClick={() => playStation(s)} />)}
              </Rail>

              {acts.length > 0 && (
                <Rail title="Занятия" count={acts.length} unit="stations" open={!closed.acts} onToggle={() => toggleRail('acts')}>
                  {acts.map((s) => <StationCard key={s.id} name={s.name} color={s.color} onClick={() => playStation(s)} />)}
                </Rail>
              )}

              {langs.length > 0 && (
                <Rail title="Язык" count={langs.length} unit="stations" open={!closed.langs} onToggle={() => toggleRail('langs')}>
                  {langs.map((s) => <StationCard key={s.id} name={s.name} color={s.color} onClick={() => playStation(s)} />)}
                </Rail>
              )}

              {eras.length > 0 && (
                <Rail title="Эпохи" count={eras.length} unit="stations" open={!closed.eras} onToggle={() => toggleRail('eras')}>
                  {eras.map((s) => <StationCard key={s.id} name={s.name} color={s.color} onClick={() => playStation(s)} />)}
                </Rail>
              )}

              <div className="rail-head"><div className="rail-title">Дальше в волне</div><div className="rail-more">{Math.max(0, queue.length - idx - 1)} треков</div></div>
              {queue.slice(idx + 1, idx + 9).map((it, i) => (
                <div key={it.key} className="track" {...rowKeys(() => playItem(queue, idx + 1 + i))} onClick={() => playItem(queue, idx + 1 + i)}>
                  <div className="track-num">{i + 1}</div>
                  <button className="cover cover-btn" aria-label={'Все версии: ' + it.title} data-tip="Все версии трека" style={it.cover ? { backgroundImage: 'url(' + it.cover + ')' } : undefined} onClick={(e) => { e.stopPropagation(); void openSong(it.artist, it.title, it.cover, it.songId) }} />
                  <div className="track-main">
                    <div className="track-title">{it.title}</div>
                    <div className="track-sub">
                      {it.trend ? <span className="trend-tag" data-tip="Трек сейчас в топе чартов — волна подхватила его, потому что он подходит по вкусу">в топе</span> : null}
                      {it.artist}{it.year ? ' · ' + it.year : ''}{it.reason ? ' · ' + it.reason : ''}
                    </div>
                  </div>
                  {it.why && (
                    <button
                      className={'why-dot inline' + (whyPop?.key === it.key ? ' on' : '')}
                      aria-label={'Почему этот трек: ' + it.title}
                      aria-expanded={whyPop?.key === it.key}
                      onClick={(e) => {
                        e.stopPropagation()
                        if (whyPop?.key === it.key) { setWhyPop(null); return }
                        const r = e.currentTarget.getBoundingClientRect()
                        setWhyPop({ x: r.left - 6, y: r.bottom + 8, key: it.key, why: it.why! })
                      }}
                    />
                  )}
                  <SourceBadge item={it} />
                  <div className="track-dur">{fmt(it.duration)}</div>
                </div>
              ))}
            </>
          )}

          {tab === 'charts' && (
            <>
              <div className="src-line">
                {chart?.feedUpdated ? 'обновлено ' + fmtUpdated(chart.feedUpdated) : 'Топ песен сегодня'}
              </div>
              {chartCountries.length > 0 && (
                <div className="chart-countries">
                  {chartCountries.map((c) => (
                    <button
                      key={c.code}
                      className={'chip' + (c.code === chartCountry ? ' on' : '')}
                      onClick={() => setChartCountry(c.code)}
                    >{c.name}</button>
                  ))}
                </div>
              )}
              <div className="rail-head">
                <div className="rail-title">{chart?.countryName || 'Топ песен сегодня'}</div>
                <div className="rail-more">{chartLoading ? '…' : chartItems.length}</div>
              </div>
              {chartLoading && <div className="empty">Собираю топ…</div>}
              {!chartLoading && chart?.error && <div className="empty">{chart.error}</div>}
              {!chartLoading && !chart?.error && !chartItems.length && <div className="empty">Здесь пока пусто</div>}
              {!chartLoading && chartItems.map((it, i) => (
                <div key={it.key} className="track" onContextMenu={(e) => openCtx(e, { key: it.key, title: it.title, artist: it.artist, cover: it.cover })}>
                  <div className="chart-rank">{i + 1}</div>
                  <div className="cover" style={it.cover ? { backgroundImage: 'url(' + artUrl(it.cover) + ')' } : undefined} onClick={() => playItem(chartItems, i)} />
                  <div className="track-main" onClick={() => playItem(chartItems, i)}>
                    <div className="track-title">{it.title}</div>
                    <div className="track-sub">{it.artist}{chart?.results[i]?.genre ? ' · ' + chart.results[i].genre : ''}</div>
                  </div>
                  <button className="ghost-btn icon-btn" data-tip="В плейлист" aria-label="В плейлист" onClick={(e) => { e.stopPropagation(); openPick({ title: it.title, artist: it.artist, cover: it.cover }, e.clientX, e.clientY) }}><Plus size={16} strokeWidth={STROKE} /></button>
                </div>
              ))}
            </>
          )}

          {tab === 'search' && (
            <>
              <div className="src-line">Источники: Deezer · iTunes · Яндекс · локальная библиотека</div>
              <div className="rail-head"><div className="rail-title">Результаты</div><div className="rail-more">{results.length}</div></div>
              {results.map((h) => (
                <div key={h.id} className="track" onContextMenu={(e) => openCtx(e, { title: h.title || '', artist: h.artist || '', mediaId: String(h.id) })}>
                  <div className="cover" style={h.cover ? { backgroundImage: 'url(' + h.cover + ')' } : undefined} onClick={() => { const it = hubToItem(h); playItem([it], 0) }} />
                  <div className="track-main" onClick={() => { const it = hubToItem(h); playItem([it], 0) }}>
                    <div className="track-title">{h.title}</div>
                    <div className="track-sub">{h.artist}{h.album ? ' · ' + h.album : ''}</div>
                  </div>
                  <SourceBadge item={hubToItem(h)} />
                  <div className="track-dur">{fmt(h.duration)}</div>
                  <button className="ghost-btn icon-btn" data-tip="В плейлист (скачает и добавит)" aria-label="Добавить в плейлист" onClick={(e) => { e.stopPropagation(); openPick({ title: h.title || '', artist: h.artist || '', mediaId: String(h.id) }, e.clientX, e.clientY) }}><Plus size={16} strokeWidth={STROKE} /></button>
                  <button className="btn" data-tip="Скачать в библиотеку" disabled={dl.some((x) => x.id === String(h.id) && x.status === 'running')} onClick={() => download(h)}>
                    {dl.some((x) => x.id === String(h.id) && x.status === 'running') ? 'качаю…' : 'Скачать'}
                  </button>
                </div>
              ))}
              {searchBusy && !results.length && <div className="empty">Ищу…</div>}
              {!!searchErr && (
                <div className="net-err" role="alert">
                  <span>{searchErr}</span>
                  <button className="btn" onClick={() => runSearch()}>Повторить</button>
                </div>
              )}
              {!searchBusy && !searchErr && !results.length && (
                <div className="empty">{searched ? 'Ничего не нашлось — попробуй короче или латиницей' : 'Введи название и нажми Enter'}</div>
              )}
            </>
          )}

          {tab === 'library' && (
            <>
              <div className="lib-actions">
                <div className="rail-title">Библиотека</div>
                <div className="rail-tools">
                  <button className="btn" disabled={!libItems.length} onClick={() => libItems.length && playItem(libItems, 0)}>Слушать всё</button>
                  <button className="btn btn-primary" disabled={!libItems.length} onClick={shuffleAll}>Перемешать всё</button>
                </div>
              </div>
              {online === false && (
                <div className="offline-note">
                  <b>Navidrome не отвечает.</b>
                  <span>Библиотека не удалена — сервер просто не запущен. Волна и поиск работают.</span>
                  <button className="btn" onClick={async () => { setNote('Проверяю Navidrome…'); await loadLibrary(); setNote('') }}>Повторить</button>
                </div>
              )}
              {!!libError && (
                <div className="net-err" role="alert">
                  <span>{libError}</span>
                  <button className="btn" onClick={() => { setLibError(''); void loadLibrary() }}>Повторить</button>
                </div>
              )}
              <div className="rail-head"><div className="rail-title">Альбомы</div><div className="rail-more">{albums.length}</div></div>
              <div className="rail">
                {albums.map((a) => (
                  <button key={a.id} className="card" aria-label={a.name + (a.artist ? ' — ' + a.artist : '')} onContextMenu={(e) => openCtx(e, { title: a.name, artist: a.artist || '' }, { kind: 'album', albumId: a.id })} onClick={async () => { const t = await albumTracks(a.id); playItem(t.map(songToItem), 0) }}>
                    <div className="card-art" style={a.coverArt ? { backgroundImage: 'url(' + coverUrl(a.coverArt) + ')' } : undefined}>
                      <span className="card-play" aria-hidden="true" />
                    </div>
                    <div className="card-title">{a.name}</div>
                    <div className="card-sub">{a.artist || a.songCount + ' треков'}</div>
                  </button>
                ))}
              </div>
              <div className="rail-head"><div className="rail-title">Все треки</div><div className="rail-more">{libItems.length}</div></div>

              {sim.length > 0 && (
                <>
                  <div className="rail-head"><div className="rail-title">Похоже по звуку</div><div className="rail-more">{sim.length}</div></div>
                  {sim.map((s) => {
                    const tags = artistTags(s.artist)
                    const si = libItems.findIndex((it) => normWords(it.title) === normWords(s.title) && artistTags(it.artist).some((x) => tags.includes(x)))
                    const ri = si >= 0 ? si : libItems.findIndex((it) => normWords(it.title) === normWords(s.title))
                    return (
                      <div key={'sim:' + s.artist + '|' + s.title} className="track" {...rowKeys(() => { if (ri >= 0) playItem(libItems, ri) })} onClick={() => { if (ri >= 0) playItem(libItems, ri) }} style={{ cursor: ri >= 0 ? 'pointer' : 'default', opacity: ri >= 0 ? 1 : 0.6 }}>
                        <div className="track-num">{Math.round(s.score * 100)}%</div>
                        <div className="cover" style={ri >= 0 && libItems[ri].cover ? { backgroundImage: 'url(' + libItems[ri].cover + ')' } : undefined} />
                        <div className="track-main">
                          <div className="track-title">{s.title}</div>
                          <div className="track-sub">{s.artist} · по звучанию</div>
                        </div>
                      </div>
                    )
                  })}
                </>
              )}
              {libItems.map((it, i) => (
                <div key={it.key} className="track" {...rowKeys(() => playItem(libItems, i))} onClick={() => playItem(libItems, i)} onContextMenu={(e) => openCtx(e, { title: it.title, artist: it.artist, songId: it.songId })}>
                  <div className="track-num">{current?.key === it.key ? <span className={'eq' + (playing ? '' : ' paused')}><i /><i /><i /><i /></span> : i + 1}</div>
                  <button className="cover cover-btn" data-ai={isAiItem(it) ? '1' : undefined} aria-label={'Все версии: ' + it.title} data-tip="Все версии трека" style={it.cover ? { backgroundImage: 'url(' + it.cover + ')' } : undefined} onClick={(e) => { e.stopPropagation(); void openSong(it.artist, it.title, it.cover, it.songId) }} />
                  <div className="track-main">
                    <div className="track-title">{it.title}{isAiItem(it) && <span className="ai-mark" data-tip="Сгенерировано ИИ — по тегам файла">ИИ</span>}</div>
                    <div className="track-sub">{it.artist}</div>
                  </div>
                  <SourceBadge item={it} />
                  <button
                    className={'ghost-btn icon-btn heart' + (stars[it.songId || ''] ? ' on' : '')}
                    data-tip={stars[it.songId || ''] ? 'Убрать из избранного' : 'В избранное'}
                    aria-label={stars[it.songId || ''] ? 'Убрать из избранного' : 'В избранное'}
                    aria-pressed={!!stars[it.songId || '']}
                    onClick={(e) => { e.stopPropagation(); const s = lib.find((x) => x.id === it.songId); if (s) void toggleStar(s) }}
                  >
                    <Heart size={16} strokeWidth={STROKE} />
                  </button>
                  <button
                    className="ghost-btn icon-btn"
                    data-tip="Добавить в плейлист"
                    aria-label="Добавить в плейлист"
                    onClick={(e) => { e.stopPropagation(); openPick({ title: it.title, artist: it.artist, songId: it.songId }, e.clientX, e.clientY) }}
                  ><Plus size={16} strokeWidth={STROKE} /></button>
                  <div className="track-dur">{fmt(it.duration)}</div>
                </div>
              ))}
            </>
          )}

          {tab === 'playlists' && (
            <>
              {likedOpen ? (
                <>
                  <div className="rail-head"><div className="rail-title">Мне нравится</div><div className="rail-more">{likedList.length} треков</div></div>
                  <div style={{ display: 'flex', gap: 10, marginBottom: 16 }}>
                    <button className="btn btn-primary" onClick={() => likedList.length && playItem(likedList.map(songToItem), 0)}>Слушать</button>
                    <button className="btn" onClick={() => setLikedOpen(false)}>← Все плейлисты</button>
                  </div>
                  {likedList.map((s, i) => (
                    <div key={s.id} className="track" {...rowKeys(() => playItem(likedList.map(songToItem), i))} onClick={() => playItem(likedList.map(songToItem), i)}>
                      <div className="track-num">{i + 1}</div>
                      <button className="cover cover-btn" aria-label={'Все версии: ' + s.title} data-tip="Все версии трека" style={s.coverArt ? { backgroundImage: 'url(' + coverUrl(s.coverArt) + ')' } : undefined} onClick={(e) => { e.stopPropagation(); void openSong(s.artist || '', s.title || '', s.coverArt ? coverUrl(s.coverArt) : undefined, s.id) }} />
                      <div className="track-main">
                        <div className="track-title">{s.title}</div>
                        <div className="track-sub">{s.artist}</div>
                      </div>
                      <SourceBadge item={songToItem(s)} />
                      <div className="track-dur">{fmt(s.duration)}</div>
                    </div>
                  ))}
                  {!likedList.length && <div className="empty">Пока пусто — жми ♥ у трека в библиотеке</div>}
                </>
              ) : plOpen ? (
                <>
                  <div className="pl-hero">
                    <div className="pl-hero-art pl-art" style={{ ['--pl-cover' as any]: "url('http://127.0.0.1:4540/playlist-cover?id=" + encodeURIComponent(plOpen.id) + "&v=" + coverVer + "')", ...monoGrad(plOpen.name) }}>
                      <span className="pl-mono">{monoOf(plOpen.name)}</span>
                    </div>
                    <div className="pl-hero-info">
                      <div className="pl-kicker">Плейлист</div>
                      <h1 className="pl-hero-title">{plOpen.name}</h1>
                      <div className="pl-hero-meta">
                        {(plQuery ? plShown.length + ' из ' + plItems.length : plSongs.length + ' треков') + (plTotal ? ' · ' + fmtLong(plTotal) : '')}
                      </div>
                      <div className="pl-hero-actions">
                        <button className="btn btn-primary" disabled={!plItems.length} onClick={() => plItems.length && playItem(plItems, 0)}><Play size={15} strokeWidth={STROKE} /><span>Слушать</span></button>
                        <button className="ghost-btn pl-dots" aria-label="Действия с плейлистом" data-tip="Ещё" onClick={(e) => openCtxAt(e.currentTarget, { title: plOpen.name, artist: plSongs.length + ' треков' }, { kind: 'playlistPage', pl: plOpen })}><MoreHorizontal size={18} strokeWidth={STROKE} /></button>
                        <button className="btn" data-tip="Добавить файлы с компьютера в этот плейлист" onClick={() => { pendingPl.current = plOpen.id; fileRef.current?.click() }}><FolderInput size={15} strokeWidth={STROKE} /><span>Загрузить трек</span></button>
                        <button className="btn" onClick={() => { setPlOpen(null); setPlSongs([]); setPlQuery('') }}><ChevronLeft size={15} strokeWidth={STROKE} /><span>Все плейлисты</span></button>
                      </div>
                    </div>
                  </div>
                  <div className="pl-searchbar">
                    <div className="pl-search">
                      <Search size={16} strokeWidth={STROKE} />
                      <input
                        value={plQuery}
                        onChange={(e) => setPlQuery(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setPlQuery('') } }}
                        placeholder="Поиск трека"
                        aria-label="Найти в плейлисте"
                      />
                      {plQuery && <button className="pl-search-x" aria-label="Очистить поиск" onClick={() => setPlQuery('')}><X size={13} strokeWidth={STROKE} /></button>}
                    </div>
                  </div>
                  {plShown.map((it, i) => (
                    <div
                      key={it.key}
                      className={'track pl-track' + (dragKey === it.key ? ' dragging' : '') + (dropKey === it.key ? ' drop-at' : '')}
                      tabIndex={0}
                      aria-label={(it.title || 'Трек') + (it.artist ? ' — ' + it.artist : '')}
                      onClick={() => playItem(plShown, i)}
                      onContextMenu={(e) => openCtx(e, { key: it.key, title: it.title, artist: it.artist, songId: it.songId, cover: it.cover, preview: it.preview }, { fromPlaylist: true, index: plSongs.findIndex((s) => songToItem(s).key === it.key) })}
                      onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (dropKey !== it.key) setDropKey(it.key) }}
                      onDragLeave={() => { if (dropKey === it.key) setDropKey(null) }}
                      onDrop={(e) => {
                        e.preventDefault()
                        const from = dragKey || e.dataTransfer.getData('text/plain')
                        setDropKey(null)
                        setDragKey(null)
                        if (from) reorderPl(from, it.key)
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') { e.preventDefault(); playItem(plShown, i); return }
                        // Клавиатурная замена перетаскиванию: Alt+↑/↓ двигает строку.
                        // При поиске порядок не трогаем — видимый список неполный.
                        if (plQuery) return
                        if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
                        e.preventDefault()
                        const j = e.key === 'ArrowUp' ? i - 1 : i + 1
                        if (j < 0 || j >= plShown.length) return
                        reorderPl(it.key, plShown[j].key)
                      }}
                    >
                      {!plQuery && (
                      <span
                        className="track-grab"
                        draggable
                        aria-label={'Перетащить «' + it.title + '»'}
                        onClick={(e) => e.stopPropagation()}
                        onDragStart={(e) => { setDragKey(it.key); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', it.key) }}
                        onDragEnd={() => { setDragKey(null); setDropKey(null) }}
                      >
                        <GripVertical size={15} strokeWidth={STROKE} />
                      </span>
                      )}
                      <div className="track-num">{current?.key === it.key ? <span className={'eq' + (playing ? '' : ' paused')}><i /><i /><i /><i /></span> : i + 1}</div>
                      <button className="cover cover-btn" aria-label={'Все версии: ' + it.title} data-tip="Все версии трека" style={it.cover ? { backgroundImage: 'url(' + it.cover + ')' } : undefined} onClick={(e) => { e.stopPropagation(); void openSong(it.artist, it.title, it.cover, it.songId) }} />
                      <div className="track-main">
                        <div className="track-title">{it.title}</div>
                        <div className="track-sub">{it.artist}</div>
                      </div>
                      <SourceBadge item={it} />
                      <div className="track-dur">{fmt(it.duration)}</div>
                    </div>
                  ))}
                  {!plShown.length && (
                    <div className="empty">{plQuery ? 'Ничего не нашлось по «' + plQuery + '»' : 'Пока пусто — добавляй треки из библиотеки'}</div>
                  )}
                </>
              ) : (
                <>
                  <div className="rail-head"><div className="rail-title">Плейлисты</div><button className="btn" onClick={newPlaylist}>Создать</button></div>
                  <div className="rail">
                    <button className="card" aria-label="Мне нравится" onClick={() => { setLikedOpen(true); setPlOpen(null) }}>
                      <div className="card-art pl-art" style={{ ['--pl-cover' as any]: "url('http://127.0.0.1:4540/playlist-cover?liked=1')" }}>
                        <span className="pl-mono">♥</span>
                        <span className="card-play" aria-hidden="true" />
                      </div>
                      <div className="card-title">Мне нравится</div>
                      <div className="card-sub">{likedList.length} треков</div>
                    </button>
                    {pls.map((p) => (
                      <div key={p.id} className="card-wrap pl-card">
                        <button className="card" aria-label={p.name} onContextMenu={(e) => openCtx(e, { title: p.name, artist: (p.songCount || 0) + ' треков' }, { kind: 'playlist', pl: p })} onClick={() => openPlaylist(p)}>
                          <div className="card-art pl-art" style={{ ['--pl-cover' as any]: "url('http://127.0.0.1:4540/playlist-cover?id=" + encodeURIComponent(p.id) + "&v=" + coverVer + "')", ...monoGrad(p.name) }}>
                            <span className="pl-mono">{monoOf(p.name)}</span>
                          </div>
                          <div className="card-title">{p.name}</div>
                          <div className="card-sub">{(p.songCount || 0) + ((p as any).catalogCount || 0)} треков</div>
                        </button>
                        {/* Действия — соседи кнопки: вложенная кнопка ломает клики. */}
                        <div className="pl-acts">
                          <button className="pl-play" aria-label={'Слушать «' + p.name + '»'} data-tip="Слушать плейлист" onClick={() => { void playPlaylist(p) }}>
                            <Play size={18} strokeWidth={STROKE} />
                          </button>
                          <button className="pl-more" aria-label={'Действия: ' + p.name} data-tip="Действия" onClick={(e) => openCtxAt(e.currentTarget, { title: p.name, artist: (p.songCount || 0) + ' треков' }, { kind: 'playlist', pl: p })}>
                            <MoreHorizontal size={16} strokeWidth={STROKE} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </>
          )}

          {tab === 'import' && (
            <>
              <div className="rail-head"><div className="rail-title">Яндекс.Музыка</div><div className="rail-more">{ymState === 'expired' ? 'токен истёк' : ymAuthed ? 'подключён' : 'нужен вход'}</div></div>
              {ymState === 'expired' && (
                <div className="offline-note">
                  <b>Токен Яндекса больше не действует.</b>
                  <span>Подписка закончилась или токен отозвали. Поиск и волна работают без Яндекса, скачанное играет. Импорт и прямые ссылки на Яндекс — нет.</span>
                </div>
              )}
              {/* Поле импорта показываем только когда им реально можно пользоваться:
                  при мёртвом токене оно бы просто отдавало ошибку. */}
              {!ymAuthed || ymState === 'expired' ? (
                <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                  <button className="btn btn-primary" onClick={async () => { const r = await ymLogin(); if (r.already) { setYmAuthed(true); setYmState('ok') } else { setYmCode(r.code || ''); setYmUrl(r.url || '') } }}>{ymState === 'expired' ? 'Войти заново' : 'Получить код'}</button>
                  {ymCode && <span style={{ fontSize: 20, letterSpacing: 3, color: 'var(--mango)' }}>{ymCode}</span>}
                  {ymUrl && <a href={ymUrl} target="_blank" rel="noreferrer" style={{ color: 'var(--txt-2)' }}>{ymUrl}</a>}
                </div>
              ) : (
                <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                  <input className="field" style={{ width: 520, maxWidth: '100%' }} value={ymLink} onChange={(e) => setYmLink(e.target.value)} placeholder="https://music.yandex.ru/users/.../playlists/1001" />
                  <button className="btn btn-primary" onClick={runYmImport}>Импортировать</button>
                </div>
              )}
              <div className="rail-head"><div className="rail-title">Свои файлы</div><div className="rail-more">mp3, flac, m4a, wav</div></div>
              <button className="btn" onClick={() => fileRef.current?.click()}>Выбрать файлы</button>
            </>
          )}
          </>
          )}
        </div>
      </main>

      <footer className="player">
        <div className="now">
          <button className="now-cover" aria-label={current ? 'Все версии: ' + current.title : 'Ничего не играет'} data-tip={current ? 'Все версии трека' : undefined} disabled={!current} style={current?.cover ? { backgroundImage: 'url(' + current.cover + ')' } : undefined} onClick={() => { if (current) void openSong(current.artist, current.title, current.cover, current.songId) }} />
          {/* Пустой плеер: одна заглушка, а не три. Без трека подпись молчит. */}
          <div className="now-info">
            <div className="now-title">{current?.title || 'Ничего не играет'}</div>
            {current && <div className="now-sub">{shortArtists(current.artist)}</div>}
          </div>
          <button className={'ghost-btn icon-btn heart' + (liked ? ' on' : '')} data-idle={current ? undefined : ''} data-tip={liked ? 'Убрать лайк' : 'Нравится'} aria-label={liked ? 'Убрать лайк' : 'Нравится'} disabled={!current} aria-pressed={liked} onClick={toggleLike}>
            <Heart size={18} strokeWidth={STROKE} />
          </button>
          <button className={'ghost-btn icon-btn dislike' + (disliked ? ' on' : '')} data-idle={current ? undefined : ''} data-tip={disliked ? 'Убрать дизлайк' : 'Не нравится'} aria-label={disliked ? 'Убрать дизлайк' : 'Не нравится'} disabled={!current} aria-pressed={disliked} onClick={dislike}>
            <ThumbsDown size={16} strokeWidth={STROKE} />
          </button>
        </div>

        <div className="center">
          <div className="controls">
            <button className={'round icon-btn' + (shuffleOn ? ' on' : '')} data-tip="Перемешать" aria-label="Перемешать" aria-pressed={shuffleOn} onClick={toggleShuffle}>
              <Shuffle size={18} strokeWidth={STROKE} />
            </button>
            <button className="round icon-btn" data-tip="Предыдущий" aria-label="Предыдущий трек" onClick={() => prev(true)}><SkipBack size={20} strokeWidth={STROKE} /></button>
            <button className="play-btn" data-tip={playing ? 'Пауза' : 'Играть'} aria-label={playing ? 'Пауза' : 'Играть'} onClick={togglePlayOrStart}><PlayGlyph /></button>
            <button className="round icon-btn" data-tip="Следующий" aria-label="Следующий трек" onClick={() => next(true)}><SkipForward size={20} strokeWidth={STROKE} /></button>
            <button className={'round icon-btn' + (repeat !== 'off' ? ' on' : '')} data-tip={repeat === 'one' ? 'Повтор трека' : repeat === 'all' ? 'Повтор очереди' : 'Повтор выкл'} aria-label={repeat === 'one' ? 'Повтор трека' : repeat === 'all' ? 'Повтор очереди' : 'Повтор выключен'} aria-pressed={repeat !== 'off'} onClick={() => setRepeat((v) => (v === 'off' ? 'all' : v === 'all' ? 'one' : 'off'))}>
              {repeat === 'one' ? <Repeat1 size={18} strokeWidth={STROKE} /> : <Repeat size={18} strokeWidth={STROKE} />}
            </button>
          </div>
          <div className="progress">
            <span className="time">{current ? fmt(pos) : ''}</span>
            <div
              className="bar"
              data-idle={current ? undefined : ''}
              style={{ ['--p' as any]: (dur ? (pos / dur) * 100 : 0) + '%' }}
              role="slider"
              tabIndex={0}
              aria-label="Позиция воспроизведения"
              aria-valuemin={0}
              aria-valuemax={Math.max(1, Math.round(dur || current?.duration || 0))}
              aria-valuenow={Math.min(Math.round(pos), Math.max(1, Math.round(dur || current?.duration || 0)))}
              aria-valuetext={fmt(pos) + ' из ' + fmt(dur || current?.duration)}
              onClick={seek}
              onKeyDown={seekKey}
            ><i style={{ width: dur ? (pos / dur) * 100 + '%' : '0%' }} /></div>
            <span className="time">{current ? fmt(dur || current.duration) : ''}</span>
          </div>
        </div>

        <div className="right">
          <button className="round icon-btn" data-tip="Эквалайзер" aria-label="Эквалайзер" aria-expanded={eqOpen} onClick={() => { setEqOpen((v) => !v); setDlOpen(false) }}>
            <AudioLines size={18} strokeWidth={STROKE} />
          </button>
          <button className="round icon-btn" data-tip="Загрузки" aria-label="Загрузки" aria-expanded={dlOpen} onClick={() => { setDlOpen((v) => !v); setEqOpen(false) }} style={{ position: 'relative' }}>
            <Download size={18} strokeWidth={STROKE} />
            {dlActive > 0 && <span className="dl-count" style={{ position: 'absolute', top: -2, right: -4 }}>{dlActive}</span>}
          </button>
          <button className="expand-btn" data-tip="Большой экран" data-tip-left aria-label="Открыть большой экран" onClick={() => setBig(true)}>
            <Maximize2 size={18} strokeWidth={STROKE} />
          </button>
          <div className="vol">
            <Volume2 size={16} strokeWidth={STROKE} />
            <input type="range" min={0} max={1} step={0.01} value={volume} onChange={(e) => setVolume(Number(e.target.value))} />
          </div>
          <span className="time">{queue.length ? idx + 1 + '/' + queue.length : ''}</span>
        </div>

        <audio
          ref={audio}
          crossOrigin="anonymous"
          preload="auto"
          onTimeUpdate={(e) => { const t = e.currentTarget.currentTime; showPos(t); if (t > 0) markStart(t) }}
          onLoadedMetadata={(e) => setDur(e.currentTarget.duration)}
          onPlaying={() => { failCountRef.current = 0; markStart(audio.current?.currentTime || 0) }}
          onEnded={(e) => { listen(current, 'finish', e.currentTarget.currentTime, e.currentTarget.duration); next() }}
          onStalled={() => {
            if (!audio.current || !playing) return
            if (stallRef.current) clearTimeout(stallRef.current)
            stallRef.current = window.setTimeout(() => {
              const a = audio.current
              if (!a || !playing || a.readyState >= 2) return
              failAudio('Поток завис — дальше')
            }, 12000)
          }}
          onError={() => {
            const a = audio.current
            if (!a) return
            // Файл из кэша не открылся (502/сеть) — пробуем прямой стрим один раз.
            // Обратный порядок нужен ровно на этот случай: стрим быстрее отдаёт
            // первые байты, но на медленном канале обрывается, поэтому он второй.
            if (current && current.artist && current.title && streamFallbackRef.current !== current.key + ':stream') {
              streamFallbackRef.current = current.key + ':stream'
              void (async () => {
                const direct = await hubYtUrl(current.artist, current.title).catch(() => '')
                if (!direct || !audio.current) return
                audio.current.src = 'http://127.0.0.1:4540/audio?u=' + encodeURIComponent(direct)
                audio.current.play().catch(() => {})
                setNote('Файл не открылся — пробую поток')
              })()
              return
            }
            // Станция: превью не играем, трек пропускается. failAudio ниже
            // сделает одну попытку (хаб мог быть занят), потом next().
            if (stationModeRef.current) { failAudio('Трек не открылся — дальше'); return }
            if (current?.preview && a.src !== current.preview) {
              a.src = current.preview
              a.play().catch((e) => { if (e?.name !== 'AbortError') setPlaying(false) })
              previewRef.current = true
              setNote('Поток не открылся — играю превью')
              return
            }
            failAudio('Не удалось открыть поток')
          }}
        />
      </footer>

      {eqOpen && (
        <div className="eq-panel">
          <div className="eq-head">
            <span>Эквалайзер</span>
            <div className={'switch' + (eqOn ? ' on' : '')} onClick={() => setEqOn((v) => !v)}><i /></div>
          </div>
          <div className="eq-body">
            <div className="eq-axis"><span>+12</span><span>0</span><span>−12</span></div>
            <div className="eq-bands">
              <div className="eq-band pre">
                <b>{Math.round(pre * 100)}%</b>
                <input type="range" min={0.2} max={2} step={0.05} value={pre} onChange={(e) => setPre(Number(e.target.value))} />
                <span>уровень</span>
              </div>
              {EQ_BANDS.map((f, i) => (
                <div key={f} className="eq-band">
                  <b>{eq[i] > 0 ? '+' + eq[i] : eq[i]}</b>
                  <input type="range" min={-12} max={12} step={1} value={eq[i]} onChange={(e) => { const v = [...eq]; v[i] = Number(e.target.value); setEq(v) }} />
                  <span>{f >= 1000 ? f / 1000 + 'k' : f}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="eq-presets">
            {Object.keys(EQ_PRESETS).map((p) => (
              <button key={p} className={'chip' + (JSON.stringify(eq) === JSON.stringify(EQ_PRESETS[p]) ? ' on' : '')} onClick={() => setEq(EQ_PRESETS[p])}>{p}</button>
            ))}
          </div>
        </div>
      )}

      {settingsOpen && (
        <>
          <div className="pick-back" onClick={() => setSettingsOpen(false)} />
          <div className="settings-panel" ref={setRef} role="dialog" aria-label="Настройки" tabIndex={-1}>
            <div className="set-head"><span>Настройки</span><button className="set-x" onClick={() => setSettingsOpen(false)}><X size={16} strokeWidth={STROKE} /></button></div>
            <div className="set-row">
              <span>Качество звука</span>
              <div className="seg">
                <button className={'seg-btn' + (quality === 'high' ? ' on' : '')} onClick={() => setQuality('high')}>Высокое</button>
                <button className={'seg-btn' + (quality === 'eco' ? ' on' : '')} onClick={() => setQuality('eco')}>Эконом</button>
              </div>
            </div>
            <div className="set-row">
              <span>Кроссфейд</span>
              <input type="range" min={0} max={8} step={1} value={crossfade} onChange={(e) => setCrossfade(Number(e.target.value))} />
              <b>{crossfade} с</b>
            </div>
            <div className="set-row">
              <span>Тема</span>
              <div className="seg">
                <button className={'seg-btn' + (theme === 'graphite' ? ' on' : '')} onClick={() => setTheme('graphite')}>Графит</button>
                <button className={'seg-btn' + (theme === 'black' ? ' on' : '')} onClick={() => setTheme('black')}>Чёрная</button>
              </div>
            </div>
            <div className="set-row">
              <span>Акцент</span>
              <div className="accents">
                {ACCENTS.map((a) => (
                  <button
                    key={a.id}
                    className={'accent-dot' + (accent === a.color ? ' on' : '')}
                    style={{ background: a.color }}
                    title={a.name}
                    aria-label={'Акцент: ' + a.name}
                    aria-pressed={accent === a.color}
                    onClick={() => setAccent(a.color)}
                  />
                ))}
              </div>
            </div>
            <div className="set-row">
              <span>Эквалайзер</span>
              <button className="btn" onClick={() => { setSettingsOpen(false); setEqOpen(true) }}>Открыть</button>
            </div>
            <div className="set-row">
              <span>Источники</span>
              <button className="btn" onClick={() => { setSettingsOpen(false); setSrcOpen(true) }}>Проверить</button>
            </div>
            <div className="set-taste">
              <div className="set-taste-head">Вкус по истории</div>
              {taste && taste.artists.length
                ? taste.artists.slice(0, 3).map((a) => (
                    <div key={a.name} className="set-taste-row"><span>{a.name}</span><b>{a.count}</b></div>
                  ))
                : <div className="set-taste-row"><span>Мало данных — послушай пару треков</span></div>}
              <div className="set-taste-sub">{taste ? 'всего прослушано: ' + taste.plays : ''}</div>
            </div>
            <div className="set-row">
              <span>Язык</span>
              <div className="seg">
                {[['ru', 'Русский'], ['en', 'Английский']].map(([code, label]) => (
                  <button
                    key={code}
                    className={'seg-btn' + (langBans.includes(code) ? ' on' : '')}
                    aria-pressed={langBans.includes(code)}
                    onClick={() => void toggleLangBan(code, label)}
                  >{langBans.includes(code) ? 'реже: ' + label.toLowerCase() : label}</button>
                ))}
              </div>
            </div>
            <HardwareSettings />
            <div className="set-note">Дизлайкнутые треки и артисты больше не попадают в волну и станции. Язык — не пропадает совсем, а опускается в выдаче.</div>
          </div>
        </>
      )}

      {copyTo && (
        <>
          <div className="pick-back" onClick={() => setCopyTo(null)} />
          <div className="pick-menu" role="menu" tabIndex={-1} aria-label="Добавить в другой плейлист" style={{ left: 300, top: 200 }} onKeyDown={menuNav}>
            <div className="pick-head">Добавить в другой плейлист</div>
            {pls.filter((p2) => p2.id !== copyTo.id).map((p2) => (
              <button key={p2.id} className="pick-row" onClick={() => { const from = copyTo; setCopyTo(null); void copyPlaylistTo(from, p2) }}>{p2.name}</button>
            ))}
            {!pls.filter((p2) => p2.id !== copyTo.id).length && <div className="pick-empty">Других плейлистов нет</div>}
          </div>
        </>
      )}

      {plPick && (
        <>
          <div className="pick-back" onClick={() => setPlPick(null)} />
          <div className="pick-menu" ref={pickRef} role="menu" tabIndex={-1} aria-label="В плейлист" onKeyDown={menuNav} style={{ left: Math.min(plPickAt.x, Math.max(16, window.innerWidth - 250)), top: Math.min(plPickAt.y, Math.max(16, window.innerHeight - 130 - pls.length * 38)) }}>
            <div className="pick-head">В плейлист</div>
            {pls.map((p2) => (
              <button key={p2.id} className="pick-row" onClick={() => addToChosen(p2, plPick)}>{p2.name}</button>
            ))}
            {!pls.length && <div className="pick-empty">Плейлистов пока нет</div>}
            <button className="pick-row pick-new" onClick={() => { setPlPick(null); newPlaylist() }}>+ Новый плейлист</button>
          </div>
        </>
      )}

      {ctxMenu && (
        <>
          <div className="pick-back" onClick={() => setCtxMenu(null)} onContextMenu={(e) => { e.preventDefault(); setCtxMenu(null) }} />
          <div
            className="ctx-menu"
            ref={ctxMenuRef}
            role="menu"
            tabIndex={-1}
            aria-label="Действия"
            onKeyDown={menuNav}
            style={{
              left: Math.min(ctxMenu.anchor === 'button' ? ctxMenu.x - 240 : ctxMenu.x, Math.max(16, window.innerWidth - 240)),
              top: Math.min(ctxMenu.y, Math.max(16, window.innerHeight - 200)),
            }}
          >
            {(ctxMenu.kind === 'playlist' || ctxMenu.kind === 'playlistPage') && ctxMenu.pl ? (
              <>
                {/* Одно меню на два входа: «⋯» на карточке в списке и «⋯» в шапке
                    открытого плейлиста. «Открыть» имеет смысл только снаружи. */}
                {ctxMenu.kind === 'playlist' && (
                  <button className="ctx-row" role="menuitem" onClick={() => { const c = ctxMenu; setCtxMenu(null); if (c?.pl) openPlaylist(c.pl) }}><FolderOpen size={15} strokeWidth={STROKE} /><span>Открыть</span></button>
                )}
                <button className="ctx-row" role="menuitem" onClick={() => { const c = ctxMenu; setCtxMenu(null); if (c?.pl) renamePlaylistAsk(c.pl) }}><Pencil size={15} strokeWidth={STROKE} /><span>Переименовать…</span></button>
                <button className="ctx-row" role="menuitem" onClick={() => { const c = ctxMenu; setCtxMenu(null); if (c?.pl) playlistCoverAsk(c.pl) }}><ImageIcon size={15} strokeWidth={STROKE} /><span>Своя обложка…</span></button>
                <button className="ctx-row" role="menuitem" onClick={() => {
                  const c = ctxMenu
                  if (!c?.pl) return
                  const was = pinned.includes(c.pl.id)
                  setCtxMenu(null)
                  togglePin(c.pl.id)
                  setNote(was ? 'Плейлист откреплён от сайдбара' : 'Плейлист закреплён в сайдбаре')
                }}><Pin size={15} strokeWidth={STROKE} /><span>{pinned.includes(ctxMenu.pl.id) ? 'Открепить от сайдбара' : 'Закрепить в сайдбаре'}</span></button>
                <div className="ctx-sep" />
                <button className="ctx-row" role="menuitem" onClick={() => { const c = ctxMenu; setCtxMenu(null); if (c?.pl) setCopyTo(c.pl) }}><ListPlus size={15} strokeWidth={STROKE} /><span>Добавить в другой плейлист…</span></button>
                <button className="ctx-row" role="menuitem" onClick={() => { const c = ctxMenu; setCtxMenu(null); if (c?.pl) void waveByPlaylist(c.pl) }}><Waves size={15} strokeWidth={STROKE} /><span>Моя волна по плейлисту</span></button>
                <div className="ctx-sep" />
                <button className="ctx-row" role="menuitem" onClick={() => { const c = ctxMenu; const pl = c?.pl; setCtxMenu(null); if (pl) void enqueuePlaylist('next', pl) }}><ListPlus size={15} strokeWidth={STROKE} /><span>Играть следующим</span></button>
                <button className="ctx-row" role="menuitem" onClick={() => { const c = ctxMenu; const pl = c?.pl; setCtxMenu(null); if (pl) void enqueuePlaylist('end', pl) }}><Plus size={15} strokeWidth={STROKE} /><span>Добавить в конец очереди</span></button>
                <div className="ctx-sep" />
                <button className="ctx-row danger" role="menuitem" onClick={() => {
                  const c = ctxMenu
                  if (!c?.pl) return
                  const pl = c.pl
                  setCtxMenu(null)
                  setAsk({
                    text: 'Удалить плейлист «' + pl.name + '»?',
                    hint: 'Треки останутся в библиотеке — удалится только список.',
                    ok: 'Удалить',
                    run: async () => {
                      try {
                        await deletePlaylist(pl.id)
                        await deleteCatalogPlaylist(pl.id)
                        setPls(await playlists())
                        if (plOpen?.id === pl.id) { setPlOpen(null); setPlSongs([]); setPlQuery('') }
                        setNote('Плейлист удалён')
                      } catch (e) { setNote(String(e)) }
                    },
                  })
                }}><Trash2 size={15} strokeWidth={STROKE} /><span>Удалить плейлист</span></button>
              </>
            ) : ctxMenu.kind === 'album' && ctxMenu.albumId ? (
              <>
                <button className="ctx-row" role="menuitem" onClick={async () => {
                  const id = ctxMenu?.albumId
                  setCtxMenu(null)
                  if (!id) return
                  const t = await albumTracks(id)
                  if (t.length) playItem(t.map(songToItem), 0)
                }}><Play size={15} strokeWidth={STROKE} /><span>Слушать альбом</span></button>
                <button className="ctx-row" role="menuitem" onClick={async () => {
                  const id = ctxMenu?.albumId
                  setCtxMenu(null)
                  if (!id) return
                  const arr = (await albumTracks(id)).map(songToItem)
                  for (let k = arr.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); const t = arr[k]; arr[k] = arr[j]; arr[j] = t }
                  if (arr.length) playItem(arr, 0)
                }}><Shuffle size={15} strokeWidth={STROKE} /><span>Перемешать альбом</span></button>
              </>
            ) : (
              <>
                <button className="ctx-row" role="menuitem" onClick={() => { const c = ctxMenu; if (!c) return; const it = { ...c.item, key: c.item.key || 'ctx:' + (c.item.title || '') + '|' + (c.item.artist || '') }; setCtxMenu(null); playItem([it], 0) }}><Play size={15} strokeWidth={STROKE} /><span>Играть</span></button>
                <button className="ctx-row" role="menuitem" onClick={() => { const c = ctxMenu; if (!c) return; const it = c.item; setCtxMenu(null); playNext(it) }}><ListPlus size={15} strokeWidth={STROKE} /><span>Играть следующим</span></button>
                <button className="ctx-row" role="menuitem" onClick={() => {
                  const c = ctxMenu
                  if (!c) return
                  const it = { ...c.item, key: c.item.key || 'ctx:' + (c.item.title || '') + '|' + (c.item.artist || '') } as Item
                  setCtxMenu(null)
                  void likeItem(it)
                }}><Heart size={15} strokeWidth={STROKE} /><span>{likes[ctxMenu.item.key || 'ctx:' + (ctxMenu.item.title || '') + '|' + (ctxMenu.item.artist || '')] ? 'Убрать лайк' : 'Нравится'}</span></button>
                <button className="ctx-row" role="menuitem" onClick={() => { const c = ctxMenu; if (c) openPick({ ...c.item }, c.x, c.y) }}><Plus size={15} strokeWidth={STROKE} /><span>В плейлист…</span></button>
                {ctxMenu.item.artist && (
                  <button className="ctx-row" role="menuitem" onClick={() => {
                    const c = ctxMenu
                    const artist = String(c?.item.artist || '').trim()
                    if (!artist) return
                    setCtxMenu(null)
                    void toggleArtistBan(artist)
                  }}><UserX size={15} strokeWidth={STROKE} /><span>{artistBans.includes(String(ctxMenu.item.artist).toLowerCase()) ? 'Вернуть артиста' : 'Не хочу этого артиста'}</span></button>
                )}
                {ctxMenu.item.title && (
                  <button className="ctx-row" role="menuitem" onClick={() => { const c = ctxMenu; if (!c) return; const it = c.item; setCtxMenu(null); void toggleAiMark({ artist: it.artist, title: it.title }) }}><Sparkles size={15} strokeWidth={STROKE} /><span>{aiKeys.has(aiKeyOf(ctxMenu.item.artist, ctxMenu.item.title)) ? 'Это не ИИ — снять пометку' : 'Пометить как ИИ'}</span></button>
                )}
                <button className="ctx-row" role="menuitem" onClick={() => {
                  const c = ctxMenu
                  if (!c) return
                  coverTargetRef.current = { artist: c.item.artist || '', title: c.item.title || '' }
                  setCtxMenu(null)
                  coverPickRef.current?.click()
                }}><ImageIcon size={15} strokeWidth={STROKE} /><span>Своя обложка…</span></button>
                {ctxMenu.item.title && (
                  <button className="ctx-row" role="menuitem" onClick={() => { const c = ctxMenu; if (!c?.item.title) return; const artist = c.item.artist || ''; const title = c.item.title; const cover = c.item.cover; setCtxMenu(null); startWaveByTrack(artist, title, cover, c.item.scUrl) }}><Waves size={15} strokeWidth={STROKE} /><span>Моя волна по треку</span></button>
                )}
                {ctxMenu.fromPlaylist && plOpen && (
                  <button className="ctx-row" role="menuitem" onClick={async () => {
                    const c = ctxMenu
                    if (!c || !plOpen) return
                    const isCat = String(c.item.key || '').startsWith('cat:')
                    setCtxMenu(null)
                    if (isCat) await removeCatalogFromPlaylist(plOpen.id, String(c.item.key).slice(4))
                    else await removeFromPlaylist(plOpen.id, c.index || 0)
                    setPlSongs(await playlistSongs(plOpen.id))
                    setNote(isCat ? 'Убрано из плейлиста' : 'Удалено из плейлиста')
                  }}><X size={15} strokeWidth={STROKE} /><span>Удалить из плейлиста</span></button>
                )}
                {!ctxMenu.item.songId && ctxMenu.item.title && (
                  <button className="ctx-row" role="menuitem" onClick={() => {
                    const c = ctxMenu
                    if (!c?.item.title) return
                    setCtxMenu(null)
                    void download({ id: c.item.key || '', title: c.item.title, artist: c.item.artist || '', cover: c.item.cover, url: c.item.scUrl, source: c.item.source } as HubMedia)
                  }}><Download size={15} strokeWidth={STROKE} /><span>Скачать в библиотеку</span></button>
                )}
                {ctxMenu.item.songId && (
                  <>
                    <div className="ctx-sep" />
                    <button className="ctx-row danger" role="menuitem" onClick={() => {
                      const c = ctxMenu
                      const sid = c?.item.songId
                      if (!sid) return
                      const title = c?.item.title || 'этот трек'
                      setCtxMenu(null)
                      setAsk({
                        text: 'Удалить «' + title + '» с диска?',
                        hint: 'Файл пропадёт из библиотеки. Отменить это будет нельзя.',
                        ok: 'Удалить',
                        run: async () => {
                          const gone = await deleteLocalFile(sid)
                          setNote(gone ? 'Файл удалён' : 'Не удалось удалить')
                          if (gone) getAllSongs().then(setLib).catch(() => {})
                        },
                      })
                    }}><Trash2 size={15} strokeWidth={STROKE} /><span>Удалить с диска</span></button>
                  </>
                )}
              </>
            )}
          </div>
        </>
      )}

      {dlOpen && (
        <div className="dl-panel">
          <div className="eq-head"><span>Загрузки</span><span className="rail-more">{dl.length}</span></div>
          {dl.length === 0 && <div className="dl-sub">Пока ничего не качается</div>}
          {dl.slice(-6).reverse().map((d) => (
            <div key={d.id} className="dl-row">
              <div className="dl-main">
                <div className="dl-title">{d.title}</div>
                <div className="dl-sub">{d.artist} · {d.status === 'done' ? 'готово' : d.status === 'error' ? 'ошибка' : d.pct + '%'}</div>
                <div className="dl-bar"><i style={{ width: (d.status === 'done' ? 100 : d.pct) + '%' }} /></div>
              </div>
            </div>
          ))}
        </div>
      )}

      {big && (
        <div className="big">
          <div className="big-bg" style={current?.cover ? { backgroundImage: 'url(' + current.cover + ')' } : { background: 'var(--grad)' }} />
          <div className="big-veil" />
          <div className="big-top">
            <button className="close-btn" data-tip="Свернуть" aria-label="Закрыть большой экран" onClick={() => setBig(false)}><ChevronDown size={20} strokeWidth={STROKE} /></button>
            <div style={{ display: 'flex', gap: 10 }}>
              {!!current?.ymId && !videoId && (
                <button className="big-btn hi" onClick={async () => {
                  // Поиск клипа больше не глотает сбой: без try ошибка хаба
                  // всплывала необработанным отказом и кнопка молчала.
                  let r: HubMedia[] = []
                  try { r = await hubSearchYT(current.artist + ' ' + current.title) }
                  catch (e: any) { setNote(String((e && e.message) || e)); return }
                  const v = r.find((x) => String(x.id).startsWith('yt:'))
                  if (!v) { setNote('Клип не найден'); return }
                  const vid = String(v.id).slice(3)
                  setVideoId(vid)
                  setVideoThumb('https://i.ytimg.com/vi/' + vid + '/hqdefault.jpg')
                }}>
                  <Play size={16} fill="currentColor" strokeWidth={0} /> Клип
                </button>
              )}
              {videoId && <button className="big-btn" onClick={() => setVideoId('')}>Обложка</button>}
            </div>
          </div>
          <div className="big-body">
            <div className="big-left">
              {videoId ? (
                <div className="video-wrap" style={videoThumb ? { backgroundImage: 'url(' + videoThumb + ')', backgroundSize: 'cover' } : undefined}>
                  <div className="video-overlay">
                    <button className="big-btn hi" onClick={() => hubOpen('https://www.youtube.com/watch?v=' + videoId)}>
                      <Play size={16} fill="currentColor" strokeWidth={0} /> Смотреть клип
                    </button>
                  </div>
                </div>
              ) : (
                <div className="big-art" style={current?.cover ? { backgroundImage: 'url(' + current.cover + ')' } : undefined} />
              )}
              <div className="big-title">{current?.title || 'ничего не играет'}</div>
              <div className="big-artist">{current?.artist || '—'}</div>
              <div className="controls">
                <button className="round icon-btn" data-tip="Предыдущий" aria-label="Предыдущий трек" onClick={() => prev(true)}><SkipBack size={20} strokeWidth={STROKE} /></button>
                <button className="play-btn" data-tip={playing ? 'Пауза' : 'Играть'} aria-label={playing ? 'Пауза' : 'Играть'} onClick={togglePlayOrStart}><PlayGlyph size={24} /></button>
                <button className="round icon-btn" data-tip="Следующий" aria-label="Следующий трек" onClick={() => next(true)}><SkipForward size={20} strokeWidth={STROKE} /></button>
              </div>
            </div>
            <div className="big-lyrics" ref={lyrRef}>
              {lyrics.length
                ? lyrics.map((l, i) => <div key={i} data-on={i === lyrActive ? '1' : '0'} className={'lyr' + (i === lyrActive ? ' on' : '')}>{l.text}</div>)
                : <div className="lyr">{lyrPlain || 'ищу текст…'}</div>}
            </div>
          </div>
        </div>
      )}

      <input
        ref={coverPickRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        hidden
        onChange={async (e) => {
          const f = e.target.files && e.target.files[0]
          e.target.value = ''
          const t = coverTargetRef.current
          if (!f || !t) return
          if (f.size > 4 * 1024 * 1024) { setNote('Картинка больше 4 МБ'); return }
          try {
            const dataUrl = await new Promise<string>((resolve, reject) => {
              const fr = new FileReader()
              fr.onload = () => resolve(String(fr.result || ''))
              fr.onerror = () => reject(new Error('не прочитал файл'))
              fr.readAsDataURL(f)
            })
            const url = await setTrackCover(t.artist, t.title, dataUrl)
            setCoverMap(await trackCovers())
            setQueue((q) => q.map((x) => (x.artist === t.artist && x.title === t.title ? { ...x, cover: url } : x)))
            setNote('Обложка трека обновлена')
          } catch (err) { setNote(String(err)) }
        }}
      />

      {ask && (
        <>
          <div className="confirm-back" onClick={() => setAsk(null)} />
          <div className="confirm-sheet" ref={askRef} role="alertdialog" aria-modal="true" aria-label={ask.text} tabIndex={-1}>
            <div className="confirm-text">{ask.text}</div>
            {ask.hint && <div className="confirm-hint">{ask.hint}</div>}
            <div className="confirm-actions">
              <button className="btn" onClick={() => setAsk(null)}>Отмена</button>
              <button className="btn btn-danger" onClick={() => { const a = ask; setAsk(null); void a?.run() }}>{ask.ok}</button>
            </div>
          </div>
        </>
      )}

      {askInput && (
        <>
          <div className="confirm-back" onClick={() => setAskInput(null)} />
          <div className="confirm-sheet" ref={askInputRef} role="dialog" aria-modal="true" aria-label={askInput.title} tabIndex={-1}>
            <div className="confirm-text">{askInput.title}</div>
            {askInput.hint && <div className="confirm-hint">{askInput.hint}</div>}
            <input
              className="field ask-input"
              autoFocus
              value={askInput.value}
              placeholder={askInput.placeholder}
              onChange={(e) => setAskInput((s) => (s ? { ...s, value: e.target.value } : s))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); const a = askInput; setAskInput(null); void a.run(a.value) }
                else if (e.key === 'Escape') { e.preventDefault(); setAskInput(null) }
              }}
            />
            <div className="confirm-actions">
              <button className="btn" onClick={() => setAskInput(null)}>Отмена</button>
              <button className="btn btn-primary" onClick={() => { const a = askInput; setAskInput(null); void a.run(a.value) }}>{askInput.ok}</button>
            </div>
          </div>
        </>
      )}

      {srcOpen && (
        <>
          <div className="confirm-back" onClick={() => setSrcOpen(false)} />
          <div className="src-panel" ref={srcRef} role="dialog" aria-label="Источники" tabIndex={-1}>
            <div className="src-panel-head">
              <span>Источники</span>
              <button className="btn" disabled={srcBusy} onClick={loadSources}>{srcBusy ? 'проверяю…' : 'Обновить'}</button>
            </div>
            {!srcData && <div className="src-panel-empty">{srcBusy ? 'Опрашиваю источники…' : 'Не удалось получить статус — хаб не отвечает'}</div>}
            {srcData && (
              <>
                <div className="src-panel-sub">
                  {srcData.probes.filter((p) => p.ok).length} из {srcData.probes.length} отвечают
                  {' · '}проверено {fmtUpdated(new Date(srcData.at).toISOString())}
                </div>
                {srcData.probes.map((p) => (
                  <div key={p.id} className={'src-row' + (p.ok ? '' : ' bad')}>
                    <span className={'dot ' + (p.ok ? 'ok' : 'bad')} />
                    <div className="src-row-main">
                      <div className="src-row-name">{p.name}{p.slow && p.ok ? ' · медленно' : ''}</div>
                      <div className="src-row-note">{p.error || p.note || p.format || ''}</div>
                    </div>
                    <div className="src-row-ms">{p.ok ? (p.ms == null ? '—' : p.ms + ' мс') : p.status || 'нет'}</div>
                  </div>
                ))}
                <div className="src-panel-foot">Показываем факт. Обход блокировок — не наша рекомендация.</div>
              </>
            )}
          </div>
        </>
      )}

      {whyPop && (
        <div className="why-pop" ref={whyRef} role="dialog" aria-label="Почему этот трек">
          <div className="why-head">Почему этот трек</div>
          <div className="why-row">
            <span>Похоже на твой вкус</span>
            <b>{Math.round((whyPop.why.similarity || 0) * 100)}%</b>
          </div>
          <div className="why-bar"><i style={{ width: Math.max(2, Math.round((whyPop.why.similarity || 0) * 100)) + '%' }} /></div>
          {/* plays == null — истории нет (каталожный трек). Раньше попап писал
              «ни разу» и «впервые»: это было выдумкой, теперь строки просто нет. */}
          {whyPop.why.plays != null && (
            <div className="why-row">
              <span>Слушал</span>
              <b>{whyPop.why.plays ? times(whyPop.why.plays) : 'ни разу'}</b>
            </div>
          )}
          {whyPop.why.lastPlayedDays != null && (
            <div className="why-row">
              <span>Последний раз</span>
              <b>{whyPop.why.lastPlayedDays} дн. назад</b>
            </div>
          )}
          {whyPop.why.artistLastDays != null && (
            <div className="why-row">
              <span>Артист был</span>
              <b>{whyPop.why.artistLastDays} дн. назад</b>
            </div>
          )}
          {/* Сигналы, которые подняли трек поверх чистого косинуса. */}
          {(whyPop.why.trend ?? 0) > 0 && (
            <div className="why-row"><span>В чартах</span><b>сейчас в топе</b></div>
          )}
          {whyPop.why.lang ? (
            <div className="why-row"><span>Язык профиля</span><b>{whyPop.why.lang}</b></div>
          ) : null}
          {(whyPop.why.affinity ?? 0) > 0 && (
            <div className="why-row"><span>Похожий артист</span><b>рядом с твоими</b></div>
          )}
          {whyPop.why.artistDislikes > 0 && (
            <div className="why-note">Этот артист у тебя в дизлайках — в волну почти не попадает</div>
          )}
        </div>
      )}

      {tip && (
        <div
          className={'tip-live' + (tip.on ? ' on' : '')}
          role="tooltip"
          style={{
            left: Math.max(Math.min(170, (window.innerWidth - 16) / 2) + 8, Math.min(tip.x, window.innerWidth - Math.min(170, (window.innerWidth - 16) / 2) - 8)),
            top: tip.y,
            transform: tip.below ? 'translate(-50%, 0)' : 'translate(-50%, -100%)',
          }}
        >{tip.text}</div>
      )}

      <input
        ref={fileRef}
        type="file"
        accept="audio/*,.mp3,.flac,.m4a,.aac,.ogg,.opus,.wav"
        multiple
        hidden
        onChange={(e) => { if (e.target.files?.length) importFiles(e.target.files); e.target.value = '' }}
      />
    </div>
  )
}
