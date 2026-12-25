import { waveKeyOf, dropExcluded } from './wave-exclude.mjs'

const gentle = /metal|hardcore|hardstyle|rock|punk|phonk|dubstep|rave|techno|trance|drum.and.bass|aggress|scream|workout|фонк|хард|рок|метал|рейв/i
const profiles = {
  'Для чтения': ['reading piano', /classical|instrumental|piano|ambient|new age/i, /piano|reading|soft|gentle|calm|classical|relax|study/i],
  'Для работы': ['focus music', /instrumental|ambient|electronic|new age|piano/i, /focus|study|lo.?fi|ambient|work music|concentration/i],
  'Спокойное': ['calm relaxation', /ambient|easy listening|new age|instrumental|piano/i, /calm|relax|quiet|soft|peaceful|gentle|sooth|ambient/i],
  'Мечтательное': ['dreamy ambient', /ambient|dream pop|downtempo|new age|instrumental/i, /dream|float|ambient|ethereal|мечт/i],
  'Лёгкая грусть': ['sad acoustic', /singer.songwriter|blues|alternative|acoustic|pop|piano|instrumental/i, /sad|melanchol|tear|heartbreak|lonely|missing you|груст|тоск/i],
  'Романтика': ['romantic jazz', /r&b.soul|soul|jazz|pop|instrumental|piano/i, /love|romanc|romant|kiss|любов|поцел/i],
  'Доброе утро': ['morning acoustic', /pop|acoustic|folk|instrumental|jazz|singer.songwriter/i, /morning|sunrise|wake up|утро|рассвет/i],
  'Вдохновение': ['inspiring soundtrack', /soundtrack|classical|new age|instrumental|piano/i, /inspir|uplift|hope|cinematic|вдохнов/i],
  'Радость': ['happy pop', /pop|disco|funk|dance/i, /happy|joy|smile|sunshine|радост|счаст/i],
  'В дорогу': ['road trip', /rock|alternative|indie pop|pop|country/i, /road|drive|driving|highway|trip|way home|дорог|трасс/i],
  'Пробежка': ['running workout', /dance|electronic|fitness & workout|jungle.dr um.n.bass|drum & bass/i, /run|cardio|workout|jog|drum.?[&n].?bass|бег/i],
  'Для тренировки': ['workout music', /hardcore|fitness & workout|techno|dance/i, /fitness|workout|gym|power|hardcore|techno|трениров/i],
  'Вечеринка': ['dance party', /dance|house|techno|trance|baile funk/i],
  'Тяжёлое': ['heavy metal', /hardcore|metal|hard rock/i],
  'Рэп': ['hip hop rap', /hip-hop\/rap|hip-hop|rap/i]
}

export function fits(s, t) {
  if (!t.artist?.trim() || !t.title?.trim() || /^(unknown|неизвестный|untitled)$/i.test(t.artist.trim())) return false
  const text = `${t.title} ${t.album || ''}`
  if (s.yearFrom) {
    return Number.isInteger(t.year) && t.year >= s.yearFrom && t.year <= s.yearTo && t.year <= new Date().getFullYear() &&
      !/remake|remix|rework|remaster|re.record|hardstyle|sped up|slowed|cover version|ремейк|ремикс|кавер/i.test(text) &&
      !(text.match(/\b(?:19|20)\d\d\b/g) || []).some(y => Number(y) > s.yearTo)
  }
  if (s.kind === 'lang') return s.id === 'lang:ru' ? /[а-яё]{2}/i.test(t.title) :
    s.id === 'lang:en' && !/[^\p{Script=Latin}\p{P}\p{N}\s&+$]/u.test(t.title) && /\b(the|you|your|my|me|this|that|of|and|love|never|are|we|it|in|to|is|for|with|on|night|heart|baby)\b/i.test(t.title)
  const g = t.genre?.trim().toLowerCase()
  if (!g) return false
  if (s.kind === 'genre' || s.kind === 'mood') return s.name.toLowerCase().split(/\s*·\s*/).includes(g)
  const p = profiles[s.name]
  if (!p || !new RegExp(`^(?:${p[1].source})$`, 'i').test(g)) return false
  if (p[2] && !p[2].test(`${text} ${g}`)) return false
  return /^(Тяжёлое|Вечеринка|Рэп|Пробежка|Для тренировки|В дорогу)$/.test(s.name)
    ? !/sleep music|lullaby|meditation|колыбельн/i.test(text) : !gentle.test(`${t.artist} ${text}`)
}

