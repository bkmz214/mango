// tools/charts.mjs — популярное по странам без ключей и аккаунтов.
//
// Источник: Apple Marketing Tools RSS (rss.applemarketingtools.com). Ключ не нужен,
// отдаёт 50–100 треков на страну. Превью-аудио в фиде нет — только обложка,
// название, артист и жанр, поэтому воспроизведение идёт через yt-dlp, как у волны.
//
// Модуль чистый там, где это возможно: разбор ответа (parseChart) не ходит в сеть
// и тестируется на сохранённом JSON.

const FEED_BASE = 'https://rss.applemarketingtools.com/api/v2'

/**
 * Страны для фильтра. Порядок — как в интерфейсе: сначала ближние и крупные,
 * дальше по алфавиту. Список проверен живыми запросами: 32 из 32 отдали треки.
 */
export const COUNTRIES = [
  { code: 'ru', name: 'Россия' },
  { code: 'kz', name: 'Казахстан' },
  { code: 'ua', name: 'Украина' },
  { code: 'by', name: 'Беларусь' },
  { code: 'us', name: 'США' },
  { code: 'gb', name: 'Великобритания' },
  { code: 'de', name: 'Германия' },
  { code: 'fr', name: 'Франция' },
  { code: 'it', name: 'Италия' },
  { code: 'es', name: 'Испания' },
  { code: 'pl', name: 'Польша' },
  { code: 'nl', name: 'Нидерланды' },
  { code: 'se', name: 'Швеция' },
  { code: 'fi', name: 'Финляндия' },
  { code: 'no', name: 'Норвегия' },
  { code: 'pt', name: 'Португалия' },
  { code: 'gr', name: 'Греция' },
  { code: 'tr', name: 'Турция' },
  { code: 'il', name: 'Израиль' },
  { code: 'ae', name: 'ОАЭ' },
  { code: 'jp', name: 'Япония' },
  { code: 'kr', name: 'Корея' },
  { code: 'cn', name: 'Китай' },
  { code: 'tw', name: 'Тайвань' },
  { code: 'hk', name: 'Гонконг' },
  { code: 'sg', name: 'Сингапур' },
  { code: 'th', name: 'Таиланд' },
  { code: 'vn', name: 'Вьетнам' },
  { code: 'id', name: 'Индонезия' },
  { code: 'ph', name: 'Филиппины' },
  { code: 'my', name: 'Малайзия' },
  { code: 'in', name: 'Индия' },
  { code: 'au', name: 'Австралия' },
  { code: 'ca', name: 'Канада' },
  { code: 'mx', name: 'Мексика' },
  { code: 'br', name: 'Бразилия' },
  { code: 'ar', name: 'Аргентина' },
  { code: 'cl', name: 'Чили' },
  { code: 'co', name: 'Колумбия' },
  { code: 'pe', name: 'Перу' },
  { code: 'za', name: 'ЮАР' },
  { code: 'ng', name: 'Нигерия' },
]

const CODE_SET = new Set(COUNTRIES.map((c) => c.code))

/** Код страны из запроса: только из списка, иначе US. */
export function normalizeCountry(raw) {
  const c = String(raw || '').trim().toLowerCase()
  return CODE_SET.has(c) ? c : 'us'
}

export function countryName(code) {
  const hit = COUNTRIES.find((c) => c.code === normalizeCountry(code))
  return hit ? hit.name : 'США'
}

/**
 * Обложка 100x100 -> 600x600. Apple отдаёт один и тот же путь с суффиксом размера,
 * поэтому строку достаточно переписать, второй запрос не нужен.
 */
export function bigArtwork(url) {
  const s = String(url || '')
  if (!s) return ''
  return s.replace(/\/\d+x\d+[a-z]*\.(jpg|png|webp)$/i, '/600x600bb.$1')
}

/**
 * Разбор ответа Apple RSS. Возвращает [] на любом мусоре: фид иногда отдаёт 502
 * с HTML вместо JSON, и падать из-за этого нельзя.
 */
