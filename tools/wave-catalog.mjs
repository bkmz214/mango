import { normalizeKey, getVector, openCatalog } from './catalog.mjs';
import { versionBonus } from './version-taste.mjs'
import { matrixFor, profileCosine, cosinePair, centerVector } from './vector-cache.mjs'
// Вес события — общий с rank.mjs: иначе played_ratio считается по-разному в двух местах.
import { eventWeight, feedbackEvents, READY_EVIDENCE, buildWhy, MAX_PER_ARTIST, trackKey } from './rank.mjs'
import { decadeOfYear, yearBonus } from './year-signal.mjs'
import { trackLang, langBonus, langLabel, langPenalty, LANG_BONUS_MAX } from './lang.mjs'
import { artistKeyOf, artistGroupKey, affinityMap, AFFINITY_BOOST } from './artist-affinity.mjs'
import { waveKeyOf } from './wave-exclude.mjs'
import { tasteFilterPenalty } from './taste-guards.mjs'

const DAY = 86400000;

/**
 * Показатель сжатия доли направления вкуса (см. compress() в rankCatalog).
 * 0.7 — замер: при 1.0 редкие направления не получают шанса, при 0.5
 * доминирующее направление перестаёт быть доминирующим.
 */
export const SHARE_POW = 0.7

/** Финальный проход по лимиту исполнителя: одна причина для всех веток. */
function capArtistRows(rows, limit, perArtist = MAX_PER_ARTIST) {
  const seen = new Set()
  const counts = new Map()
  const out = []
  for (const row of rows || []) {
    if (!row || seen.has(row.id)) continue
    const key = artistGroupKey(row.artist)
    if (key) {
      const n = counts.get(key) || 0
      if (n >= perArtist) continue
      counts.set(key, n + 1)
    }
    seen.add(row.id)
    out.push(row)
    if (out.length >= limit) break
  }
  return out
}

/**
 * Потолок добавки за темп. Держим маленьким: разброс косинусов в пуле 0.85,
 * и добавка 0.05 сдвигает только близкие по оценке треки — ровно то, что
 * нужно, чтобы «Для тренировки» отдавала побыстрее, не теряя вкус.
 */
export const TEMPO_BONUS_MAX = 0.15

/**
 * Насколько далеко по темпу может быть трек в станции-занятии, с октавной
 * поправкой. 35 bpm — замер 2026-12-06: в жанрах «Для тренировки» 69% каталога
 * лежит в пределах 30 bpm от цели 150, поэтому фильтр оставляет ~1500 треков
 * и станция не пустеет.
 *
 * Это НЕ замена TEMPO_BONUS_MAX. Бонус отвечает на «который из подходящих
 * ближе», фильтр — на «этот вообще для этой станции?». Потолок бонуса остаётся
 * 0.15: поднимать его нельзя, иначе станция теряет вкус.
 */
export const TEMPO_FILTER_BPM = Number(process.env.TEMPO_FILTER_BPM ?? 35)

/**
 * Какая доля выдачи станции закреплена за ядром жанров (поле `core`).
 *
 * Замер 2026-12-11: при 0.4 в «Для тренировки» Hardcore+Techno получают
 * 24 места из 60, Dance добирает остальное. Без квоты (только добавка к
 * оценке) ядро давало 27-42 % и дальше не росло — косинус вкуса у большого
 * жанра систематически выше, и добавка его не перебивает.
 *
 * Верх почти всегда нечётный: если ядро не набрало квоту, остаток отдаётся
 * добивке, чтобы станция не опустела.
 */
export const CORE_GENRE_SHARE = 0.4

/**
 * Какая доля фактического разброса оценок уходит в температуру softmax при
 * новизне 1.
 *
 * Замер на этой библиотеке (300 показов на уровень, 4731 трек). Уникальных
 * треков при новизне 0 / 0.3 / 0.6 / 1 и медиана вкуса при дефолтных 0.3:
 *
 *   доля 0.5   72 /  97 / 143 / 175    медиана 0.564   НЕ монотонно на малом каталоге
 *   доля 1.0   72 / 114 / 178 / 193    медиана 0.556   НЕ монотонно на малом каталоге
 *   доля 1.5   72 / 145 / 190 / 205    медиана 0.546   монотонно везде
 *
 * Взято 1.5: единственное значение, при котором рост новизны не уменьшает
 * число уникальных треков и на большом каталоге, и на 240-трековом тестовом.
 * Плата — медиана вкуса на дефолтных 0.3 падает с 0.565 до 0.546.
 */
const NOVELTY_SHARE = 1.5;

const PERSONAL_MIN_SIMILARITY = .2
const PERSONAL_DISCOVERY_MARGIN = .3

// Порог готовности — общий с rank.mjs (одна единица измерения на проект).
// Реэкспорт, чтобы не менять импорты в hub-server.mjs.
export { READY_EVIDENCE };

export function cosine(a, b) {
  if (!a || !b) return 0;
  const n = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / Math.sqrt(na * nb);
}

function normalize(vec) {
  let n = 0;
  for (const v of vec) n += v * v;
  n = Math.sqrt(n);
  if (n === 0) return vec;
  for (let i = 0; i < vec.length; i += 1) vec[i] /= n;
  return vec;
}

/**
 * Профиль вкуса: взвешенная сумма векторов прослушанного, с затуханием по времени.
 * Прослушивание локального трека засчитывается, если такой же трек есть в каталоге
 * (совпадение по нормализованному artist+title).
 */
/** События → векторы с весами и затуханием. Общая часть для одного и для нескольких профилей. */
// Профилю нужны сырые векторы только из истории. Сохраняем прежнее правило:
// при совпадении нормализованных названий берём последний трек с вектором.
const eventIndexes = new WeakMap();
const artistVectorIndexes = new WeakMap();
function eventIndex(db) {
  const version = db.prepare('PRAGMA data_version').get().data_version;
  const changes = db.prepare('SELECT total_changes() AS n').get().n;
  const cached = eventIndexes.get(db);
  if (cached?.version === version && cached.changes === changes) return cached.ids;
  const ids = new Map();
  for (const row of db.prepare('SELECT t.id, t.artist, t.title FROM tracks t JOIN vectors v ON v.track_id = t.id').iterate()) {
    ids.set(normalizeKey(row.artist, row.title), row.id);
  }
  eventIndexes.set(db, { version, changes, ids });
  return ids;
}

// Векторы всех каталожных треков артиста нужны только для ручного дизлайка
// артиста (scope:'artist'): раньше событие с пустым title не находило ни одного
// вектора и не влияло на центр вкуса. Кэш по data_version/total_changes.
function artistVectors(db, name, libVectors = null, seedVectors = null) {
  const key = artistGroupKey(name)
  if (!key) return []
  const version = db.prepare('PRAGMA data_version').get().data_version
  const changes = db.prepare('SELECT total_changes() AS n').get().n
  let cached = artistVectorIndexes.get(db)
  if (!cached || cached.version !== version || cached.changes !== changes) {
    // Индекс всех артистов строится один раз на версию БД, а не полным сканом
    // каталога на каждый дизлайкнутый ключ: при K дизлайках это 1×N вместо K×N.
    const byKey = new Map()
    for (const row of db.prepare('SELECT t.id, t.artist FROM tracks t JOIN vectors v ON v.track_id = t.id').iterate()) {
      const group = artistGroupKey(row.artist)
      if (!group) continue
      const vec = getVector(db, row.id)
      if (!vec) continue
      let list = byKey.get(group)
      if (!list) { list = []; byKey.set(group, list) }
      list.push(vec)
    }
    cached = { version, changes, byKey }
    artistVectorIndexes.set(db, cached)
  }
  // Локальные и seed-треки не лежат в каталоге, но их векторы тоже должны
  // участвовать в дизлайке артиста (scope:'artist').
  const extra = [
    ...(libVectorIndex(libVectors).byArtist.get(key) || []),
    ...(seedVectorIndex(seedVectors).byArtist.get(key) || []),
  ]
  return (cached.byKey.get(key) || []).concat(extra)
}

const libVectorIndexes = new WeakMap();
const seedVectorIndexes = new WeakMap();
function libVectorIndex(source) {
  const count = source && typeof source === 'object' ? Object.keys(source).length : 0;
  const hit = source && typeof source === 'object' ? libVectorIndexes.get(source) : null;
  if (hit && hit.count === count) return hit;
  const byId = new Map();
  const byKey = new Map();
  const byArtist = new Map();
  for (const [id, entry] of Object.entries(source || {})) {
    if (!entry || !Array.isArray(entry.vec) || !entry.vec.length) continue;
    const v = Float32Array.from(entry.vec);
    byId.set(String(id), v);
    if (entry.artist && entry.title) byKey.set(normalizeKey(entry.artist, entry.title), v);
    const group = artistGroupKey(entry.artist || '');
    if (group) {
      const list = byArtist.get(group);
      if (list) list.push(v);
      else byArtist.set(group, [v]);
    }
  }
  const value = { count, byId, byKey, byArtist };
  if (source && typeof source === 'object') libVectorIndexes.set(source, value);
  return value;
}
function seedVectorIndex(source) {
  const count = source && typeof source === 'object' ? Object.keys(source).length : 0;
  const version = source && typeof source === 'object' && globalThis.__seedVectors === source ? (globalThis.__seedVecsVersion || 0) : 0;
  const hit = source && typeof source === 'object' ? seedVectorIndexes.get(source) : null;
  if (hit && hit.count === count && hit.version === version) return hit;
  const byKey = new Map();
  const byArtist = new Map();
  for (const [key, entry] of Object.entries(source || {})) {
    if (!entry || !Array.isArray(entry.vec) || !entry.vec.length) continue;
    const v = Float32Array.from(entry.vec);
    byKey.set(key, v);
    const artist = entry.artist || String(key).split('|')[0];
    const group = artistGroupKey(artist);
    if (group) {
      const list = byArtist.get(group);
      if (list) list.push(v);
      else byArtist.set(group, [v]);
    }
  }
  const value = { count, version, byKey, byArtist };
  if (source && typeof source === 'object') seedVectorIndexes.set(source, value);
  return value;
}

