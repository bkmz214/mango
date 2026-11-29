/**
 * Затравки пополнения каталога: кого/что человек реально хочет слышать.
 *
 * Раньше `/grow` брал артистов только из истории прослушиваний. Но история — самый
 * слабый сигнал: она означает «играло фоном», а не «я это выбрал». Два сигнала честнее:
 *
 *   - поисковые запросы (`data/searches.json`) — человек искал это руками;
 *   - треки в плейлистах (`data/catalog-playlists.json`) — добавил осознанно;
 *   - лайки (`data/listen.json`, `type: 'like'`) — явное действие.
 *
 * Модуль чистый: файлы читает вызывающая сторона, здесь только отбор, склейка и веса.
 * Так поведение проверяется тестом, а не руками на живой истории.
 */

/** Ключ сравнения: регистр, диакритика и пунктуация не должны плодить дубли. */
export function normSeed(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9а-яё]+/gi, ' ')
    .trim()
}

/**
 * Вес сигнала. Поиск и онбординг — выбор руками (3), плейлист и лайк — осознанное
 * действие (2), история — фон (её вес приходит из rank.mjs, здесь 1 только как база).
 * Число независимых сигналов важнее величины одного: артист, которого искали,
 * добавили в плейлист и лайкнули, весит 7 и идёт первым.
 */
export const SEED_WEIGHTS = { search: 3, playlist: 2, like: 2, onboarding: 3, history: 1 }

/** Поисковые запросы — как есть: и артист, и жанровое слово («hardtekk»). */
export function seedsFromSearches(list) {
  const out = []
  for (const raw of Array.isArray(list) ? list : []) {
    const q = String(raw || '').replace(/\s+/g, ' ').trim()
    // Слишком короткое — шум («a»), слишком длинное — уже не запрос, а вставленный текст.
    if (q.length < 2 || q.length > 80) continue
    out.push({ name: q, w: SEED_WEIGHTS.search, source: 'search' })
  }
  return out
}

/** Артисты треков из плейлистов: добавление в плейлист — осознанный выбор. */
export function seedsFromPlaylists(playlists) {
  const out = []
  for (const pl of Array.isArray(playlists) ? playlists : []) {
    for (const t of (pl && pl.tracks) || []) {
      const name = String((t && t.artist) || '').trim()
      if (!name || name.length > 80) continue
      out.push({ name, w: SEED_WEIGHTS.playlist, source: 'playlist' })
    }
  }
  return out
}

/** Лайки: явное действие, у него и в профиле вес 2. */
export function seedsFromLikes(events) {
  const out = []
  for (const ev of Array.isArray(events) ? events : []) {
    const type = String((ev && (ev.type || ev.kind)) || '')
    if (type !== 'like') continue
    const name = String((ev && ev.artist) || '').trim()
    if (!name || name.length > 80) continue
    out.push({ name, w: SEED_WEIGHTS.like, source: 'like' })
  }
  return out
}

/**
 * История — prior, а не ведущий сигнал. Вес берём из rank.mjs (`eventWeight`),
 * чтобы не завести вторую единицу измерения на проект.
 */
export function seedsFromHistory(events, weightFn) {
  const out = []
  const weigh = typeof weightFn === 'function' ? weightFn : () => SEED_WEIGHTS.history
  for (const ev of Array.isArray(events) ? events : []) {
    const w = Number(weigh(ev)) || 0
    if (w <= 0) continue
    const name = String((ev && ev.artist) || '').trim()
    if (!name || name.length > 80) continue
    out.push({ name, w, source: 'history' })
  }
  return out
}

const round2 = (x) => Math.round(x * 100) / 100

/**
 * Склейка всех сигналов в один список затравок.
 *
 * Дедуп по нормализованному имени — это и есть смысл: «ZANY» из поиска и «Zany»
 * из истории должны стать одной затравкой с суммой весов, а не двумя прогонами.
 * Имя для показа — самое длинное написание: у коллабораций оно полное.
 */
export function mergeTasteSeeds(groups, { limit = 12, counts = new Map() } = {}) {
  const byKey = new Map()
  for (const g of Array.isArray(groups) ? groups : []) {
    if (!g) continue
    const name = String(g.name || '').replace(/\s+/g, ' ').trim()
    const key = normSeed(name)
    if (!key || name.length > 80) continue
    const w = Number(g.w) || 0
    if (w <= 0) continue
    const hit = byKey.get(key)
    if (!hit) {
      byKey.set(key, { name, w, sources: new Set([String(g.source || '')]) })
    } else {
      hit.w += w
      if (name.length > hit.name.length) hit.name = name
      if (g.source) hit.sources.add(String(g.source))
    }
  }
  const list = [...byKey.values()]
    .map((x) => ({
      name: x.name,
      w: round2(x.w),
      have: Number(counts.get(String(x.name).toLowerCase())) || 0,
      sources: [...x.sources].filter(Boolean),
    }))
    // При равном весе порядок должен быть воспроизводимым, а не «как легло в Map».
    .sort((a, b) => b.w - a.w || a.name.localeCompare(b.name))
  return list.slice(0, Math.max(1, limit))
}