import { eventWeight, feedbackEvents, normStr, trackKey } from './rank.mjs'
import { sleepCandidate } from './stations-spec.mjs'

export function sleepPool(rows, bpm) {
  return rows.filter(t => sleepCandidate({ ...t, bpm: bpm(t) || t.bpm }, [t.genre]))
}

// После широкого поиска по подстроке оставляем жанры станции. Неизмеренные
// записи остаются запасом, когда подходящих треков с BPM недостаточно.
export function activityPool(rows, genres, bpm) {
  const allowed = new Set(genres.map(g => g.toLowerCase()))
  const measured = [], unknown = []
  for (const t of rows) {
    if (!allowed.has(t.genre?.trim().toLowerCase())) continue
    if (bpm(t) > 0) measured.push(t)
    else unknown.push(t)
  }
  return measured.concat(unknown)
}

// Не оставляем ложный положительный start от пропуска на другой станции.
export function stationHistory(events, station) {
  return events.filter(e => e && (!e.station || e.station === station || !['start','skip'].includes(e.type)))
}

// Сохраняем порядок источника при отсутствии сигнала; не меняем общий кэш.
export function stationOrder(events, station, playlist = () => 0) {
  const artists = new Map(), tracks = new Map(), recent = new Set(), heard = new Set()
  const now = Date.now()
  for (const e of events) {
    if (!e?.artist || !e.title || e.preview || e.technical) continue
    const key = waveKeyOf(e.artist, e.title)
    if (e.type === 'finish' || e.type === 'start' || e.type === 'skip') {
      heard.add(key)
      if (e.ts > now - 86400000) recent.add(key)
    }
  }
  for (const e of feedbackEvents(stationHistory(events, station), now)) {
    if (!e?.artist) continue
    const w = eventWeight(e) * (e.station === station ? 2 : 1)
    if (!w) continue
    const age = Math.max(0, now - (Number(e.ts) || now))
    const value = w / (1 + age / (30 * 86400000))
    const artist = normStr(e.artist), key = trackKey(e.artist, e.title || '')
    artists.set(artist, (artists.get(artist) || 0) + value)
    tracks.set(key, (tracks.get(key) || 0) + value)
  }
  return rows => rows.map((t, i) => {
    const artist = artists.get(normStr(t.artist || '')) || 0
    const track = tracks.get(trackKey(t.artist || '', t.title || '')) || 0
    const key = waveKeyOf(t.artist, t.title)
    // 60/25/15 в окне 20 позиций: далёкий кандидат не вытеснит ядро станции.
    const taste = .45 * Math.tanh(artist / 3) + .25 * Math.tanh(track) + .30 * Math.min(1, playlist(t) / .1)
    const score = .60 * i / 20 - .25 * taste - (heard.has(key) ? 0 : .15)
    return { t, score, repeat: recent.has(key) }
  }).sort((a, b) => Number(a.repeat) - Number(b.repeat) || a.score - b.score).map(x => x.t)
}