function collectEvents(db, events, { decayDays = 21, now = Date.now(), libVectors = null, seedVectors = null, session = false, allEvents = false } = {}) {
  let byKey;
  const vectors = new Map();
  function vector(id) {
    if (id == null) return null;
    if (!vectors.has(id)) vectors.set(id, getVector(db, id));
    return vectors.get(id);
  }
  // Локальные треки (PC-загрузки, импорт из Яндекса) в каталог не попадают — их векторы
  // лежат в data/library-vectors.json, ключ — songId Navidrome. Ищем по songId, затем по artist+title.
  const { byId: libById, byKey: libByKey } = libVectorIndex(libVectors);

  // Треки, которых нет в каталоге: SoundCloud и всё, что эмбеддилось «на месте».
  // Векторы лежат в data/seed-vectors.json, ключ — normalizeKey(artist, title).
  // Без этого блока прослушивание SC-трека не влияло на профиль вообще: событие
  // есть, вектора нет, строка молча выбрасывалась.
  const { byKey: seedByKey } = seedVectorIndex(seedVectors);

  const rows = [];
  const artists = new Map();
  // Скип, за которым было дослушивание, в профиль не идёт: человек трек принял.
  for (const ev of feedbackEvents(events, now, session)) {
    // Для сессионной политики нужны и нулевые по весу события (резолвнутый
    // старт, быстрый скип): без них не отличить «послушал 20 секунд» от
    // «пролистал за секунду». В профиль такие строки не попадают.
    if (allEvents && (ev.preview || ev.technical)) continue
    // weightScale (постепенный возврат старой истории) уже учтён в eventWeight,
    // поэтому штрафы скипов и усталость артиста видят ту же шкалу.
    const weight = eventWeight(ev);
    if (!weight && !allEvents) continue;
    const ageDays = Math.max(0, (now - (ev.ts || now)) / DAY);
    const decay = Math.exp(-ageDays / decayDays);
    // Дизлайк или лайк артиста (scope:'artist', в т.ч. импорт из Яндекса)
    // приходит с пустым title и без catalogId/songId. Размазываем вес по
    // векторам треков артиста: центр вкуса сдвигается, но один артист не
    // переворачивает профиль; лайк с catalogId и пустым title — это лайк
    // трека из старых клиентов, его нельзя принимать за лайк артиста.
    // Для лайка артист ещё и попадает в topArtists (через affinity-граф).
    const artistOnly = !String(ev.title || '').trim() && !ev.catalogId && !ev.songId && String(ev.artist || '').trim()
    if ((ev.type === 'dislike' || ev.type === 'like') && artistOnly) {
      const vecs = artistVectors(db, ev.artist, libVectors, seedVectors);
      if (!vecs.length) continue;
      const share = weight / vecs.length;
      if (weight > 0) artists.set(ev.artist, (artists.get(ev.artist) || 0) + weight * decay);
      for (const vec of vecs) {
        rows.push({
          vec, weight: share, decay, artist: ev.artist,
          track: 'artist:' + artistGroupKey(ev.artist),
          ts: Number(ev.ts) || now, type: String(ev.type || ''), quickSkip: Boolean(ev.quickSkip),
          pos: Number(ev.pos) || 0, dur: Number(ev.dur) || 0, ratio: ev.ratio,
        });
      }
      continue;
    }
    const vec = ev.catalogId
      ? vector(ev.catalogId)
      : (ev.songId ? libById.get(String(ev.songId)) : null)
        || vector((byKey ??= eventIndex(db)).get(normalizeKey(ev.artist, ev.title)))
        || libByKey.get(normalizeKey(ev.artist, ev.title))
        || seedByKey.get(normalizeKey(ev.artist, ev.title));
    if (!vec) continue;
    // topArtists — «кого я слушаю», а не «кого я лайкнул»: положительный вес
    // с затуханием. Раньше здесь были только like/dislike, и профиль показывал
    // 2 артиста при 72 в истории — отсюда ложный диагноз «профиль тонкий»
    // в docs/DESIGN-NEXT-CHAT-8.md.
    if (weight > 0) artists.set(ev.artist, (artists.get(ev.artist) || 0) + weight * decay);
    rows.push({
      vec, weight, decay, artist: ev.artist, track: trackKey(ev.artist, ev.title),
      // Сессионному слою нужны время, тип и метка быстрого скипа. aggregateRows
      // читает только vec/weight/decay, поэтому лишние поля ничего не ломают.
      ts: Number(ev.ts) || now,
      type: String(ev.type || ''),
      quickSkip: Boolean(ev.quickSkip),
      pos: Number(ev.pos) || 0,
      dur: Number(ev.dur) || 0,
      ratio: ev.ratio,
      selected: Boolean(ev.selected),
    });
  }
  return { rows, artists };
}

/**
 * Строки событий с векторами — вход для tools/session-context.mjs.
 *
 * Отдельная обёртка, а не экспорт collectEvents: снаружи нужен именно список
 * строк, а artists и агрегаты — внутренняя кухня профиля. Сессия считается по
 * СВОИМ событиям (окно последней сессии), поэтому вызывающий сначала сужает
 * журнал через sessionEvents(), а потом просит здесь векторы.
 */
export function sessionRows(db, events, opts = {}) {
  return collectEvents(db, events, { ...opts, session: true }).rows;
}

/** Строки сессии вместе с нулевыми по весу стартами/скипами — для Wave 2.0. */
export function policySessionRows(db, events, opts = {}) {
  return collectEvents(db, events, { ...opts, session: true, allEvents: true }).rows;
}

export const ARTIST_MASS_CAP = 0.12

function rowArtistGroup(row) {
  if (!row) return ''
  if (row._ag !== undefined) return row._ag
  return (row._ag = artistGroupKey(row.artist || ''))
}

/**
 * Множители для баланса артистов в профиле.
 *
 * Раньше один артист с 15 дослушиваниями перевешивал несколько других.
 * Доля артиста в итоговой положительной массе ограничивается max(12%, 1/N):
 * при двух артистах это 50/50, при десяти — не больше 12%. Ограничение
 * применяется к ПРОФИЛЮ ЦЕЛИКОМ (до разбиения на направления), а множитель
 * масштабирует и положительные, и отрицательные веса артиста — иначе дизлайк
 * становился бы относительно сильнее. Evidence считается по исходным весам.
 */
function artistBalanceScale(rows) {
  let posTotal = 0
  const posByArtist = new Map()
  for (const r of rows) {
    const w = r.weight * r.decay
    if (!(w > 0)) continue
    posTotal += w
    const key = rowArtistGroup(r)
    if (key) posByArtist.set(key, (posByArtist.get(key) || 0) + w)
  }
  const scale = new Map()
  const count = posByArtist.size
  if (count > 1 && posTotal > 0) {
    const targetShare = Math.max(ARTIST_MASS_CAP, 1 / count)
    const capped = new Map(posByArtist)
    // Ищем общий потолок T, при котором каждый вес > T опускается до T.
    // Для двух артистов сходится к 50/50, для десяти — к доле 12%.
    for (let iter = 0; iter < 60; iter += 1) {
      let total = 0
      for (const v of capped.values()) total += v
      if (!(total > 0)) break
      const limit = total * targetShare
      let changed = false
      for (const [key, value] of capped) {
        if (value > limit * (1 + 1e-9)) { capped.set(key, limit); changed = true }
      }
      if (!changed) break
    }
    for (const [key, mass] of posByArtist) {
      const limit = capped.get(key)
      if (limit < mass - 1e-9) scale.set(key, Math.max(0, limit / mass))
    }
  }
  return scale
}

function aggregateRows(rows, dim, scales = null) {
  const scale = scales || artistBalanceScale(rows)
  let acc = null;
  let evidence = 0;
  for (const r of rows) {
    if (r.vec.length !== dim) continue;
    if (!acc) acc = new Float32Array(dim);
    const raw = r.weight * r.decay;
    const w = raw * (scale.get(rowArtistGroup(r)) || 1);
    for (let i = 0; i < dim; i += 1) acc[i] += r.vec[i] * w;
    // Вектор — со знаком (дизлайк уводит в сторону), evidence — по модулю:
    // это мера количества сигнала, а не его направления.
    evidence += Math.abs(raw);
  }
  return { vec: acc ? normalize(acc) : null, evidence };
}

const round2 = (x) => Math.round(x * 100) / 100;

const profileMemo = new WeakMap(); // db -> Map<key, { at, value }>

/**
 * Сигнатура журнала событий для кэшей: все поля, влияющие на вес/вектор.
 * Одних ts/type.length недостаточно — like A и like B с тем же временем
 * давали одинаковый ключ и чужой профиль из кэша.
 */
