// tools/first-run-seed.mjs — каталог для нового человека в первый же день.
//
// Зачем: каталог владельца (4731 трек) набрался скриптами 19–20 ноября, а не
// работой приложения. Друг получает 150 треков за сутки (/grow: GROW_CAP=150,
// раз в 24 часа) и до 2000 доходит за 13 дней. Волне на 150 треках не из чего
// строить цепочки — это самый большой разрыв между «как у меня» и «как у друга».
//
// Что делаем: на первом запуске засеиваем жанровый каталог из seeds.txt (тот же
// список, что набирал владелец) и считаем векторы — без векторов треки для
// волны не существуют.
//
// Оба шага инъектируются: тест не должен ходить в iTunes и в эмбеддер.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** Корень поставки: рядом с ним лежит seeds.txt.
 *
 * В собранном exe (Node SEA) import.meta.url указывает на сам exe, а рабочую
 * папку выставляет запускающий процесс (MangoMusic.exe → папка установки).
 * Поэтому в SEA корень — cwd, а в дереве разработчика — папка над tools/.
 */
const HERE = path.resolve(fileURLToPath(import.meta.url))
const ROOT = HERE === path.resolve(process.execPath) ? process.cwd() : path.resolve(path.dirname(HERE), '..')

/** Ниже этого числа треков волна собирается из «того же самого» — засеиваем. */
export const SEED_BELOW = 1200
/** Сколько треков считаем достаточным для первого запуска. */
export const SEED_TARGET = 2000
/** Запросов за один заход: 116 запросов seeds.txt × 25 = 2900, но это долго. */
export const SEED_QUERIES = 40

/**
 * Первый проход: столько треков, чтобы волна и мастер уже работали.
 *
 * Волне хватает 100 векторов (CATALOG_MIN), но на 100 треках цепочки короткие.
 * 200 — это уже рабочий каталог, и на CPU это ~12 минут вместо часа.
 */
export const SEED_FIRST = 200
/**
 * Треков с каждого жанра в первом проходе. Ширина важнее глубины: мастер
 * показывает плитки жанров из каталога, и на 40 жанрах по 5 треков он честный,
 * а на 8 жанрах по 25 — нет.
 */
export const SEED_FIRST_PER_QUERY = 5
/** С какого числа векторов каталог считается рабочим (совпадает с CATALOG_MIN). */
export const SEED_USABLE = 100
/**
 * Потолок первого прохода по времени. Обещать «минуты» на слабом CPU нельзя,
 * но и держать человека сорок минут — тоже: режем проход по секундам, а не
 * по числу треков.
 */
export const SEED_FIRST_SEC = 15 * 60

/**
 * Сколько треков брать в первый проход на этом железе: что влезает в
 * SEED_FIRST_SEC, но не меньше рабочего минимума и не больше полного заказа.
 */
export function firstPassFor({ perTrackSec, limit = SEED_TARGET, maxSec = SEED_FIRST_SEC } = {}) {
  const per = Number(perTrackSec) || 0
  const cap = Math.max(1, Number(limit) || SEED_TARGET)
  if (per <= 0) return Math.min(SEED_FIRST, cap)
  const fits = Math.floor(maxSec / per)
  return Math.max(Math.min(SEED_USABLE, cap), Math.min(fits, SEED_FIRST, cap))
}

/**
 * Нужен ли засев. Чистая функция от числа треков: на 4731 треках у владельца
 * она молчит, на пустом каталоге — говорит «да».
 */
export function needsSeed(count) {
  return Number(count) < SEED_BELOW
}

/** Разбивка seeds.txt на жанровые секции по заголовкам `# --- ...`. */
export function parseSeedSections(text) {
  const sections = []
  let cur = { section: '', queries: [] }
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    if (line.startsWith('#')) {
      const m = line.match(/^#\s*-{2,}\s*(.+)$/) || (cur.queries.length ? line.match(/^#+\s*(.+)$/) : null)
      if (m) {
        if (cur.queries.length) sections.push(cur)
        cur = { section: m[1].replace(/\s*-+\s*$/, '').trim(), queries: [] }
      }
      continue
    }
    cur.queries.push(line)
  }
  if (cur.queries.length) sections.push(cur)
  return sections
}

/**
 * Round-robin по секциям: первые `count` запросов берут по одному из каждого
 * жанра, а не выбирают верхний кусок одной электроники. При непустом preferred
 * подходящие секции идут в ротации первыми, остальные добирают следом.
 * Без секций (плоский массив строк) — обычный slice(0, count).
 */
