/**
 * tools/session-context.mjs — «что человеку нужно прямо сейчас».
 *
 * Зачем отдельный слой. Долгосрочный профиль отвечает на вопрос «что я люблю
 * вообще», и на нём одном волна промахивается: на живой истории владельца
 * 52 старта из 101 умерли раньше пятой секунды, а восемь дожили до минуты.
 * Это не «плохой вкус» — это «не то настроение». Долгосрочный центроид такое
 * различие не видит: он усредняет вечер хардстайла и утро эмбиента в одну точку,
 * которая не значит ничего.
 *
 * Что здесь считается. Берётся текущая сессия (события с разрывом меньше
 * SESSION_GAP_MS), из неё — центроид принятых треков с сильным затуханием по
 * времени: то, что играло двадцать минут назад, важнее того, что играло два
 * часа назад. Вес этого центроида при смешивании с долгосрочным вкусом растёт
 * от числа принятых треков и от цельности сессии: слушаешь одно направление —
 * доверяем «сейчас» сильнее, прыгаешь по жанрам — слабее.
 *
 * Второе, что здесь считается, — быстрые скипы. Сейчас `SKIP_IGNORE_SEC`
 * выбрасывает их из вкуса совсем, и это правильно: трек, брошенный на третьей
 * секунде, ничего не говорит о треке. Но пятьдесят два таких события подряд
 * говорят о НАПРАВЛЕНИИ волны, и этот сигнал до сих пор терялся целиком.
 * Поэтому быстрый скип не трогает оценку трека, а сдвигает вектор сессии в
 * сторону от того, что пролистали: «волна ушла не туда», а не «этот трек плох».
 *
 * Модуль чистый: никакого I/O, векторы приходят аргументами. Поэтому поведение
 * проверяется тестом на синтетических векторах, без каталога и без диска.
 */

const MIN = 60 * 1000

/** Разрыв, после которого начинается новая сессия. */
export const SESSION_GAP_MS = 30 * MIN
/** Затухание внутри сессии: двадцать минут назад весит вдвое меньше, чем сейчас. */
export const SESSION_TAU_MS = 20 * MIN
/** Потолок веса сессии при смешивании с долгосрочным вкусом. */
export const SESSION_MAX_WEIGHT = 0.6
/** Меньше этого числа принятых треков — сессия ещё не направление. */
export const SESSION_MIN_TRACKS = 3
/** С этого числа принятых треков доверие к сессии максимальное. */
export const SESSION_FULL_TRACKS = 5
/** Столько быстрых скипов подряд — и вектор сессии сдвигается от пролистанного. */
export const QUICK_SKIP_STEER_MIN = 3
/** Сила сдвига относительно накопленного вектора сессии. */
export const QUICK_SKIP_STEER = 0.5
/** Столько быстрых скипов одного артиста за сессию — и он уходит из выдачи до конца сессии. */
export const SESSION_ARTIST_BAN = 2

function cosine(a, b) {
  if (!a || !b) return 0
  const n = Math.min(a.length, b.length)
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < n; i += 1) {
    dot += a[i] * b[i]
    na += a[i] * a[i]
    nb += b[i] * b[i]
  }
  if (na === 0 || nb === 0) return 0
  return dot / Math.sqrt(na * nb)
}

function normalize(vec) {
  let n = 0
  for (const v of vec) n += v * v
  n = Math.sqrt(n)
  if (n === 0) return vec
  for (let i = 0; i < vec.length; i += 1) vec[i] /= n
  return vec
}

const normKey = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim()
const firstArtist = (s) => String(s || '').split(',')[0].trim()

/**
 * События текущей сессии, от старых к новым.
 *
 * Сессия обрывается не по календарю, а по паузе: человек ушёл на полчаса —
 * вернулся уже с другим настроением. Если последнее событие старше разрыва,
 * сессии нет вовсе: вчерашний вечер не подсказывает, что включить сейчас.
 *
 * @param {Array<{ts:number}>} events
 * @param {number} now
 * @param {{gapMs?:number}} opts
 * @returns {Array<object>}
 */
export function sessionEvents(events = [], now = Date.now(), { gapMs = SESSION_GAP_MS } = {}) {
  const list = (Array.isArray(events) ? events : [])
    .filter((e) => e && !e.preview && !e.technical && Number(e.ts) > 0 && Number(e.ts) <= now)
  if (!list.length) return []
  const sorted = list.slice().sort((a, b) => Number(a.ts) - Number(b.ts))
  const lastTs = Number(sorted[sorted.length - 1].ts)
  if (now - lastTs > gapMs) return []
  const out = [sorted[sorted.length - 1]]
  for (let i = sorted.length - 2; i >= 0; i -= 1) {
    if (Number(sorted[i + 1].ts) - Number(sorted[i].ts) > gapMs) break
    out.push(sorted[i])
  }
  return out.reverse()
}