function eventListSignature(list) {
  let h1 = 2166136261;
  let h2 = 0x9e3779b9;
  for (const ev of list || []) {
    const s = [
      ev?.type ?? '', ev?.artist ?? '', ev?.title ?? '', ev?.catalogId ?? '', ev?.songId ?? '', ev?.ymId ?? '',
      ev?.ts ?? '', ev?.weightScale ?? 1, ev?.selected ? 1 : 0, ev?.preview ? 1 : 0, ev?.technical ? 1 : 0,
      ev?.quickSkip ? 1 : 0, ev?.ratio ?? '', ev?.pos ?? '', ev?.dur ?? '', ev?.boundedSkip ?? '', ev?.resolvedStart ? 1 : 0,
    ].join('\u0001');
    for (let i = 0; i < s.length; i += 1) {
      const c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 16777619);
      h2 = Math.imul(h2 ^ c, 2246822519);
      h2 = (h2 << 13) | (h2 >>> 19);
    }
    h1 = Math.imul(h1 ^ 0x1f, 16777619);
    h2 = Math.imul(h2 ^ 0x2f, 2246822519);
  }
  return `${(list || []).length}:${h1 >>> 0}:${h2 >>> 0}`;
}

export function buildProfile(db, events, opts = {}) {
  const t0 = Date.now();
  try {
    const list = events || [];
    let dbStamp = 0;
    try {
      dbStamp = `${db.prepare('PRAGMA data_version').get().data_version}:${db.prepare('SELECT total_changes() AS n').get().n}`;
    } catch { /* тестовый db без PRAGMA */ }
    const seedCount = opts.seedVectors ? Object.keys(opts.seedVectors).length : 0;
    const libCount = opts.libVectors ? Object.keys(opts.libVectors).length : 0;
    // now влияет на decay, но локальный слой зовёт buildProfile(..., now=Date.now())
    // на каждый запрос: округляем до минуты, иначе кэш не попадает никогда.
    const nowBucket = Math.floor((Number(opts.now) || Date.now()) / 60000);
    const key = `${eventListSignature(list)}:${opts.decayDays || 21}:${nowBucket}:${seedCount}:${vectorSourceId(opts.seedVectors)}:${libCount}:${vectorSourceId(opts.libVectors)}:${dbStamp}`;
    const memoHit = memoGet(profileMemo, db, key);
    if (memoHit) return memoHit;
    const { rows, artists } = collectEvents(db, events, opts);
    const dim = rows.length ? rows[0].vec.length : 0;
    const { vec, evidence } = aggregateRows(rows, dim);
    const topArtists = [...artists.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name]) => name);
    const value = { vec, evidence: round2(evidence), topArtists };
    memoSet(profileMemo, db, key, value);
    return value;
  } finally {
    globalThis.__perf?.record('buildProfile', Date.now() - t0);
  }
}

/** Выборка событий с равномерным шагом: кластеры не нужно считать по всей истории. */
function sampleRows(rows, max) {
  if (rows.length <= max) return rows;
  const step = rows.length / max;
  const out = [];
  for (let i = 0; i < max; i += 1) out.push(rows[Math.floor(i * step)]);
  return out;
}

/** Раздать все события ближайшему центру: один проход, O(N·k). */
function assignToCenters(rows, centers) {
  const assign = new Array(rows.length).fill(0);
  for (let i = 0; i < rows.length; i += 1) {
    let bi = 0;
    let bs = -Infinity;
    for (let c = 0; c < centers.length; c += 1) {
      const v = cosine(centers[c], rows[i].vec);
      if (v > bs) { bs = v; bi = c }
    }
    assign[i] = bi;
  }
  return assign;
}

/** k-means по векторам событий: инициализация «самый далёкий от уже выбранных». */
function clusterVectors(rows, k, iters = 8) {
  const centers = [rows[0].vec];
  while (centers.length < k) {
    let best = -1;
    let bestSim = Infinity;
    for (let i = 0; i < rows.length; i += 1) {
      let sim = -Infinity;
      for (const c of centers) {
        const v = cosine(c, rows[i].vec);
        if (v > sim) sim = v;
      }
      if (sim < bestSim) { bestSim = sim; best = i }
    }
    if (best < 0 || bestSim > 0.995) break; // направления почти совпали — лишний центроид не нужен
    centers.push(rows[best].vec);
  }
  const assign = new Array(rows.length).fill(0);
  const dim = rows[0].vec.length;
  for (let it = 0; it < iters; it += 1) {
    for (let i = 0; i < rows.length; i += 1) {
      let bi = 0;
      let bs = -Infinity;
      for (let c = 0; c < centers.length; c += 1) {
        const v = cosine(centers[c], rows[i].vec);
        if (v > bs) { bs = v; bi = c }
      }
      assign[i] = bi;
    }
    for (let c = 0; c < centers.length; c += 1) {
      const acc = new Float64Array(dim);
      let n = 0;
      for (let i = 0; i < rows.length; i += 1) {
        if (assign[i] !== c) continue;
        const w = Math.abs(rows[i].weight * rows[i].decay) || 1;
        for (let d = 0; d < dim; d += 1) acc[d] += rows[i].vec[d] * w;
        n += 1;
      }
      if (n) centers[c] = normalize(acc);
    }
  }
  return { centers, assign };
}

export function playlistDirections(rows = []) {
  if (rows.length < 8) return null;
  const sample = sampleRows(rows, 400);
  const { centers } = clusterVectors(sample, Math.min(4, Math.floor(sample.length / 4)));
  const counts = new Uint32Array(centers.length);
  const weights = new Float64Array(centers.length);
  const artists = Array.from({ length: centers.length }, () => new Map());
  const assign = assignToCenters(rows, centers);
  assign.forEach((c, i) => {
    const w = Math.abs(Number(rows[i].weight) || 0) || 1;
    counts[c]++;
    weights[c] += rows[i].weight;
    if (rows[i].artist) artists[c].set(rows[i].artist, (artists[c].get(rows[i].artist) || 0) + w);
  });
  const total = weights.reduce((a, w) => a + Math.max(0, w), 0) || 1;
  const profiles = centers.map((vec, i) => ({
    vec,
    share: Math.max(0, weights[i]) / total,
    topArtists: [...artists[i].entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name]) => name),
  })).filter((p, i) => counts[i] >= 3 && p.share > 0);
  return profiles.length > 1 ? profiles : null;
}

/**
 * Вкус как несколько направлений, а не одна средняя точка: у меlомана «среднее» по всем
 * жанрам не значит ничего, а 3-5 центроидов дают каждому жанру своего кандидата.
 */
const profilesMemo = new WeakMap(); // db -> Map<key, { at, value }>
const vectorSourceIds = new WeakMap();
let nextVectorSourceId = 1;
function vectorSourceId(source) {
  if (!source || typeof source !== 'object') return 0;
  let id = vectorSourceIds.get(source);
  if (!id) { id = nextVectorSourceId++; vectorSourceIds.set(source, id); }
  // seedVecs мутируется in-place (rememberSeedVec), поэтому одной идентичности
  // объекта мало: версия растёт при каждой записи и инвалидирует индексы/кэши.
  const version = globalThis.__seedVectors === source ? (globalThis.__seedVecsVersion || 0) : 0;
  return `${id}:${version}`;
}

function memoGet(store, db, key) {
  const map = db && typeof db === 'object' ? store.get(db) : null;
  const hit = map && map.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at >= 60000) { map.delete(key); return null; }
  map.delete(key);
  map.set(key, hit);
  return hit.value;
}
function memoSet(store, db, key, value, cap = 8) {
  if (!db || typeof db !== 'object') return;
  let map = store.get(db);
  if (!map) { map = new Map(); store.set(db, map); }
  map.delete(key);
  map.set(key, { at: Date.now(), value });
  while (map.size > cap) map.delete(map.keys().next().value);
}