export function pickBalancedQueries(sectionsOrQueries, count, preferred = []) {
  const list = Array.isArray(sectionsOrQueries) ? sectionsOrQueries : []
  const limit = Math.max(1, Number(count) || 1)
  if (!list.length) return []
  const sections = typeof list[0] === 'string'
    ? [{ section: '', queries: list }]
    : list.filter((s) => s && Array.isArray(s.queries) && s.queries.length)
  if (!sections.length) return []
  if (sections.length === 1) return sections[0].queries.slice(0, limit)
  const pref = (Array.isArray(preferred) ? preferred : [preferred])
    .map((x) => String(x || '').trim().toLowerCase()).filter((x) => x.length >= 3)
  const hitIdx = (s) => {
    const name = s.section.toLowerCase()
    let best = Infinity
    pref.forEach((p, i) => { if (i < best && (name.includes(p) || s.queries.some((q) => q.toLowerCase().includes(p)))) best = i })
    return best
  }
  // С preferred-секциями повторяем их в каждом круге ротации дважды, но чередуем
  // с остальными: выбранный жанр получает больший вес без монополии на очередь.
  const prefSections = pref.length
    ? sections.map((s, i) => ({ s, i, h: hitIdx(s) })).filter((x) => x.h < Infinity).sort((a, b) => a.h - b.h || a.i - b.i).map((x) => x.s)
    : []
  const rest = pref.length ? sections.filter((s) => !prefSections.includes(s)) : sections
  const cycle = prefSections.length ? [...prefSections, ...prefSections, ...rest] : sections
  const out = []
  const cursor = new Map(sections.map((s) => [s, 0]))
  while (out.length < limit) {
    let added = false
    for (const s of cycle) {
      const pos = cursor.get(s) || 0
      if (pos < s.queries.length && out.length < limit) { out.push(s.queries[pos]); cursor.set(s, pos + 1); added = true }
    }
    if (!added) break
  }
  return out
}

export function readSeedSections({ file } = {}) {
  const p = file || path.join(ROOT, 'seeds.txt')
  let raw = ''
  try { raw = fs.readFileSync(p, 'utf8') } catch { return [] }
  return parseSeedSections(raw)
}

/** Список запросов из seeds.txt: без комментариев и пустых строк. */
export function readSeedQueries({ file, limit = SEED_QUERIES, preferred = [] } = {}) {
  const sections = readSeedSections({ file })
  const all = sections.flatMap((s) => s.queries)
  return limit < all.length ? pickBalancedQueries(sections, limit, preferred) : all
}

/**
 * Все теги сидинга, без обрезки: онбордингу нужен весь список, а не первые 40.
 * Читает тот же seeds.txt, что и засев, поэтому плитки мастера и запросы
 * к iTunes не расходятся.
 */
export function seedTags({ file } = {}) {
  return readSeedQueries({ file, limit: Number.MAX_SAFE_INTEGER })
}

/**
 * Прогресс засева в том виде, в каком его видит фронт. Живёт в globalThis:
 * процесс один, а состояние переживает запрос.
 */
export function seedState() {
  const s = (globalThis.__firstSeed ||= {
    running: false, phase: '', added: 0, skipped: 0, failed: 0,
    embedded: 0, remaining: 0, total: 0, startedAt: 0, done: false, error: '',
  })
  return s
}

export function publicSeed() {
  const s = seedState()
  return {
    running: Boolean(s.running),
    phase: s.phase || '',
    added: Number(s.added) || 0,
    skipped: Number(s.skipped) || 0,
    failed: Number(s.failed) || 0,
    embedded: Number(s.embedded) || 0,
    remaining: Number(s.remaining) || 0,
    total: Number(s.total) || 0,
    startedAt: Number(s.startedAt) || 0,
    done: Boolean(s.done),
    error: s.error || '',
    // Каталог уже рабочий: волну можно строить, добивка идёт фоном.
    usable: Boolean(s.usable),
    // 1 — широкий быстрый проход, 2 — добор глубины в фоне.
    pass: Number(s.pass) || 1,
    // Скорость по факту, а не по паспорту: на слабом CPU она втрое ниже.
    ratePerMin: ratePerMin(s),
  }
}

/** Сколько треков в минуту выходит на самом деле. 0, пока считать нечего. */
function ratePerMin(s) {
  const embedded = Number(s.embedded) || 0
  const started = Number(s.startedAt) || 0
  if (!embedded || !started) return 0
  const min = (Date.now() - started) / 60000
  if (min < 0.2) return 0
  return Math.round((embedded / min) * 10) / 10
}