export function stationFill(search) {
  const cache = new Map()
  async function lookup(q) {
    const old = cache.get(q)
    if (old && old.until > Date.now()) return old.promise
    const entry = { until: Date.now() + 900000 }
    let timer
    entry.promise = Promise.race([Promise.resolve().then(() => search(q, 150)), new Promise(resolve => { timer = setTimeout(() => resolve([]), 3500) })])
      .catch(() => []).then(rows => { if (!rows.length) entry.until = Date.now() + 30000; return rows }).finally(() => clearTimeout(timer))
    if (cache.size >= 64) cache.delete(cache.keys().next().value)
    cache.set(q, entry)
    return entry.promise
  }
  return async (s, local, limit, excluded, allowed, quickStart = false, order = rows => rows, reserve = () => []) => {
    const seen = new Set(), ids = new Set(), out = [], artists = new Map()
    function take(rows) {
      for (const t of dropExcluded(rows, excluded)) {
        if (!t.id || ids.has(t.id) || !fits(s, t)) continue
        const key = waveKeyOf(t.artist, t.title), artist = t.artist.toLowerCase().trim()
        if (seen.has(key) || artists.get(artist) >= 3) continue
        seen.add(key); ids.add(t.id); artists.set(artist, (artists.get(artist) || 0) + 1)
        out.push(t)
        if (out.length === limit) break
      }
    }
    take(order(local.filter(t => fits(s, t))))
    if (out.length === limit) return out
    const q = s.yearFrom ? (s.kind === 'era' ? `${s.yearFrom}s hits` : '90s hits') :
      s.kind === 'lang' ? ({'lang:ru':'русская музыка','lang:en':'english pop'})[s.id] :
      s.kind === 'activity' ? profiles[s.name]?.[0] : s.name.split(' · ')[0]
    if (q) {
      const pending = lookup(q)
      // На старте уже есть запас. Добор останется в кэше к следующей порции.
      let timer
      try {
        const rows = quickStart && out.length >= 8
          ? await Promise.race([pending, new Promise(resolve => { timer = setTimeout(() => resolve([]), 120) })])
          : await pending
        const add = results => take(order(allowed(results.filter(t => /^itunes:\d+$/.test(t.id) && t.preview && t.duration >= 60 && fits(s, t)))))
        add(rows)
        if (out.length < limit) take(order(allowed(dropExcluded(reserve().filter(t => fits(s,t)), excluded))))
        if (out.length < limit && (excluded?.size || quickStart)) {
          // Расширяем только поиск кандидатов. К каждому ответу применяются
          // те же ограничения станции, исключения и текущий профиль.
          const alternate = { 'genre:Hip-Hop': 'hip hop underground', 'genre:Electronica': 'ambient electronica', 'activity:В дорогу': 'driving songs' }
          const terms = [alternate[s.id] || `${q} hits`, `${q} essentials`, `${q} classics`, `${q} new releases`, `${q} mix`, `${q} favourites`]
          const offset = Math.floor((excluded?.size || 0) / limit) % terms.length
          // Сначала бесплатные попадания в кэш. Не ждём шесть сетевых таймаутов подряд.
          const rotated = terms.slice(offset).concat(terms.slice(0, offset))
          const missing = []
          for (const term of rotated) {
            const entry = cache.get(term)
            if (!entry || entry.until <= Date.now()) missing.push(term)
            else add(await entry.promise)
            if (out.length >= limit) break
          }
          // Непустую порцию не задерживаем на цепочку сетевых запросов.
          if (out.length && out.length < limit && missing.length && s.id) {
            clearTimeout(timer)
            const queries = missing.slice(0, s.id === 'activity:В дорогу' ? 2 : 1)
            const batches = await Promise.all(queries.map(term => {
              let timeout
              return Promise.race([lookup(term), new Promise(resolve => {
                timeout = setTimeout(() => resolve([]), quickStart ? 500 : 800)
              })]).finally(() => clearTimeout(timeout))
            }))
            for (const batch of batches) if (out.length < limit) add(batch)
          }
          const deadline = Date.now() + 3800
          while (!out.length && missing.length && Date.now() < deadline) {
            const batches = await Promise.all(missing.splice(0, 2).map(lookup))
            for (const batch of batches) if (out.length < limit) add(batch)
          }
        }
      } finally { clearTimeout(timer) }
    }
    return out
  }
}
