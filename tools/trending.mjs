/**
 * Популярное прямо сейчас: слияние чартов в один пул трендов.
 *
 * Зачем отдельный модуль: чарт — это не вкус, а «что слушают все». Волне он нужен
 * как отдельный сигнал: если трек из топа похож на вкус человека, он должен попасть
 * в выдачу раньше, чем такой же трек из глубины каталога. Но перебивать вкус чарт
 * не должен — поэтому наружу отдаётся вес 0..1, а не «порядковый номер».
 *
 * Русское и мировое — это не два разных механизма, а два региона в одном списке:
 * трек, который есть и в RU, и в US, получает вес выше, чем трек из одного чарта.
 *
 * Модуль чистый: сеть живёт в charts.mjs, здесь только слияние и веса. Поэтому
 * поведение проверяется тестом на сохранённых фидах, без запросов к Apple.
 */

import { normalizeKey } from './catalog.mjs'

/**
 * Регионы по умолчанию. RU и KZ — русскоязычное, US и GB — мировое.
 * Больше регионов не берём: каждый — отдельный запрос, а пересечение растёт медленно.
 */
export const DEFAULT_REGIONS = ['ru', 'kz', 'us', 'gb']

/** Подписи регионов для UI: «RU+US» читается лучше, чем «ru+us». */
export const REGION_LABEL = { ru: 'RU', kz: 'KZ', us: 'US', gb: 'GB' }

/**
 * Сколько живёт тренд. Через неделю «популярно сейчас» — уже неправда,
 * и старый чарт не должен тянуть выдачу к тому, что все забыли.
 */
export const TREND_TTL_DAYS = 7

/** Вес трека внутри одного чарта: топ-1 = 1, последняя позиция ≈ 0. */
function positionWeight(rank, perChart) {
  const n = Math.max(1, Number(perChart) || 50)
  const pos = Math.max(1, Number(rank) || n)
  return Math.max(0, 1 - (pos - 1) / n)
}

/**
 * Слить несколько чартов в один список трендов.
 *
 * @param {Record<string, Array<{artist,title,album?,genre?,cover?,rank?}>>} charts
 *        код региона -> треки этого чарта
 * @param {{perChart?: number, max?: number}} opts
 * @returns {Array<{artist,title,album,genre,cover,regions:string[],bestRank:number,hits:number,score:number}>}
 *          score — 0..1, уже нормированный по самому сильному треку списка.
 */
export function mergeTrends(charts, { perChart = 50, max = 150 } = {}) {
  const byKey = new Map()
  for (const [code, items] of Object.entries(charts || {})) {
    if (!Array.isArray(items)) continue
    for (let i = 0; i < items.length; i += 1) {
      const it = items[i]
      if (!it || !it.artist || !it.title) continue
      const key = normalizeKey(it.artist, it.title)
      if (key === '|') continue
      const rank = Number(it.rank) || i + 1
      const w = positionWeight(rank, perChart)
      const hit = byKey.get(key)
      if (!hit) {
        byKey.set(key, {
          artist: String(it.artist),
          title: String(it.title),
          album: String(it.album || ''),
          genre: String(it.genre || ''),
          cover: String(it.cover || ''),
          regions: [code],
          bestRank: rank,
          hits: 1,
          raw: w,
        })
      } else {
        // Один трек в нескольких чартах — сильнее, чем топ-1 в одном: это и есть
        // «популярно и у нас, и в мире». Сумма весов, а не максимум.
        hit.raw += w
        if (rank < hit.bestRank) hit.bestRank = rank
        if (!hit.regions.includes(code)) hit.regions.push(code)
        hit.hits += 1
        if (!hit.cover && it.cover) hit.cover = String(it.cover)
        if (!hit.genre && it.genre) hit.genre = String(it.genre)
        if (!hit.album && it.album) hit.album = String(it.album)
      }
    }
  }
  const list = [...byKey.values()]
  const top = list.reduce((m, x) => Math.max(m, x.raw), 0) || 1
  return list
    .map((x) => ({
      artist: x.artist,
      title: x.title,
      album: x.album,
      genre: x.genre,
      cover: x.cover,
      regions: x.regions,
      bestRank: x.bestRank,
      hits: x.hits,
      score: Math.round((x.raw / top) * 1000) / 1000,
    }))
    .sort((a, b) => b.score - a.score || a.artist.localeCompare(b.artist))
    .slice(0, Math.max(1, max))
}

/** «RU+US» — компактная подпись регионов трека. */
export function regionsLabel(regions) {
  return (Array.isArray(regions) ? regions : []).map((c) => REGION_LABEL[c] || String(c).toUpperCase()).join('+')
}

/** Живой ли тренд: старше недели он уже не «сейчас». */
export function trendFresh(trendAt, { now = Date.now(), days = TREND_TTL_DAYS } = {}) {
  const t = Number(trendAt) || 0
  if (!t) return false
  // В базе секунды, в JS миллисекунды: принимаем оба вида, иначе сравнение врёт в 1000 раз.
  const ms = t > 1e12 ? t : t * 1000
  return now - ms < days * 86400000
}

/**
 * Насколько сильно подтянуть трек за «популярно сейчас».
 *
 * Порядок величины выбран намеренно маленьким: косинусы в этом каталоге живут
 * в полосе 0.2–0.6, шаг между соседями ~0.002. Буст 0.05 переставляет близкие
 * по вкусу треки и не затаскивает в волну то, что человеку чуждо.
 */
export const TREND_BOOST = 0.05

/** Добавка к оценке трека: score 0..1 умножается на потолок буста. */
export function trendBonus(score, { boost = TREND_BOOST } = {}) {
  const s = Math.max(0, Math.min(1, Number(score) || 0))
  return s * boost
}