/**
 * Засев + векторы. Оба шага приходят снаружи (seed/embed), поэтому тест
 * проверяет порядок и обработку сбоев без сети и без модели.
 *
 * Порядок важен: сначала треки, потом векторы. Если эмбеддер не поднялся,
 * треки остаются в каталоге — их досчитает /grow или следующий запуск.
 */
export async function runFirstRunSeed({
  db,
  queries,
  seed,
  embed,
  limit = SEED_TARGET,
  perQuery = 25,
  firstPass = SEED_FIRST,
  firstPerQuery = SEED_FIRST_PER_QUERY,
  firstQueries = SEED_QUERIES,
  log = () => {},
  sections = null,
  preferred = [],
} = {}) {
  const s = seedState()
  if (s.running) return { already: true, ...publicSeed() }
  Object.assign(s, {
    running: true, phase: 'seed', added: 0, skipped: 0, failed: 0,
    embedded: 0, remaining: 0, total: 0, startedAt: Date.now(), done: false, error: '',
    usable: false, pass: 1,
  })

  // Первый проход — только если он действительно меньше полного заказа.
  const first = Math.min(Number(firstPass) || 0, Number(limit) || 0)
  const twoPasses = first > 0 && first < limit
  // Векторы двух проходов складываются: embedMissing считает за свой вызов.
  let doneTotal = 0

  const addCounts = (res) => {
    s.added += Number(res && res.added) || 0
    s.skipped += Number(res && res.skipped) || 0
    s.failed += Number(res && res.failed) || 0
    s.total = s.added
  }

  const embedNow = async () => {
    if (!embed) return
    s.phase = 'embed'
    // Векторы — самая долгая часть. Ошибку эмбеддера не считаем провалом
    // засева: треки уже в каталоге, их досчитает /grow или следующий запуск.
    try {
      const er = await embed(db, {
        log: (m) => log(m),
        // usable ставим прямо в прогрессе: иначе мастер узнает о готовом
        // каталоге только после возврата embed, то есть через весь проход.
        onProgress: (n) => {
          s.embedded = doneTotal + (Number(n) || 0)
          // Флаг ставим прямо здесь: иначе мастер узнает о готовом каталоге
          // только после возврата embed, то есть через весь проход.
          if (s.embedded >= SEED_USABLE) s.usable = true
        },
      })
      doneTotal += Number((er && (er.done ?? er.embedded)) || 0)
      s.embedded = doneTotal
      s.remaining = Number((er && er.remaining) || 0)
      // Каталог с этого момента рабочий: волна уже может строиться.
      if (doneTotal >= SEED_USABLE) s.usable = true
      s.error = !s.usable && s.remaining > 0 && Number(er?.failed) > 0
        ? 'векторы: не удалось завершить анализ записей' : ''
    } catch (e) {
      s.error = 'векторы: ' + String((e && e.message) || e).slice(0, 160)
    }
  }

  try {
    // Проход 1: понемногу с каждого жанра, но по всем жанрам сразу. Мастер и
    // волна должны заработать через минуты, а не через час.
    // Ширина важнее глубины: берём понемногу из разных жанровых секций
    // (или выбранных в онбординге), а не верхний блок одной электроники.
    const allQueries = Array.isArray(queries) ? queries : []
    const sourceSections = Array.isArray(sections) && sections.length ? sections : allQueries
    const firstQueriesList = twoPasses
      ? pickBalancedQueries(sourceSections, Math.max(1, firstQueries), preferred)
      : pickBalancedQueries(sourceSections, Math.max(allQueries.length, sourceSections.reduce((n, s) => n + (s.queries?.length || 0), 0)), preferred)
    addCounts(await seed(db, {
      queries: firstQueriesList,
      perQuery: twoPasses ? firstPerQuery : perQuery,
      limit: twoPasses ? first : limit,
      log,
    }))
    log(`засев 1: +${s.added}, пропущено ${s.skipped}, ошибок ${s.failed}`)
    await embedNow()

    // Проход 2: добираем глубину по тем же жанрам, уже в фоне. Человек к этому
    // времени слушает — волна работает на том, что успело посчитаться.
    if (twoPasses) {
      s.pass = 2
      const left = limit - s.added
      if (left > 0) {
        s.phase = 'more'
        addCounts(await seed(db, { queries: allQueries, perQuery, limit: left, log }))
        log(`засев 2: +${s.added} всего, пропущено ${s.skipped}`)
        await embedNow()
      }
    }
  } catch (e) {
    s.error = String((e && e.message) || e).slice(0, 200)
  }
  // Флаги ставим до снимка: иначе ответ говорил «ещё идёт», хотя работа кончилась.
  s.running = false
  s.done = true
  s.phase = 'done'
  return publicSeed()
}
