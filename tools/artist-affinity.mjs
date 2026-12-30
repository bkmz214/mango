/**
 * Похожие артисты как сигнал волны.
 *
 * Зачем: `data/artist-graph.json` строится давно (`catalog-graph.mjs`, рёбра
 * «похожие» из Deezer), но в волне не участвует — он нужен был только CLI
 * для пополнения каталога. При этом сигнал сильный и дешёвый: если человек
 * слушает Portishead, то трек Massive Attack — почти наверняка попадание,
 * и это видно без всяких векторов.
 *
 * Решение то же, что у трендов и языка: **добавка к оценке, а не фильтр**.
 * Сосед любимого артиста поднимается над треками с почти таким же косинусом,
 * но не обгоняет то, что человеку ближе по звуку. Жёсткий фильтр «только
 * соседи» выкосил бы 76% каталога: рёбра есть лишь у 627 артистов из 2635.
 *
 * Модуль чистый: граф приходит аргументом, файл читает вызывающий код.
 * Поэтому поведение проверяется тестом на маленьком графе, без сети и диска.
 */

import { normalizeKey } from './catalog.mjs'

/**
 * Сила добавки. Порядок тот же, что у остальных сигналов: косинусы живут
 * в полосе 0.2–0.6, шаг между соседями ~0.002. Тренд даёт до 0.05, язык до
 * 0.02. Сосед по графу — сигнал жанровый, но не «тот же трек».
 *
 * Было 0.03, стало 0.05 — потолок, который держит дока №8. Причина не «хочу
 * увидеть эффект», а замер: при 0.03 соседи в топ-20 не попадали вообще
 * (лучший на 22-м месте), при 0.05 их три, лучший на 7-м. Наполнение графа
 * (покрытие 24% → 75.7%) дало сигналу материал; дальше упирается только в
 * силу, а 0.05 — документированный предел, за которым граф начинает
 * перебивать вкус. Выше не поднимать.
 */
export const AFFINITY_BOOST = 0.05

/**
 * Ключ артиста. `normalizeKey` склеивает «артист|название», нам нужна левая
 * часть — ровно так же, как это делает `artistKey` в catalog-graph.mjs.
 * Дублируется здесь намеренно: волне нельзя зависеть от CLI-модуля, который
 * при импорте тянет файловую систему и пути проекта.
 */
export function artistKeyOf(name) {
  return normalizeKey(name, '').split('|')[0]
}

/**
 * Ключ для лимита «не больше N треков одного исполнителя».
 *
 * В каталоге один и тот же исполнитель встречается как «A», «A & B»,
 * «A feat. B», «A, B» и «A / B». Для вкусового графа это разные строки,
 * а для лимита — один артист. Берём первого исполнителя до разделителя
 * и нормализуем его. artistKeyOf выше намеренно не меняем: ключи
 * artist-graph.json построены по полному имени.
 */
export function artistGroupKey(name) {
  const raw = String(name || '').trim()
  if (!raw) return ''
  // Пробелы вокруг & / + обязательны: иначе AC/DC превращается в AC, а R&B — в R.
  const primary = raw.split(/\s*;\s*|\s*,\s*|\s+[&+/]\s+|\s+(?:feat\.?|ft\.?|featuring|with\.?|vs\.?)\s*|\s+x\s+/i)[0].trim()
  return artistKeyOf(primary || raw)
}

/**
 * Соседи любимых артистов как карта «ключ → вес 0..1».
 *
 * Вес считается по числу любимых артистов, которые назвали его похожим:
 * если Massive Attack похож и на Portishead, и на Tricky, это сильнее, чем
 * сосед одного. Нормируем на максимум, чтобы вес всегда был в 0..1 и
 * `AFFINITY_BOOST` оставался потолком.
 *
 * Сам любимый артист в карту не попадает: его треки и так берут максимум
 * по вкусу, поднимать их ещё раз — значит закреплять за человеком то, что
 * он и так слушает.
 *
 * @param {{nodes?: Record<string, {related?: Record<string, unknown>}>}} graph
 * @param {string[]} artists имена любимых артистов (обычно profile.topArtists)
 * @returns {Map<string, number>}
 */