/**
 * Состояние сессии по уже разрешённым строкам (у каждой есть вектор).
 *
 * @param {Array<{vec:ArrayLike<number>, ts:number, weight:number, type?:string, artist?:string, quickSkip?:boolean}>} rows
 * @param {number} now
 * @param {object} opts
 * @returns {{
 *   active:boolean, vec:Float32Array|null, weight:number, coherence:number,
 *   accepted:number, quickSkips:number, steered:boolean, tracks:number,
 *   bannedArtists:Set<string>, lastTs:number
 * }}
 */
export function sessionState(rows = [], now = Date.now(), opts = {}) {
  const {
    tauMs = SESSION_TAU_MS,
    maxWeight = SESSION_MAX_WEIGHT,
    minTracks = SESSION_MIN_TRACKS,
    fullTracks = SESSION_FULL_TRACKS,
    steerMin = QUICK_SKIP_STEER_MIN,
    steer = QUICK_SKIP_STEER,
    artistBan = SESSION_ARTIST_BAN,
  } = opts

  const empty = {
    active: false,
    vec: null,
    weight: 0,
    coherence: 0,
    accepted: 0,
    quickSkips: 0,
    steered: false,
    tracks: 0,
    bannedArtists: new Set(),
    lastTs: 0,
  }

  const list = (Array.isArray(rows) ? rows : [])
    .filter((r) => r && r.vec && r.vec.length && Number.isFinite(Number(r.ts)))
  if (!list.length) return empty
  const dim = list[0].vec.length

  // Принятое и пролистанное — разные вещи, и складывать их в один центроид нельзя.
  const accepted = []
  const quick = []
  for (const r of list) {
    if (r.vec.length !== dim) continue
    const isSkip = String(r.type || '') === 'skip'
    if (isSkip) {
      if (r.quickSkip) quick.push(r)
      continue
    }
    // Голый start (даже незакрытый с весом +0.15) — не «принял трек» в сессии:
    // принятый трек — это дослушивание или лайк, иначе 3 пролистанных песни
    // тянут сессионный центроид в чужой жанр.
    if (Number(r.weight) > 0 && String(r.type || '') !== 'start') accepted.push(r)
  }

  const lastTs = list.reduce((a, r) => Math.max(a, Number(r.ts) || 0), 0)
  const bannedArtists = new Set()
  if (quick.length) {
    const perArtist = new Map()
    for (const r of [...list].sort((a,b) => a.ts - b.ts)) {
      const a = normKey(firstArtist(r.artist))
      if (!a) continue
      if (r.type === 'like' || (r.type === 'finish' && r.weight > 0)) {
        perArtist.delete(a)
        bannedArtists.delete(a)
        continue
      }
      if (r.type !== 'skip' || !r.quickSkip) continue
      const n = (perArtist.get(a) || 0) + 1
      perArtist.set(a, n)
      if (n >= artistBan) bannedArtists.add(a)
    }
  }

  if (!accepted.length) {
    return { ...empty, explore: quick.length >= steerMin ? .5 : 0, quickSkips: quick.length, tracks: list.length, bannedArtists, lastTs }
  }

  // Центроид принятых с затуханием: «сейчас» весит больше, чем полчаса назад.
  const acc = new Float32Array(dim)
  let evidence = 0
  for (const r of accepted) {
    const age = Math.max(0, now - Number(r.ts))
    const decay = Math.exp(-age / Math.max(1, tauMs))
    const w = Math.max(0, Number(r.weight) || 0) * decay
    if (!w) continue
    for (let i = 0; i < dim; i += 1) acc[i] += (Number(r.vec[i]) || 0) * w
    evidence += w
  }
  if (!evidence) {
    return { ...empty, quickSkips: quick.length, tracks: list.length, bannedArtists, lastTs }
  }

  const centroid = normalize(Float32Array.from(acc))

  // Цельность: средний косинус принятых к их же центроиду. Одно настроение -> ~1,
  // прыжки по жанрам -> низко. Именно это отличает «слушаю вечер хардстайла» от
  // «листаю всё подряд».
  let coherence = 0
  if (accepted.length >= 2) {
    let sum = 0
    for (const r of accepted) sum += cosine(centroid, r.vec)
    coherence = Math.max(0, Math.min(1, sum / accepted.length))
  } else {
    // Один трек — не направление. Цельность нулевая, а не единичная: иначе
    // единственное прослушивание получало бы максимальное доверие.
    coherence = 0
  }

  // Быстрые скипы — отказ от направления, в которое ушла волна.
  //
  // Считаем массу отказов с тем же затуханием, что и у принятого: сорок скипов
  // час назад — это история, а не «прямо сейчас». Отталкиваемся только когда
  // отказов не меньше половины массы принятия: если человек уже нашёл своё и
  // слушает двадцать треков подряд, старый мусор вектор только испортит.
  //
  // Проверка на живой истории владельца: в самой большой сессии 43 трека с
  // векторами, из них 3 принято и 40 пролистано за пять секунд. Прежнее правило
  // («три скипа после последнего принятого») здесь не срабатывало вовсе: последним
  // событием был start, и сдвиг молчал ровно там, где он нужнее всего.
  let rejectMass = 0
  const away = new Float32Array(dim)
  for (const r of quick) {
    const age = Math.max(0, now - Number(r.ts))
    const d = Math.exp(-age / Math.max(1, tauMs))
    if (!d) continue
    for (let i = 0; i < dim; i += 1) away[i] += (Number(r.vec[i]) || 0) * d
    rejectMass += d
  }
  // Масса отказов нужна дважды: для сдвига вектора и для веса сессии.
  let steered = false
  if (quick.length >= steerMin && rejectMass >= evidence * 0.5) {
    const awayVec = normalize(away)
    // Сила сдвига растёт с перевесом отказов, но не больше полного шага.
    const ratio = Math.min(1, rejectMass / Math.max(1e-6, evidence))
    const k = steer * evidence * ratio
    for (let i = 0; i < dim; i += 1) acc[i] -= awayVec[i] * k
    steered = true
  }

  const vec = normalize(acc)

  // Доверие к сессии: сколько принятых треков, насколько они цельные и —
  // главное — насколько принятие перевешивает отказы.
  // Лайк и дослушивание одной песни не подтверждают направление дважды.
  const confirmed = new Set(accepted.filter(r => r.track && r.track !== '|' &&
    (r.type === 'like' || r.type === 'finish') && now - r.ts <= tauMs).map(r => r.track))
  const volume = Math.min(1, (accepted.length + (confirmed.size >= 2 ? 2 : 0)) / Math.max(1, fullTracks))
  const focus = 0.5 + 0.5 * coherence
  // Доля принятия в общем сигнале сессии. Без неё нормированный вектор весил
  // полные проценты даже там, где положительного сигнала почти нет. На живой
  // истории это давало уход из хардстайла в русский поп после сессии
  // «3 start по 0.15 против 40 быстрых скипов». Сорок отказов говорят, куда
  // НЕ надо; куда надо — они не говорят, и делать вид, что говорят, нельзя.
  const dominance = evidence / Math.max(1e-6, evidence + rejectMass)
  const weight = Math.max(0, Math.min(1, maxWeight * volume * focus * dominance))

  // Отказов много, принятия мало — вкус тут ни при чём, волна не угадала.
  // Двигать профиль некуда: «вот это надо» человек не сказал. Но повторять ту
  // же выдачу глупо, поэтому отдаём наружу «надо шире» — вызывающий поднимет
  // новизну. Это и есть exploration, которого у нас не было: Spotify делает
  // его контекстным бандитом, нам хватает доли отказов в сессии.
  const total = accepted.length + quick.length
  const explore = quick.length >= steerMin && total > 0
    ? Math.max(0, Math.min(1, (quick.length - accepted.length) / total))
    : 0

  return {
    active: accepted.length >= minTracks && weight > 0,
    vec,
    weight: Math.round(weight * 1000) / 1000,
    coherence: Math.round(coherence * 1000) / 1000,
    accepted: accepted.length,
    quickSkips: quick.length,
    steered,
    // 0 — волна угадала; ближе к 1 — почти всё пролистано, надо шире.
    explore: Math.round(explore * 1000) / 1000,
    tracks: list.length,
    bannedArtists,
    lastTs,
  }
}