function buildProfilesImpl(db, events, { maxProfiles = 8, minShare = 0.05, recentWindow = 30, mergeCos = 0.97, ...opts } = {}) {
  // k-means пересчитывается на каждый запрос волны: на 81 событии это 47 мс, а на пределе
  // истории (5000 событий) выросло бы до секунд. Кэш по отпечатку журнала событий, TTL 60 с.
  const list = events || [];
  // Число seed-векторов в ключе: вектор трека появляется ПОЗЖЕ события, и без
  // этого кэш мог отдать профиль, посчитанный до его появления.
  const seedCount = opts.seedVectors ? Object.keys(opts.seedVectors).length : 0;
  const libCount = opts.libVectors ? Object.keys(opts.libVectors).length : 0;
  // Не только число ключей: замена/пересчёт существующего вектора при том же
  // количестве должна сбрасывать кэш. loadLibVectors() отдаёт новый объект при
  // изменении файла, поэтому id объекта ловит это без хеширования всех векторов.
  const seedId = vectorSourceId(opts.seedVectors);
  const libId = vectorSourceId(opts.libVectors);
  let dbStamp = 0;
  try {
    dbStamp = `${db.prepare('PRAGMA data_version').get().data_version}:${db.prepare('SELECT total_changes() AS n').get().n}`;
  } catch { /* тестовый/нестандартный db — без версии */ }
  const memoKey = `${eventListSignature(list)}:${maxProfiles}:${minShare}:${mergeCos}:${opts.decayDays || 21}:${seedCount}:${seedId}:${libCount}:${libId}:${dbStamp}`;
  const memoHit = memoGet(profilesMemo, db, memoKey);
  if (memoHit) return memoHit;

  const { rows } = collectEvents(db, events, opts);
  if (!rows.length) {
    const empty = { profiles: [], evidence: 0, count: 0 };
    memoSet(profilesMemo, db, memoKey, empty);
    return empty;
  }
  const dim = rows[0].vec.length;
  const usable = rows.filter((r) => r.vec.length === dim);
  if (!usable.length) return { profiles: [], evidence: 0, count: 0 };
  // Баланс артистов считаем один раз по всему профилю, а не отдельно в каждом
  // кластере: иначе доминирующий артист занимал бы долю в каждом направлении.
  const globalScale = artistBalanceScale(usable);
  const balanceOf = (r) => globalScale.get(rowArtistGroup(r)) || 1;

  // «Последнее» — не переключатель, а вес: если свежие прослушивания цельные (одно
  // настроение), они перевешивают; если разбросаны по всему — профиль остаётся широким.
  const recentStart = Math.max(0, usable.length - recentWindow);
  for (let i = 0; i < usable.length; i += 1) usable[i].recent = i >= recentStart;

  // Кластеры считаем по выборке (до 400 событий), раздачу делаем по всем: иначе на пределе
  // истории (5000 событий) каждая новая волна стоила бы секунды.
  const sample = sampleRows(usable, 400);
  const { centers } = clusterVectors(sample, Math.min(maxProfiles, sample.length));
  const assign = assignToCenters(usable, centers);
  const groups = new Map();
  for (let i = 0; i < usable.length; i += 1) {
    const c = assign[i];
    if (!groups.has(c)) groups.set(c, []);
    groups.get(c).push(usable[i]);
  }

  // Доля направления — по ЧИСТОМУ сигналу: сумма весов со знаком (за минус против).
  // Раньше брался модуль, и кластер «того, что я пропускаю», получал самую большую
  // долю — просто потому что модуль большой. На текущей истории это давало 78%
  // волны направлению с балансом «23 за, 27 против», то есть под то, что человек
  // в сумме отвергает. Считаем net = pos + neg, отрицательный вклад убирает
  // направление из выдачи.
  const netOf = (r) => r.weight * r.decay * balanceOf(r);
  const totalNet = usable.reduce((a, r) => a + Math.max(0, netOf(r)), 0) || 1;
  const profiles = [];
  for (const members of groups.values()) {
    const { vec, evidence } = aggregateRows(members, dim, globalScale);
    if (!vec) continue;
    let clusterEvidence = 0;
    let clusterRecent = 0;
    let posEvidence = 0;
    let negEvidence = 0;
    for (const m of members) {
      const rawW = m.weight * m.decay;
      const w = rawW * balanceOf(m);
      const aw = Math.abs(w);
      clusterEvidence += aw;
      if (m.recent) clusterRecent += aw;
      if (w > 0) posEvidence += w;
      else negEvidence += w;
    }
    // В сумме отвергнутое направление — не направление вкуса: в выдачу не берём.
    const netEvidence = posEvidence + negEvidence;
    if (posEvidence <= 0 || netEvidence <= 0) continue;
    const artists = new Map();
    for (const m of members) {
      if (!m.artist || m.weight <= 0) continue;
      artists.set(m.artist, (artists.get(m.artist) || 0) + m.weight * m.decay * balanceOf(m));
    }
    profiles.push({
      vec,
      evidence: round2(evidence),
      pos: round2(posEvidence),
      neg: round2(negEvidence),
      // net нужен только для нормировки долей ниже. Раньше share считался от
      // положительной массы ВСЕХ строк, включая отброшенные кластеры с net≤0:
      // доли выживших не суммировались в 1, а направление могло провалиться
      // ниже minShare и увезти единственное оставшееся направление в fallback.
      net: netEvidence,
      recentShare: round2(clusterRecent / (clusterEvidence || 1)),
      topArtists: [...artists.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n]) => n),
    });
  }
  const keptNet = profiles.reduce((a, p) => a + p.net, 0) || 1;
  for (const p of profiles) {
    p.share = round2(p.net / keptNet);
    delete p.net;
  }

  // Склеиваем направления, которые смотрят почти в одну сторону.
  const merged = [];
  for (const p of profiles.sort((a, b) => b.share - a.share)) {
    const twin = merged.find((m) => cosine(m.vec, p.vec) > mergeCos);
    if (twin) {
      twin.share = round2(twin.share + p.share);
      twin.evidence = round2(twin.evidence + p.evidence);
      twin.pos = round2((twin.pos || 0) + (p.pos || 0));
      twin.neg = round2((twin.neg || 0) + (p.neg || 0));
      twin.recentShare = round2((twin.recentShare + p.recentShare) / 2);
    } else merged.push(p);
  }

  // Цельность свежего окна: средний косинус к его собственному центроиду.
  const recentRows = usable.filter((r) => r.recent);
  let coherence = 0;
  if (recentRows.length >= 2) {
    const dim0 = recentRows[0].vec.length;
    const acc = new Float64Array(dim0);
    for (const r of recentRows) {
      const w = Math.abs(r.weight * r.decay) || 1;
      for (let d = 0; d < dim0; d += 1) acc[d] += r.vec[d] * w;
    }
    const center = normalize(acc);
    let sum = 0;
    for (const r of recentRows) sum += cosine(center, r.vec);
    coherence = sum / recentRows.length;
  }
  // coherence 1 (одно настроение) -> множитель 1.4, coherence 0 (всё вперемешку) -> 0.6
  const boost = 0.6 + 0.8 * Math.max(0, Math.min(1, coherence));
  if (merged.length > 1) {
    const sumBefore = merged.reduce((acc, p) => acc + p.share, 0) || 1;
    for (const p of merged) {
      const recent = Math.max(0, Math.min(1, p.recentShare || 0));
      p.share = (p.share / sumBefore) * ((1 - recent) + recent * boost);
    }
    const sumAfter = merged.reduce((acc, p) => acc + p.share, 0) || 1;
    for (const p of merged) p.share = round2(p.share / sumAfter);
    merged.sort((x, y) => y.share - x.share);
  }

  const kept = merged.filter((p) => p.share >= minShare && (p.pos || 0) > 0);
  const value = { profiles: kept.length ? kept : merged.slice(0, 1), evidence: round2(totalNet), count: kept.length };
  memoSet(profilesMemo, db, memoKey, value);
  return value;
}

export function buildProfiles(db, events, opts = {}) {
  const t0 = Date.now();
  try {
    return buildProfilesImpl(db, events, opts);
  } finally {
    globalThis.__perf?.record('buildProfiles', Date.now() - t0);
  }
}

/** Радио от трека: вектор одного трека вместо профиля. */
export function profileFromSeed(db, trackId) {
  const vec = getVector(db, trackId);
  return vec ? { vec: normalize(Float32Array.from(vec)), evidence: 1, topArtists: [] } : null;
}

/**
 * Смешивание холодного профиля с поведением: чем больше evidence, тем выше доля поведения.
 * w = 1 - exp(-evidence / half): 5 прослушиваний ≈ 34%, 12 ≈ 63%, 30 ≈ 92%.
 */
export function blendProfiles(prior, live, { half = 12 } = {}) {
  if (!live || !live.vec) return prior || null;
  if (!prior || !prior.vec) return live;
  const w = 1 - Math.exp(-Math.max(0, live.evidence || 0) / half);
  const dim = prior.vec.length;
  const acc = new Float32Array(dim);
  for (let i = 0; i < dim; i += 1) acc[i] = prior.vec[i] * (1 - w) + (Number(live.vec[i]) || 0) * w;
  return {
    vec: normalize(acc),
    evidence: Math.round(((live.evidence || 0) + (prior.evidence || 0)) * 100) / 100,
    topArtists: live.topArtists || [],
    priorShare: Math.round((1 - w) * 100) / 100,
  };
}

/**
 * Устойчивый разброс оценок пула: p90 − p10.
 *
 * Среднее и максимум тут не годятся — выброс в хвосте раздувает размах, и
 * температура начинает зависеть от одного трека. Квантили показывают именно
 * ту полосу, из которой реально выбирает softmax.
 */
function spreadOf(pool, base) {
  const vals = [];
  for (const i of pool) if (Number.isFinite(base[i])) vals.push(base[i]);
  if (vals.length < 2) return 0;
  vals.sort((a, b) => a - b);
  const q = (p) => vals[Math.min(vals.length - 1, Math.max(0, Math.round(p * (vals.length - 1))))];
  return Math.max(0, q(0.9) - q(0.1));
}

/**
 * Детерминированный ГПСЧ (mulberry32): одна соль — одна выдача.
 * Нужен, чтобы «Обновить» давало другой набор треков, но повтор запроса
 * с той же солью был воспроизводим — иначе это лотерея, которую нечем проверить.
 */