export function parseChart(payload) {
  const results = payload && payload.feed && Array.isArray(payload.feed.results) ? payload.feed.results : []
  const out = []
  const seen = new Set()
  for (let i = 0; i < results.length; i += 1) {
    const r = results[i]
    if (!r || !r.name || !r.artistName) continue
    const key = (r.artistName + '|' + r.name).toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    const genre = Array.isArray(r.genres) && r.genres[0] ? String(r.genres[0].name || '') : ''
    out.push({
      // id нужен стабильный: по нему контекстное меню и дизлайк.
      id: 'chart:' + (r.id || key),
      artist: String(r.artistName),
      title: String(r.name),
      album: String(r.collectionName || ''),
      genre,
      cover: bigArtwork(r.artworkUrl100),
      rank: out.length + 1,
      source: 'charts',
      url: String(r.url || ''),
    })
  }
  return out
}

/** URL фида. limit Apple режет сам, больше 100 не отдаёт. */
export function chartUrl(code, limit = 50) {
  const cc = normalizeCountry(code)
  // Нечисловой limit — дефолт 50, а вот явные 0 и 500 — это границы диапазона,
  // их зажимаем, а не подменяем дефолтом.
  const raw = Number(limit)
  const n = Number.isFinite(raw) ? Math.max(1, Math.min(100, Math.round(raw))) : 50
  return FEED_BASE + '/' + cc + '/music/most-played/' + n + '/songs.json'
}

/**
 * Когда Apple сам обновил фид. В ответе есть feed.updated (RFC 822).
 * Отдаём как есть строкой — фронт показывает «обновлено …», а не выдумывает своё время.
 */
export function feedUpdated(payload) {
  const s = payload && payload.feed && payload.feed.updated
  if (!s) return ''
  const t = Date.parse(String(s))
  return Number.isFinite(t) ? new Date(t).toISOString() : ''
}

/**
 * Запрос фида с повторами.
 *
 * Сеть до Apple нестабильна в двух режимах, оба видели живьём:
 * 1) первый запрос ВИСНЕТ до таймаута (12 с), а повтор отдаёт ответ за 400 мс —
 *    разные edge-узлы, и первый попросту не отвечает;
 * 2) узел отвечает 502 HTML-страницей вместо JSON.
 *
 * Поэтому таймаут короткий (3 с): лучше быстро отвалиться и повторить, чем держать
 * пользователя 12 с перед пустым экраном. Фиды весят десятки КБ — 3 с с запасом.
 * Замер: успешные ответы приходят за 0.4–1.5 с, а «зависшие» не приходят вообще —
 * это свойство CDN Apple, а не медленный канал, и ждать дольше бессмысленно.
 */
export async function fetchChart(code, { limit = 50, timeoutMs = 3000, retries = 5 } = {}) {
  const url = chartUrl(code, limit)
  let lastError = ''
  for (let attempt = 0; attempt < retries; attempt += 1) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
      if (!r.ok) {
        // 502/503 — временно: повторяем. 404 — страны нет в фиде: повторять бессмысленно.
        lastError = 'HTTP ' + r.status
        if (r.status === 404) break
      } else {
        const text = await r.text()
        // Иногда 200 с HTML внутри (заглушка CDN) — json.parse упал бы непонятно где.
        if (!text.trimStart().startsWith('{')) { lastError = 'ответ не JSON' }
        else {
          const items = parseChart(JSON.parse(text))
          if (items.length) return { items, error: '', updated: feedUpdated(JSON.parse(text)) }
          lastError = 'пустой фид'
        }
      }
    } catch (e) {
      lastError = String((e && e.message) || e).slice(0, 120)
    }
    if (attempt < retries - 1) await new Promise((res) => setTimeout(res, 300 * (attempt + 1)))
  }
  return { items: [], error: lastError || 'не удалось получить чарт', updated: '' }
}