/**
 * Смешивание долгосрочного вкуса с сессией. Вес сессии уже посчитан в
 * sessionState и ограничен SESSION_MAX_WEIGHT: «сейчас» уточняет вкус, но не
 * переписывает его — иначе один вечер в необычном настроении сдвинул бы профиль.
 *
 * @param {{vec:ArrayLike<number>, evidence?:number, topArtists?:string[]}|null} prior
 * @param {ReturnType<typeof sessionState>|null} session
 * @returns {{vec:Float32Array, evidence:number, topArtists:string[], session?:object}|null}
 */
export function blendSession(prior, session) {
  if (!session || !session.vec || !session.vec.length || !(session.weight > 0)) return prior || null
  if (!prior || !prior.vec || !prior.vec.length) {
    return { vec: normalize(Float32Array.from(session.vec)), evidence: 0, topArtists: [], session }
  }
  const w = Math.max(0, Math.min(1, session.weight))
  const dim = prior.vec.length
  const acc = new Float32Array(dim)
  for (let i = 0; i < dim; i += 1) {
    acc[i] = (Number(prior.vec[i]) || 0) * (1 - w) + (Number(session.vec[i]) || 0) * w
  }
  return {
    vec: normalize(acc),
    evidence: Number(prior.evidence) || 0,
    topArtists: prior.topArtists || [],
    session,
  }
}
