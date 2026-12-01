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
 * Нужен ли засев. Чистая функция от числа треков: на 4731 треках у владельца
 * она молчит, на пустом каталоге — говорит «да».
 */
export function needsSeed(count) {
  return Number(count) < SEED_BELOW
}

/** Список запросов из seeds.txt: без комментариев и пустых строк. */
export function readSeedQueries({ file, limit = SEED_QUERIES } = {}) {
  const p = file || path.join(ROOT, 'seeds.txt')
  let raw = ''
  try { raw = fs.readFileSync(p, 'utf8') } catch { return [] }
  const all = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
  return all.slice(0, Math.max(1, limit))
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
  }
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
  log = () => {},
} = {}) {
  const s = seedState()
  if (s.running) return { already: true, ...publicSeed() }
  Object.assign(s, {
    running: true, phase: 'seed', added: 0, skipped: 0, failed: 0,
    embedded: 0, total: 0, startedAt: Date.now(), done: false, error: '',
  })
  try {
    const res = await seed(db, { queries, perQuery, limit, log })
    s.added = Number(res && res.added) || 0
    s.skipped = Number(res && res.skipped) || 0
    s.failed = Number(res && res.failed) || 0
    s.total = s.added
    log(`засев: +${s.added}, пропущено ${s.skipped}, ошибок ${s.failed}`)
    if (embed) {
      s.phase = 'embed'
      // Векторы — самая долгая часть: на CPU 0.88 с на клип. Ошибку эмбеддера
      // не считаем провалом засева: треки уже в каталоге.
      try {
        // embedMissing возвращает {done, failed, remaining}: done — сколько векторов
        // посчитано за этот заход, remaining — сколько осталось (их доберёт /grow).
        // onProgress нужен, чтобы счётчик на экране шёл, а не стоял на нуле до конца.
        const er = await embed(db, {
          log: (m) => log(m),
          onProgress: (n) => { s.embedded = Number(n) || 0 },
        })
        s.embedded = Number((er && (er.done ?? er.embedded)) || 0)
        s.remaining = Number((er && er.remaining) || 0)
      } catch (e) {
        s.error = 'векторы: ' + String((e && e.message) || e).slice(0, 160)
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