export function affinityMap(graph, artists) {
  const out = new Map()
  const nodes = (graph && graph.nodes) || {}
  const seeds = [...new Set((artists || []).map((a) => artistKeyOf(a)).filter(Boolean))]
  if (!seeds.length) return out
  const self = new Set(seeds)
  for (const key of seeds) {
    const node = nodes[key]
    if (!node) continue
    for (const toKey of Object.keys(node.related || {})) {
      if (!toKey || self.has(toKey)) continue
      out.set(toKey, (out.get(toKey) || 0) + 1)
    }
  }
  let max = 0
  for (const v of out.values()) if (v > max) max = v
  if (max > 1) for (const [k, v] of out) out.set(k, Math.round((v / max) * 1000) / 1000)
  return out
}

/** Сколько треков каталога вообще может получить добавку: честная цифра для отчёта. */
export function affinityCoverage(graph, artistNames) {
  const nodes = (graph && graph.nodes) || {}
  const names = (artistNames || []).filter(Boolean)
  if (!names.length) return 0
  let hit = 0
  for (const name of names) {
    const key = artistKeyOf(name)
    if (nodes[key] && Object.keys(nodes[key].related || {}).length) hit += 1
  }
  return Math.round((hit / names.length) * 1000) / 1000
}

/**
 * Вес затравки из графа. Один — как у истории: это вывод, а не действие
 * человека. Сосед, которого назвали все любимые артисты, получает полный вес,
 * названный одним — половину, и в склейке проигрывает поиску и лайкам.
 */
export const AFFINITY_SEED_WEIGHT = 1

/**
 * Соседи любимых артистов как затравки для пополнения каталога.
 *
 * Зачем отдельный путь, если сигнал уже подключён к волне: он там бесполезен,
 * пока соседей нет в каталоге. Замер на реальном профиле (RL Grime, Radera):
 * 20 соседей в графе, ноль в каталоге. Из 12468 рёбер графа в каталог ведут
 * 2482 — 20%. Поэтому граф работает не как добавка к выдаче, а как заказ
 * на пополнение: сначала эти артисты появляются в каталоге, потом буст
 * в волне начинает что-то поднимать.
 *
 * Имя берётся из ребра: в графе у него полное написание, а ключ нормализован.
 *
 * @returns {Array<{name: string, w: number, source: 'graph'}>}
 */
export function affinitySeeds(graph, artists) {
  const nodes = (graph && graph.nodes) || {}
  const seeds = [...new Set((artists || []).map((a) => artistKeyOf(a)).filter(Boolean))]
  if (!seeds.length) return []
  const byKey = new Map()
  const self = new Set(seeds)
  for (const key of seeds) {
    const node = nodes[key]
    if (!node) continue
    for (const [toKey, edge] of Object.entries(node.related || {})) {
      if (!toKey || self.has(toKey)) continue
      const name = String((edge && edge.name) || toKey).trim()
      if (!name || name.length > 80) continue
      const hit = byKey.get(toKey)
      if (hit) hit.n += 1
      else byKey.set(toKey, { name, n: 1 })
    }
  }
  let max = 0
  for (const v of byKey.values()) if (v.n > max) max = v.n
  const out = []
  for (const v of byKey.values()) {
    const share = max > 0 ? v.n / max : 0
    const w = Math.round(AFFINITY_SEED_WEIGHT * share * 100) / 100
    if (w > 0) out.push({ name: v.name, w, source: 'graph' })
  }
  return out
}

/**
 * Сколько слотов из лимита отдать графу — по дефициту, а не константой.
 *
 * Почему не фиксированное число: квота существует, чтобы закрыть дыру, а дыра
 * меняется. Сейчас соседей вне каталога 18 — четыре слота оправданы. Когда их
 * останется два, четыре слота начнут тратиться на артистов, которые и так в
 * каталоге, и выдавят поиск с лайками без пользы. Вкус тоже меняется: другой
 * topArtists — другой дефицит.
 *
 * Обратная сторона: если вкус ушёл к артистам, которых в графе нет вовсе
 * (у 914 из 1313 новых артистов каталога узла нет), дефицит будет 0 и квота
 * честно уйдёт в ноль — граф не должен притворяться, что ему есть что дать.
 *
 * @param {number} uncovered сколько затравок графа ещё не в каталоге
 * @param {{cap?: number, per?: number}} opts cap — потолок слотов, per — сколько
 *        незакрытых соседей оправдывают один слот
 * @returns {number} 0..cap
 */
export function graphReserve(uncovered, { cap = 4, per = 5 } = {}) {
  const n = Math.max(0, Number(uncovered) || 0)
  const step = Math.max(1, Number(per) || 5)
  const top = Math.max(0, Number(cap) || 0)
  if (!n || !top) return 0
  return Math.min(top, Math.ceil(n / step))
}