function seededRnd(seed) {
  let a = (Number(seed) || 1) >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Ранжирование каталога: близость к профилю + штраф за похожесть на уже выбранное (MMR),
 * не больше perArtist треков на исполнителя.
 */
export function rankCatalog(db, options) {
  return rankMatrix(matrixFor(db), options)
}

export function rankMatrix(m, options, tasteWindows = null) {
  options = { ...options, tasteWindows }
  const { closeStart = 0, limit = 20, visible = limit, perArtist = MAX_PER_ARTIST } = options
  const size = Math.floor(Math.min(closeStart, visible, limit))
  if (size < 1 || !(options.profile?.vec || options.profiles?.length > 1)) {
    return rankWithDiscovery(m, options)
  }
  // Let each direction contribute close neighbours before sampling discoveries.
  // Keep exclusions and negative feedback even when positive discovery boosts are off.
  const head = rankBase(m, { ...options, limit: size, minSimilarity: options.minSimilarity ?? PERSONAL_MIN_SIMILARITY,
    novelty: 0, salt: 0, playlistBonus: null, trendBoost: 0, affinity: null })
  const tail = rankWithDiscovery(m, options)
  if (!head.length) return tail
  return capArtistRows(head.map(row => ({ ...row, closeOpening: true })).concat(tail), limit, perArtist)
}

function rankWithDiscovery(m, options) {
  const { playlistBonus, limit = 20, visible = limit, perArtist = MAX_PER_ARTIST } = options
  if (!options.tasteGuard && options.mixDirections && options.profiles?.length > 1) {
    const primary = rankBase(m, { ...options, profiles: null })
    const directions = rankBase(m, options)
    const keep = Math.floor(Math.min(visible, limit) * 0.75)
    return capArtistRows([...primary.slice(0, keep), ...directions, ...primary], limit, perArtist)
  }
  if (playlistBonus?.length !== m.count || !playlistBonus.some(Boolean)) return rankBase(m, options)
  // Резерв для фильтров не должен увеличивать защищённую часть видимой очереди.
  const rows = rankBase(m, { ...options, playlistBonus: null })
  const protect = Math.floor(Math.min(visible, rows.length) * 0.75)
  if (!protect) return options.closeStart ? rows : rankBase(m, options)
  const result = rows.slice(0, protect)
  const chosen = new Set(result.map(r => r.id))
  const counts = new Map()
  for (const r of result) {
    const key = artistGroupKey(r.artist)
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  for (const r of rankBase(m, options).concat(rows)) {
    if (result.length >= rows.length) break
    const key = artistGroupKey(r.artist)
    const count = counts.get(key) || 0
    if (chosen.has(r.id) || count >= perArtist) continue
    result.push(r)
    chosen.add(r.id)
    counts.set(key, count + 1)
  }
  return capArtistRows(result, limit, perArtist)
}

function rankBase(m, { profile, profiles, prior = null, limit = 20, perArtist = MAX_PER_ARTIST, excludeIds = new Set(), reasonWhenEmpty = 'старт', genres = null, langs = null, langAllowTags = null, langAllowArtists = null, yearFrom = null, yearTo = null, novelty = 0, salt = 0, trends = null, trendBoost = 0, langMults = null, yearMults = null, tempoMults = null, tempoRange = 0, tempoMinBpm = 0, coreGenres = null, affinity = null, affinityBoost = AFFINITY_BOOST, banArtists = null, seedCentered = false, versionTaste = null, playlistBonus = null, skipPenalties = null, artistFatigue = null, artistTuning = null, tasteFilter = null, artistCooldown = null, excluded = null, minSimilarity = null, tasteGuard = false, tasteWindows = null }) {
  // Приоритетные жанры станции: квота, а не добавка к оценке.
  //
  // Почему квота. Жанры в каталоге крайне неравны: Dance — 849 треков,
  // Techno — 44, Hardcore — 152. В «Для тренировки» Dance занимал 70 % выдачи,
  // а Hardcore — 13 из 60 при 152 доступных. Добавку к оценке это не лечит:
  // замер 2026-12-11 показал, что бонус 0.06 даёт 27 % ядра, 0.12 — 42 %,
  // а дальше насыщается, потому что косинус вкуса у Dance систематически выше.
  // Квота режет прямо: столько-то мест ядру, остальное — добивке.
  //
  // Устройство то же, что у многопрофильной ветки ниже: два прохода по тому же
  // фильтру и слияние. Первый проход — только ядро, второй — весь пул.
  if (Array.isArray(coreGenres) && coreGenres.length) {
    const wantCore = coreGenres.map((g) => String(g).trim().toLowerCase()).filter(Boolean)
    const coreList = (Array.isArray(genres) ? genres : genres ? String(genres).split(',') : [])
      .map((g) => String(g).trim())
      .filter((g) => wantCore.some((w) => g.toLowerCase() === w || g.toLowerCase().includes(w) || w.includes(g.toLowerCase())))
    // Ядро не пересекается с пулом — значит оно задано мимо жанров станции.
    // Не гадаем: работаем как без ядра, иначе станция опустеет.
    if (coreList.length) {
      const quota = Math.max(1, Math.round(limit * CORE_GENRE_SHARE))
      const seen = new Set()
      const out = []
      // Лимит артиста сквозной: core и rest — одна выдача, а не две.
      const artistCounts = new Map()
      const corePart = rankBase(m, {
        profile, profiles, prior, limit: quota + seen.size, perArtist, excludeIds, reasonWhenEmpty,
        genres: coreList, langs, langAllowTags, langAllowArtists, yearFrom, yearTo, novelty, salt, trends, trendBoost,
        langMults, yearMults, tempoMults, tempoRange, tempoMinBpm, coreGenres: null,
        affinity, affinityBoost, banArtists, seedCentered, versionTaste, playlistBonus, skipPenalties, artistFatigue, artistTuning, tasteFilter, artistCooldown,
        excluded, minSimilarity, tasteGuard, tasteWindows,
      }) || []
      for (const item of corePart) {
        if (out.length >= quota) break
        if (seen.has(item.id)) continue
        const ak = artistGroupKey(item.artist)
        if (ak && (artistCounts.get(ak) || 0) >= perArtist) continue
        seen.add(item.id)
        if (ak) artistCounts.set(ak, (artistCounts.get(ak) || 0) + 1)
        out.push(item)
      }
      if (out.length < limit) {
        const rest = rankBase(m, {
          profile, profiles, prior, limit: limit + seen.size, perArtist, excludeIds, reasonWhenEmpty,
          genres, langs, langAllowTags, langAllowArtists, yearFrom, yearTo, novelty, salt, trends, trendBoost,
          langMults, yearMults, tempoMults, tempoRange, tempoMinBpm, coreGenres: null,
          affinity, affinityBoost, banArtists, seedCentered, versionTaste, playlistBonus, skipPenalties, artistFatigue, artistTuning, tasteFilter, artistCooldown,
          excluded, minSimilarity, tasteGuard, tasteWindows,
        }) || []
        for (const item of rest) {
          if (out.length >= limit) break
          if (seen.has(item.id)) continue
          const ak = artistGroupKey(item.artist)
          if (ak && (artistCounts.get(ak) || 0) >= perArtist) continue
          seen.add(item.id)
          if (ak) artistCounts.set(ak, (artistCounts.get(ak) || 0) + 1)
          out.push(item)
        }
      }
      return out
    }
  }
  // Несколько направлений вкуса: каждому даём свою долю выдачи, иначе меломан получает «среднее».
  if (Array.isArray(profiles) && profiles.length > 1) {
    const out = [];
    const seen = new Set();
    const buckets = [];
    const artistCounts = new Map();
    const sorted = [...profiles].sort((a, b) => (b.share || 0) - (a.share || 0));
    // Доля направления важнее равенства: 70% рэпа и 30% техно — это 14 и 6 треков, не 10 и 10.
    // Но чистую пропорцию нельзя: у меломана с шестью направлениями главное забирает
    // 80% выдачи, а остальные получают по крохе, и волна звучит как один жанр.
    // Степень 0.7 сохраняет перевес главного, но не даёт ему съесть всё.
    const compress = (x) => Math.pow(Math.max(0, Number(x) || 0), SHARE_POW);
    const shareSum = sorted.reduce((a, p) => a + compress(p.share), 0) || 1;
    const quotas = sorted.map((p) => Math.max(2, Math.floor((limit * compress(p.share)) / shareSum)));
    let left = limit - quotas.reduce((a, b) => a + b, 0);
    for (let i = 0; left > 0; i = (i + 1) % quotas.length) { quotas[i] += 1; left -= 1; }
    while (left < 0) {
      const big = quotas.indexOf(Math.max(...quotas));
      if (quotas[big] <= 2) break;
      quotas[big] -= 1;
      left += 1;
    }
    function rankDirection(p, size) {
      // langs обязателен: без него станция «Русское» отдавала весь каталог —
      // многопрофильная ветка шла мимо фильтра и молча теряла его.
      // yearFrom/yearTo обязателен по той же причине, что и langs: без него
      // станция «90-е» отдавала бы весь каталог — ветка идёт мимо фильтра.
      // yearMults — по той же причине, что langs и yearFrom: без него
      // многопрофильная ветка шла мимо сигнала и теряла его молча.
      // prior (онбординг) — не «ещё одно направление»: в многопрофильной ветке
      // внешний profile раньше выбрасывался целиком, и первый выбор вкуса не
      // влиял ни на что. Примешиваем его к каждому направлению, а не к общему
      // центроиду: так направления остаются раздельными и не сходятся в «среднее».
      // В защищённой личной волне (tasteGuard) поступаем так же: иначе один лайк
      // создавал направление с отдельной квотой и перебивал онбординг, пока
      // поведения ещё мало. Вес prior задаёт blendProfiles по evidence направления:
      // накопятся события — направление само вытеснит prior (12 evidence ≈ 63%).
      const pv = prior?.vec ? blendProfiles(prior, p) : p;
      return rankBase(m, { profile: pv, limit: size, perArtist, excludeIds, reasonWhenEmpty, genres, langs, langAllowTags, langAllowArtists, yearFrom, yearTo, novelty, salt, trends, trendBoost, langMults, yearMults, tempoMults, tempoRange, tempoMinBpm, coreGenres, affinity, affinityBoost, banArtists, seedCentered, versionTaste, playlistBonus, skipPenalties, artistFatigue, artistTuning, tasteFilter, artistCooldown, excluded, minSimilarity, tasteGuard, tasteWindows });
    }
    function takeFrom(part, take, bucket) {
      let added = 0;
      for (const item of part) {
        if (out.length >= limit || added >= take) break;
        if (seen.has(item.id)) continue;
        const artist = artistGroupKey(item.artist);
        const artistCount = artistCounts.get(artist) || 0;
        if (artistCount >= perArtist) continue;
        artistCounts.set(artist, artistCount + 1);
        seen.add(item.id);
        out.push(item);
        bucket.push(item);
        added += 1;
      }
    }
    const reserves = [];
    for (let pi = 0; pi < sorted.length && out.length < limit; pi += 1) {
      const take = Math.min(quotas[pi], limit - out.length);
      const size = take + seen.size;
      const part = rankDirection(sorted[pi], size);
      const bucket = [];
      buckets.push(bucket);
      takeFrom(part, take, bucket);
      if (tasteGuard) reserves.push({ pi, part, canExtend: part.length === size && size < limit });
    }
    // If one direction is exhausted, borrow its slots from another direction,
    // never by replacing the missing quota with weak matches to the average.
    if (tasteGuard && out.length < limit) {
      for (const { pi, part, canExtend } of reserves) {
        if (out.length >= limit) break;
        takeFrom(canExtend ? rankDirection(sorted[pi], limit) : part, limit - out.length, buckets[pi]);
      }
    }
    if (minSimilarity == null && !tasteGuard) return capArtistRows(out, limit, perArtist);
    const interleaved = Array.from({length: Math.max(...buckets.map(b => b.length))}, (_, i) =>
      buckets.map(b => b[i]).filter(Boolean)).flat();
    return capArtistRows(interleaved, limit, perArtist);
  }
  const rawProfile = profile && Object.hasOwn(profile, 'vec') ? profile.vec : profile
  // Одна плоская матрица на каталог вместо чтения всех строк на каждый запрос:
  // раньше это давало 571 МБ RSS и 518 мс на 50k.
  const n = m.count
  if (!n) return []
  // Матрица и профиль должны жить в одном пространстве. Строки матрицы центрированы
  // по среднему каталога, значит профиль центрируем здесь же, на границе.
  // Вырожденный профиль (совпал со средним) откатывается на сырой.
  // Ось станции приходит УЖЕ центрированной: она построена как сумма строк
  // матрицы, а строки центрированы при сборке. Центрировать её второй раз —
  // ошибка: axis · mean = -0.24, ось не ортогональна среднему, и повторное
  // вычитание разворачивает направление (косинус 0.895 с исходным, топ-20
  // совпадает на 15 из 20). Сырые векторы (плейлист, онлайн-трек) центрировать
  // нужно — им это и оставлено.
  const profileVec = rawProfile
    ? (seedCentered ? rawProfile : (centerVector(m, rawProfile) || rawProfile))
    : null
  if (tasteGuard && !profileVec) return []

  // Жанровый фильтр: жанр лежит в meta, но раньше в ранжировании не участвовал вообще.
  // Принимаем строку или массив, сравниваем без регистра и лишних пробелов.
  const wantGenres = (Array.isArray(genres) ? genres : genres ? String(genres).split(',') : [])
    .map((g) => String(g).trim().toLowerCase())
    .filter(Boolean)
  const genreOk = wantGenres.length
    ? (row) => {
        const g = String((row && row.genre) || '').trim().toLowerCase()
        if (!g) return false
        return wantGenres.some((w) => g === w || g.includes(w) || w.includes(g))
      }
    : null

  // Языковой фильтр для станций («Русское», «Английское»). Язык угадывается по
  // письменности и словарю (lang.mjs), поэтому это фильтр станции, а не волны:
  // в самой волне язык остаётся мягкой добавкой, иначе он выкосил бы 92% каталога.
  const wantLangs = (Array.isArray(langs) ? langs : langs ? [langs] : [])
    .map((l) => String(l).trim().toLowerCase())
    .filter(Boolean)
  // Разрешённые исключения из языкового фильтра: стили/артисты, которые
  // человек реально дослушивает на другом языке (например, хардстайл у того,
  // кто в основном слушает русское). Авто-язык ведёт волну, но не отрезает
  // любимое направление только за латиницу в теге.
  const allowTagOk = langAllowTags && langAllowTags.size
    ? (row) => {
        const tag = String((row && (row.tag || row.genre)) || '').trim().toLowerCase()
        return Boolean(tag) && langAllowTags.has(tag)
      }
    : null
  const allowArtistOk = langAllowArtists && langAllowArtists.size
    ? (row) => Boolean(row && row.artist && langAllowArtists.has(artistGroupKey(row.artist)))
    : null
  const langOk = wantLangs.length
    ? (row) => {
        const l = String(trackLang(row && row.artist, row && row.title) || '').toLowerCase()
        if (l && wantLangs.includes(l)) return true
        return Boolean((allowTagOk && allowTagOk(row)) || (allowArtistOk && allowArtistOk(row)))
      }
    : null
  // Фильтр эр: «90-е» — это release_year в диапазоне, а не «звучит как 90-е».
  // Год 0 (неизвестен) не попадает в диапазон никогда: станция без года
  // показывает пустоту, а не выдаёт случайные треки за «примерно те».
  const yFrom = Number(yearFrom) || 0
  const yTo = Number(yearTo) || 0
  const eraOk = yFrom || yTo
    ? (row) => {
        const y = Number(row && row.release_year) || 0
        if (!y) return false
        if (yFrom && y < yFrom) return false
        if (yTo && y > yTo) return false
        return true
      }
    : null
  // Бан артиста на время сессии: два быстрых скипа его треков подряд — это
  // «не сейчас», а не «навсегда». Живёт только в этой сессии и в профиль не
  // попадает, поэтому в долгосрочном вкусе артист остаётся.
  const banOk = banArtists && banArtists.size
    ? (row) => !banArtists.has(artistGroupKey(row && row.artist))
    : null
  // Фильтр темпа: только у станций-занятий, которым важно «быстрее / медленнее».
  //
  // Отличие от бонуса: бонус говорит «этот трек чуть ближе к цели», фильтр —
  // «этот трек не для этой станции вовсе». Замер 2026-12-06: в «Для тренировки»
  // (цель 150) из 18 треков 7 были на 88-123 bpm, потому что бонус при d=54
  // даёт +0.015 и медленный трек проходит чистым вкусом.
  //
  // Октавная неоднозначность учитывается так же, как в бонусе: 74 bpm — это и
  // 74, и 148. Берём ближайшее кратное, иначе быстрый хардкор 161 bpm после
  // свёртки выглядел бы медленным и выпадал из станции.
  //
  // Треки без замера темпа (2% каталога) не отбрасываем: неизвестность — не
  // повод молчать. Они просто не получают бонуса.
  const tempoLimit = Number(tempoRange) || 0
  // Абсолютная нижняя граница BPM — без октавного свёртывания.
  //
  // Свёртка нужна: 74 и 148 BPM по огибающей неразличимы, и быстрый хардкор
  // 161 BPM не должен выглядеть медленным. Но у неё есть побочный эффект,
  // который и был багом: при цели 150 и допуске 35 спокойные 60 BPM проходят
  // как «быстрые» (60 × 2 = 120, |120 − 150| = 30 ≤ 35). Замер 2026-12-11:
  // в «Для тренировки» 20 % выдачи приходило именно так, p10 темпа 84 BPM
  // при цели 150 — это и есть «в тренировке попадалась спокойная».
  //
  // Поэтому станции с целевым темпом передают tempoMinBpm (цель × 0.73:
  // 110 для 150, 93 для 128). Трек ниже границы отбрасывается до всякой
  // свёртки: 60 BPM — это 60 BPM, даже если формально 120 при удвоении.
  // Стенд tools/station-eval.mjs меряет эту утечку отдельной метрикой.
  const tempoMin = Number(tempoMinBpm) || 0
  const tempoOk = tempoLimit > 0 && tempoMults && tempoMults.size
    ? (row) => {
        const bpm = tempoMults.get(trackKey(row && row.artist, row && row.title)) ?? tempoMults.get(row && row.id)
        if (!(bpm > 0)) return true
        if (tempoMin > 0 && bpm < tempoMin) return false
        const target = Number(tempoMults.target) || 120
        let d = Infinity
        for (const k of [0.5, 1, 2]) {
          const cand = Math.abs(bpm * k - target)
          if (cand < d) d = cand
        }
        return d <= tempoLimit
      }
    : null
  const ok = (row) => (!excluded?.size || !excluded.has(waveKeyOf(row.artist, row.title))) &&
    (!genreOk || genreOk(row)) && (!langOk || langOk(row)) && (!eraOk || eraOk(row)) && (!banOk || banOk(row)) && (!tempoOk || tempoOk(row))

  if (!profileVec) {
    // Без профиля порядка нет: отдаём детерминированную выборку, а не «популярность»,
    // которой в каталоге на самом деле нет.
    // excludeIds обязателен и здесь: это последний рубеж лестницы деградации, и без
    // проверки он возвращал ровно то, что человек только что услышал или забанил.
    // Соль и день дают стабильную на сессию/сутки, но не вечную выборку из одних
    // и тех же первых id: раньше холодный старт всегда показывал один и тот же хвост.
    const daySeed = Math.floor(Date.now() / 86400000)
    const mixSeed = (Math.imul((Number(salt) || 0) ^ 0x9e3779b9, 2654435761) + Math.imul(daySeed, 40503)) >>> 0
    const mixId = (id) => {
      let h = Math.imul((Number(id) || 0) ^ mixSeed, 2654435761)
      h ^= h >>> 16
      return (h ^ (h >>> 13)) >>> 0
    }
    return m.meta
      .map((row, i) => ({ row, i }))
      .filter(({ row }) => ok(row) && !excludeIds.has(row.id))
      .map(({ row, i }) => ({ row, h: mixId(row.id), i }))
      // rankWithDiscovery only uses these boosts after its protected slots.
      .sort((a, b) => (playlistBonus?.[b.i] || 0) - (playlistBonus?.[a.i] || 0) || a.h - b.h)
      .slice(0, limit)
      .map(({ row }) => ({ ...row, score: 0, reason: reasonWhenEmpty }))
  }

  const base = new Float32Array(n)
  const order = []
  // Что подняло трек поверх чистого косинуса. Нужно для «почему этот трек»:
  // без этого человек видит «похоже на твой вкус» и не понимает, за что.
  const whyOf = new Array(n)
  const similarity = profileCosine(m, profileVec)
  let minimum = minSimilarity
  if (tasteGuard) {
    let best = 0
    // Keep the reference stable across exclusions. An exhausted neighbourhood
    // must not make unrelated tracks become its new reference on the next page.
    for (let i = 0; i < n; i++) {
      base[i] = similarity(i)
      if (base[i] > best) best = base[i]
    }
    minimum = Math.max(minSimilarity ?? PERSONAL_MIN_SIMILARITY, best - PERSONAL_DISCOVERY_MARGIN)
    if (tasteWindows && !tasteWindows.has(rawProfile)) tasteWindows.set(rawProfile, { vec: profileVec, minimum })
  }
  // Соль — не рандом ради рандома: разброс в 2% от диапазона косинусов двигает
  // только близкие по оценке треки. Вкус по-прежнему решает, но «Обновить» при
  // новизне 0% перестаёт возвращать ровно тот же список.
  const jitter = Number(salt) ? seededRnd(salt) : null
  // Окно и джиттер берут разные последовательности: иначе выбор окна зависел бы
  // от того, сколько треков попало в фильтр, и «та же соль» перестала бы совпадать.
  const saltRand = Number(salt) ? seededRnd(Number(salt) * 7919 + 13) : null
  // Выборка softmax — своя последовательность. На Math.random() обещание
  // «та же соль — тот же список» ломалось ровно на дефолтной новизне 0.3:
  // замер давал overlap 18 из 20 между двумя запросами с одной солью.
  const softRand = Number(salt) ? seededRnd(Number(salt) * 104729 + 7) : Math.random
  for (let i = 0; i < n; i += 1) {
    if (excludeIds.has(m.ids[i])) { base[i] = Infinity; continue }
    if (!ok(m.meta[i])) { base[i] = Infinity; continue }
    if (!tasteGuard) base[i] = similarity(i)
    if (minimum != null && base[i] < minimum) { base[i] = Infinity; continue }
    const signals = { cos: base[i], trend: 0, lang: '', langLabel: '', affinity: 0, year: 0, decade: 0 }

    // Язык: только подъём, никогда не штраф. Считаем добавкой, а не множителем:
    // косинус бывает отрицательным, и умножение там работало бы наоборот.
    if (langMults && langMults.size) {
      const meta = m.meta[i]
      // Язык считаем один раз на трек и запоминаем на объекте матрицы: она живёт
      // в кэше, поэтому на следующем запросе это уже чтение поля, а не разбор строк.
      const lang = meta._lang !== undefined ? meta._lang : (meta._lang = trackLang(meta.artist, meta.title))
      const mult = lang ? langMults.get(lang) : 1
      if (mult !== 1) {
        // Множитель ниже единицы — явный дизлайк языка: он опускает трек,
        // а не только снимает буст. Оба направления добавкой к оценке.
        const bonus = mult > 1 ? langBonus(mult) : langPenalty(mult)
        base[i] += bonus
        // В объяснение язык идёт только когда добавка заметная. На этой истории
        // английский получает 0.003 из потолка 0.02 — писать «язык твоего
        // профиля» почти на каждом треке значило бы выдавать шум за сигнал.
        if (Math.abs(bonus) >= LANG_BONUS_MAX / 2) { signals.lang = lang || ''; signals.langLabel = langLabel(lang) }
      }
    }
    // Темп: станции-занятиям он нужен как «быстрее / медленнее», а не как
    // точное число. Октава у ритма неоднозначна даже у librosa (180 читается
    // как 89), поэтому сравнение идёт после свёртки в 70..140, а добавка
    // мягкая: эмбеддинг уже частично знает темп (замер: у ближайшего соседа
    // по вектору |Δtempo| 14.1 против 24.3 у случайной пары), и жёсткий фильтр
    // здесь только отнял бы у станции хорошие треки.
    if (tempoMults && tempoMults.size) {
      const meta = m.meta[i]
      // Ключ карты — trackKey(artist, title), а не числовой id каталога:
      // id на чистой установке другие, и кэш темпа, вложенный в установщик,
      // не совпал бы ни с одним треком. Числовой id оставлен вторым — старый
      // кэш `cat:<id>` ещё лежит у тех, кто обновляется.
      const bpm = tempoMults.get(trackKey(meta.artist, meta.title)) ?? tempoMults.get(meta.id)
      if (bpm > 0) {
        // Сравнение с допуском по октаве, БЕЗ свёртки в один диапазон.
        // Свёртка здесь была бы ошибкой: быстрый хардкор 161 BPM после неё
        // превращается в 80.5 и попадает в «медленное» — ровно наоборот тому,
        // что нужно «Для тренировки». Замер: с свёрткой медиана выдачи не
        // сдвинулась (99.6 против 99.7), хотя целевой темп 150.
        //
        // Вместо этого берём ближайшее кратное: 161 → 80.5/161/322, и 161
        // ближе всего к 150. Октавная неоднозначность так перестаёт мешать.
        const target = Number(tempoMults.target) || 120
        let d = Infinity
        for (const k of [0.5, 1, 2]) {
          const cand = Math.abs(bpm * k - target)
          if (cand < d) d = cand
        }
        // Чем дальше от целевого темпа станции, тем меньше добавка. Потолок
        // TEMPO_BONUS_MAX: темп уточняет порядок, но не перебивает вкус.
        const bonus = TEMPO_BONUS_MAX * Math.max(0, 1 - d / 60)
        if (bonus > 0) {
          base[i] += bonus
          if (bonus >= TEMPO_BONUS_MAX / 2) signals.tempo = Math.round(bpm)
        }
      }
    }
    // Год выпуска: десятилетие, которого человек слушает больше, чем каталог,
    // поднимается над соседями с почти таким же косинусом. Трек без года
    // остаётся нейтральным (добавка 0), а не проваливается: год известен
    // у 85% каталога, и метаданные не должны решать за вкус.
    if (yearMults && yearMults.size) {
      const meta = m.meta[i]
      const y = Number(meta.release_year) || 0
      const dec = y ? decadeOfYear(y) : 0
      if (dec) {
        const mult = yearMults.get(dec)
        if (mult !== undefined) {
          const bonus = yearBonus(mult)
          if (bonus > 0) {
            base[i] += bonus
            signals.year = y
            signals.decade = dec
          }
        }
      }
    }
    // «Популярно сейчас»: добавка к оценке, а не отдельный источник выдачи.
    // Трек из топа поднимается над соседями с почти таким же вкусом, но не
    // обгоняет то, что человеку ближе по звуку — вкус остаётся первым.
    if (trendBoost > 0 && trends && trends.size) {
      const w = trends.get(m.ids[i])
      if (w) { base[i] += w * trendBoost; signals.trend = w }
    }
    // Похожие артисты: сосед любимого поднимается над почти равными по вкусу.
    // Ключ артиста считаем один раз и кладём в meta — матрица живёт в кэше,
    // поэтому дальше это чтение поля, а не повторная нормализация строки.
    if (affinityBoost > 0 && affinity && affinity.size) {
      const meta = m.meta[i]
      const ak = meta._ak !== undefined ? meta._ak : (meta._ak = artistKeyOf(meta.artist))
      if (ak) {
        const w = affinity.get(ak)
        if (w) { base[i] += w * affinityBoost; signals.affinity = w }
      }
    }
    if (playlistBonus?.length === n) base[i] += playlistBonus[i]
    if (versionTaste?.size) base[i] += versionBonus(versionTaste,m.meta[i])
    if (skipPenalties?.size) {
      const rowMeta = m.meta[i]
      const pen = skipPenalties.get(trackKey(rowMeta.artist, rowMeta.title))
      if (pen) { base[i] -= pen; signals.skipPenalty = pen }
    }
    if (artistFatigue?.size) {
      const rowMeta = m.meta[i]
      const ag = rowMeta._ag !== undefined ? rowMeta._ag : (rowMeta._ag = artistGroupKey(rowMeta.artist))
      const pen = artistFatigue.get(ag)
      if (pen) { base[i] -= pen; signals.artistFatigue = pen }
    }
    // «Реже / чаще этот артист»: мягкая добавка к оценке, обратимая в один клик.
    if (artistTuning?.size) {
      const rowMeta = m.meta[i]
      const ag = rowMeta._ag !== undefined ? rowMeta._ag : (rowMeta._ag = artistGroupKey(rowMeta.artist))
      const d = artistTuning.get(ag)
      if (d) { base[i] += d; signals.artistTuning = d }
    }
    // Автоматический фильтр вкуса: чужие регионы/нелюбимые жанры и усталость
    // артиста опускаются мягко, а не запрещаются — плейлисты и явный выбор
    // остаются нетронутыми.
    if (tasteFilter) {
      const pen = tasteFilterPenalty(tasteFilter, m.meta[i])
      if (pen > 0) { base[i] -= pen; signals.tasteFilter = pen }
    }
    if (artistCooldown?.size) {
      const rowMeta = m.meta[i]
      const ag = rowMeta._ag !== undefined ? rowMeta._ag : (rowMeta._ag = artistGroupKey(rowMeta.artist))
      const pen = artistCooldown.get(ag)
      if (pen) { base[i] -= pen; signals.artistCooldown = pen }
    }
    if (jitter) base[i] += (jitter() - 0.5) * 0.02
    whyOf[i] = signals
    order.push(i)
  }
  order.sort((a, b) => base[b] - base[a])

  // В личной волне не сэмплируем из глубокого хвоста: без соли softmax по
  // всему shortlist мог вытащить трек с рангом ~700 и косинусом 0.8 при
  // лучшем 0.98 (например, случайный uptempo hardcore в phonk-волне).
  // Держим пул в пределах верхних кандидатов по вкусу; если их меньше limit,
  // волна доберёт остальное из обычного хвоста ниже.
  const ranked = tasteGuard ? order.slice(0, Math.max(limit * 10, 200)) : order

  // Предфильтр: MMR по всему каталогу — O(N · limit² · 512), на 50k это ~12 с (замер Фазы A).
  // Новизна расширяет пул: сэмплировать есть из чего только в широком хвосте.
  const shortlist = Math.max(limit * 25, 500) * (1 + Math.min(1, novelty))
  let pool = ranked.length > shortlist ? ranked.slice(0, shortlist) : ranked

  // Ползунок новизны: 0 — детерминированный топ по вкусу, 1 — сэмплинг по
  // softmax с широкой температурой. Не «чистый рандом»: вкус остаётся, но
  // перестаёт быть единственным голосом.
  const nv = Math.max(0, Math.min(1, Number(novelty) || 0))

  // Соль сдвигает окно по рангу. Замер на этой библиотеке: топ-1 = 0.60, на 24-й
  // позиции 0.40, шаг между соседями 0.002 — треков «прямо в вкусе» всего несколько
  // десятков, поэтому перестановка near-tie давала те же 24 трека (34 уникальных
  // на 120 слотов). Сдвиг окна достаёт треки из полосы 25-150 места: вкус ещё
  // высокий (0.40 -> 0.20), но набор каждый раз новый.
  // Голова выдачи остаётся всегда: самые точные попадания никуда не деваются.
  //
  // Окно расширяется новизной, а не отключается ею.
  //
  // Раньше оно срабатывало с постоянным размером и срезало пул до
  // head + limit*3 — 66 треков при limit=20, — хотя shortlist выше уже
  // расширен новизной до 1000. Ползунок переставлял одни и те же 66 треков:
  // 73 уникальных на всех уровнях новизны, покрытие каталога 3.1%.
  //
  // Отключить окно при новизне было бы неверно: на малых каталогах оно и даёт
  // всё разнообразие, и новизна 0.3 выдавала меньше треков, чем 0 (49 против
  // 76 на 240-трековом тестовом). Поэтому окно растёт вместе с новизной.
  //
  // Срезать имеет смысл, только пока окно заметно уже пула. Когда новизна
  // раздувает его почти до всего order, срез схлопывал span в 0 и все соли
  // отдавали один и тот же набор.
  const winSizeOf = (nv0) => Math.floor(limit * 3 * (1 + nv0 * 6));
  const winFits = ranked.length > limit * 4 && winSizeOf(nv) < ranked.length * 0.5;
  if (saltRand && winFits) {
    // «Обновить» должно менять не только хвост: держим 2–3 якоря (раньше при
    // limit=24 голова была 8 треков и почти половина первой страницы не менялась).
    const head = Math.max(2, Math.min(3, Math.floor(limit / 8)));
    const winSize = Math.min(ranked.length - head, winSizeOf(nv));
    // bandEnd обязан быть шире окна, иначе span = 0 и окно не сдвигается
    // вовсе: при большом winSize (новизна близко к 1) полоса упиралась в
    // потолок и все соли отдавали один и тот же срез. Двойной запас держит
    // сдвиг при любом winSize.
    const bandEnd = Math.min(ranked.length, Math.max(head + winSize * 2, limit * 6, 120));
    const span = Math.max(0, bandEnd - head - winSize);
    const offset = head + (span > 0 ? Math.floor(saltRand() * (span + 1)) : 0);
    const keep = ranked.slice(0, head);
    const seen = new Set(keep);
    const merged = keep.slice();
    for (const idx of ranked.slice(offset, offset + winSize)) {
      if (seen.has(idx)) continue;
      seen.add(idx);
      merged.push(idx);
    }
    pool = merged;
  }

  const chosen = []
  const artistCount = new Map()

  // Температура softmax — доля ФАКТИЧЕСКОГО разброса оценок в пуле.
  //
  // Раньше было `nv² · 0.05`. Замер по этой библиотеке: разброс base по пулу
  // p10 −0.39, p90 0.47, то есть 0.85. При таком разбросе T=0.05 на максимуме
  // даёт exp(−17) — это argmax, а не сэмплинг: ползунок новизны переставлял
  // только near-tie и по сути ничего не делал. Привязка к разбросу делает шкалу
  // независимой от того, насколько сжат косинус у конкретной модели эмбеддингов:
  // у другой модели те же числа новизны дадут тот же характер выдачи.
  //
  // Кривая ЛИНЕЙНАЯ, а не квадратичная. Квадрат на дефолтных 0.3 давал T в
  // девять раз меньше нужного, и ползунок при 0.3 покрывал каталог ХУЖЕ, чем
  // при нуле (62 уникальных против 73 по 300 показам) — соль сдвигала окно
  // сильнее, чем разогревался softmax.
  //
  // Было 73 / 77 / 112 / 132, стало 72 / 145 / 190 / 205 — покрытие каталога
  // выросло с 1.5% до 4.3%, медиана вкуса на дефолте упала с 0.565 до 0.546.
  const T = nv > 0 ? Math.max(1e-6, spreadOf(pool, base) * nv * NOVELTY_SHARE) : 0

  // Пул только сокращается. За один шаг добавляется ровно одна новая пара
  // для каждого оставшегося кандидата; предыдущий максимум уже известен.
  const similarities = new Float64Array(m.meta.length)
  while (chosen.length < limit && pool.length > 0) {
    const cands = []
    for (let p = 0; p < pool.length; p += 1) {
      const i = pool[p]
      const cand = m.meta[i]
      if ((artistCount.get(artistGroupKey(cand.artist)) || 0) >= perArtist) continue
      let maxSim = similarities[i]
      if (chosen.length) {
        const sim = cosinePair(m, i, chosen[chosen.length - 1].i)
        if (sim > maxSim) similarities[i] = maxSim = sim
      }
      cands.push({ p, score: 0.75 * base[i] + 0.25 * (1 - maxSim) })
    }
    if (!cands.length) break
    let pick = cands[0]
    if (T > 0) {
      let maxScore = -Infinity
      for (const c of cands) if (c.score > maxScore) maxScore = c.score
      let sum = 0
      for (const c of cands) { c.w = Math.exp((c.score - maxScore) / T); sum += c.w }
      let rnd = softRand() * sum
      for (const c of cands) { rnd -= c.w; if (rnd <= 0) { pick = c; break } }
    } else {
      for (const c of cands) if (c.score > pick.score) pick = c
    }
    const bestScore = pick.score
    const bestPos = pick.p
    const picked = pool.splice(bestPos, 1)[0]
    const row = m.meta[picked]
    const artistGroup = artistGroupKey(row.artist)
    artistCount.set(artistGroup, (artistCount.get(artistGroup) || 0) + 1)
    chosen.push({
      i: picked,
      item: {
        id: row.id,
        deezer_id: row.deezer_id,
        artist: row.artist,
        title: row.title,
        album: row.album,
        duration: row.duration,
        preview_url: row.preview_url,
        cover_url: row.cover_url,
        score: Math.round(bestScore * 1000) / 1000,
        // Год выпуска: 0 — неизвестен. Нужен станциям эр и подписи на карточке.
        release_year: Number(row.release_year) || 0,
        // Пометка «сейчас в топе»: фронт показывает её на карточке, и человек
        // видит, что волна подхватила популярное, а не просто «похожее».
        trend: Number(row.trend_rank) > 0 ? Number(row.trend_rank) : 0,
        // «Почему этот трек» на каталожной выдаче. plays: null — истории
        // прослушиваний у каталога под рукой нет, и «ещё не играл» было бы
        // выдумкой; профиль и так отсеял услышанное через heardIds.
        why: (() => {
          const sig = whyOf[picked]
          if (!sig) return null
          return buildWhy({
            sim: sig.cos, plays: null,
            trend: sig.trend, lang: sig.lang, langLabel: sig.langLabel,
            affinity: sig.affinity, year: sig.year, decade: sig.decade,
          })
        })(),
      },
    })
  }

  // Метка — по месту в выдаче, а не по абсолютному косинусу: у MuQ значения сжаты,
  // и порог 0.6 срабатывал у двух третей каталога.
  const total = chosen.length
  return chosen.map(({ item }, i) => {
    const share = total > 1 ? i / (total - 1) : 0
    return { ...item, reason: share <= 1 / 3 ? 'похоже на твой вкус' : share <= 2 / 3 ? 'рядом с твоим вкусом' : 'новое для тебя' }
  })
}
