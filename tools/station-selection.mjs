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
  'Пробежка': ['running workout', /dance|electronic|fitness & workout|jungle.*drum.*bass|drum.*bass|phonk|dnb/i, /run|cardio|workout|jog|drum.?[&n].?bass|бег/i],
  'Для тренировки': ['workout music', /hardcore|fitness & workout|techno|dance|phonk|hardstyle/i, /fitness|workout|gym|power|hardcore|techno|phonk|hardstyle|трениров/i],
  'Вечеринка': ['dance party', /dance|house|techno|trance|baile funk/i],
  'Тяжёлое': ['heavy metal', /hardcore|metal|hard rock/i],
  'Рэп': ['hip hop rap', /hip-hop\/rap|hip-hop|rap/i]
}

export function fits(s, t) {
  if (isMixOrOutlier(t)) return false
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
          const terms = [alternate[s.id] || `${q} hits`, `${q} essentials`, `${q} classics`, `${q} new releases`, `${q} songs`, `${q} favourites`]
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
  return out
}

/**
 * Длинный микс/сет или выброс длительности, а не отдельная песня.
 * Длительность 0/undefined означает «неизвестна» — такие треки не режем по
 * длине (у части каталога её просто нет), но ловим по названию.
 */
export function isMixOrOutlier(t) {
  if (!t || typeof t !== 'object') return false
  const d = Number(t.duration) || 0
  if (d > 0 && d < 45) return true
  if (d > 600) return true
  const title = String(t.title || '')
  const text = title + ' ' + String(t.album || '')
  if (/\b(?:megamix|mega mix|continuous mix|full set|full mix|live set|dj set|non[- ]?stop|marathon mix)\b/i.test(text)) return true
  const m = /\b(\d{2,})\s*(minutes?|mins?|hours?|hrs?)\b/i.exec(text)
  if (m) {
    const mins = /hour|hr/i.test(m[2]) ? Number(m[1]) * 60 : Number(m[1])
    if (mins >= 15 && !(d >= 40 && d <= 360)) return true
  }
  if (/\bmixed\s+by\b/i.test(text) && (!d || d > 360)) return true
  return false
}

export function slowedTitle(title) {
  return /\bslowed\b|\bslowed\s*down\b|\bultra\s+slow\b|\bsuper\s+slow\b|\bdaycore\b|\bslow\s*(?:&|\+|and)\s*reverb\b|\bslow\s*\)?\s*$/i.test(String(title || ''))
}

export function speededTitle(title) {
  return /\bsped\s*up\b|\bspeed\s*up\b|\bspeedup\b|\bnightcore\b/i.test(String(title || ''))
}

/** Название песни без скобок с версией и хвоста « - slowed/remix/cover» — для анти-повторов в одной порции. */
export function cleanSongTitle(title) {
  return String(title || '')
    .replace(/\s*[\(\[](?:[^\)\]]*)/g, ' ')
    .replace(/\s+-\s+(?:slowed|sped|speed|reverb|remix|cover|original|hardstyle|phonk|nightcore)\b.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
}

const tagCache = new WeakMap()
function trackTags(t) {
  let v = tagCache.get(t)
  if (v) return v
  const raw = `${t.title || ''} ${t.album || ''} ${t.genre || ''}`.toLowerCase()
  v = {
    raw,
    phonk: /phonk|фонк|montagem|automotivo|automativo|ritmada/.test(raw),
    hardcore: /hardcore|uptempo|frenchcore|gabber|terrorcore|rawstyle/.test(raw),
    hardstyle: /hardstyle|hardtekk|hardtek|hardbass/.test(raw),
    techno: /techno|schranz|\brave\b/.test(raw),
    dnb: /drum\s*(?:&|and|n)\s*bass|\bdnb\b|\bjungle\b/.test(raw),
    rap: /hip[\s-]?hop|\brap\b|рэп|хип[\s-]?хоп/.test(raw),
    rockMetal: /\bmetal(?:core)?\b|deathcore|death metal|hard rock|nu[- ]?metal|\brock\b|\bpunk\b/.test(raw),
    chill: /chill|lo-?fi|ambient|piano|sleep|lullaby|calm|relax|acoustic|meditation|колыбельн|медитац/.test(raw),
    slowed: slowedTitle(t.title),
    speeded: speededTitle(t.title),
  }
  tagCache.set(t, v)
  return v
}

const MOOD_ALIASES = {
  rock: ['rock', 'alternative', 'indie rock', 'hard rock', 'pop rock', 'indie'],
  alternative: ['alternative', 'alternative rock', 'indie', 'indie rock', 'indie pop'],
  electronic: ['electronic', 'electronica', 'dance', 'electro', 'house', 'techno'],
  dance: ['dance', 'electronic', 'house', 'electro house', 'dance pop'],
  pop: ['pop', 'dance pop', 'synthpop', 'electropop'],
}

function genreWanted(meta) {
  const raw = Array.isArray(meta.genres) && meta.genres.length
    ? meta.genres
    : String(meta.name || '').replace(/^(genre|mood):/i, '').split(/\s*·\s*/)
  return raw.flatMap((x) => String(x || '').split(/\s*·\s*/)).map((x) => x.trim().toLowerCase()).filter(Boolean)
}

function genreAliasMatch(g, wanted) {
  if (!g) return false
  for (const w of wanted) {
    if (g === w) return true
    for (const [key, aliases] of Object.entries(MOOD_ALIASES)) {
      if (w === key && aliases.includes(g)) return true
    }
    if (w === 'rock' && (g.includes('rock') || g.includes('alternative') || g.includes('indie'))) return true
    if (w === 'electronic' && (g.includes('electronic') || g.includes('techno') || g.includes('house'))) return true
    if (w === 'dance' && (g.includes('dance') || g.includes('electronic') || g.includes('house'))) return true
    if ((w.includes('jungle') || w.includes('drum') || w === 'dnb') && (g.includes('drum') || g.includes('jungle') || g === 'dnb')) return true
  }
  return false
}

/**
 * Насколько трек из библиотеки/плейлистов самого слушателя подходит станции.
 * 0 — не подходит. Чем выше число, тем сильнее совпадение с характером станции.
 * bpm передаётся из кэша темпа хаба (0 — темп неизвестен).
 */
export function userTrackScore(meta, t, bpm = 0) {
  if (!meta || !t || isMixOrOutlier(t)) return 0
  const v = trackTags(t)
  const g = String(t.genre || '').trim().toLowerCase()
  const name = meta.name || ''
  const id = meta.id || ''
  const b = Number(bpm) || Number(t.bpm) || 0
  let s = 0

  // Станции десятилетий (era:2000, «Ностальгия» с yearFrom/yearTo): только треки с точным
  // попаданием года альбома в диапазон станции (неизвестный год туда не ставим).
  if (meta.yearFrom || meta.kind === 'era' || id.startsWith('era:')) {
    const y = Number(t.year) || 0
    if (!y || !meta.yearFrom || y < meta.yearFrom || y > (meta.yearTo || meta.yearFrom)) return 0
    if (v.slowed || v.speeded) return 0
    return 3
  }

  // Станции DnB / Jungle (например mood:6 «Electronic · Jungle/Drum'n'bass»): строгий жанровый отбор.
  // Без phonk/hardstyle/hardcore и без слова «Jungle» в названии поп-песни (Emma Louise — Jungle с жанром Alternative).
  const isGenreStation = id.startsWith('genre:') || id.startsWith('mood:') || meta.kind === 'genre' || meta.kind === 'mood'
  const wanted0 = isGenreStation ? genreWanted(meta) : []
  const isDnbStation = wanted0.some((w) => w.includes('jungle') || w.includes('drum') || w === 'dnb') || /jungle|drum\s*(?:'n|&|and)?\s*bass|\bdnb\b/i.test(name)
  if (isDnbStation) {
    if (v.slowed || v.speeded || v.phonk || v.hardstyle || v.hardcore || v.techno) return 0
    if (g && /alternative|indie|rock|punk|pop|rap|hip-hop|classical|folk|jazz|metal/.test(g)) return 0
    const genreBlob = (g + ' ' + String(t.album || '').toLowerCase())
    const titleStr = String(t.title || '').toLowerCase()
    const byGenreOrAlbum = /drum|jungle|\bdnb\b|breakbeat|breakcore/.test(genreBlob)
    const byTitle = /\bdnb\b|drum\s*(?:&|and|'n)\s*bass|breakcore|neurofunk/.test(titleStr)
    return (byGenreOrAlbum || byTitle) ? 4.5 : 0
  }

  if (name === 'Для тренировки' || id === 'activity:Для тренировки') {
    if (v.slowed || v.speeded || v.chill) return 0
    if (b && (b < 100 || b > 215)) return 0
    if (!b && !(v.phonk || v.hardstyle || v.hardcore || v.techno || v.dnb)) return 0
    if (v.hardcore) s = 6
    else if (v.hardstyle) s = 5.5
    else if (v.phonk) s = 5
    else if (v.techno || v.dnb) s = 3.5
    else if (/dance|electronic/.test(g) && b >= 120) s = 2.5
  } else if (name === 'Пробежка' || id === 'activity:Пробежка') {
    if (v.slowed || v.speeded || v.chill) return 0
    if (b && (b < 105 || b > 220)) return 0
    if (!b && !(v.phonk || v.hardstyle || v.hardcore || v.dnb)) return 0
    if (v.phonk || v.dnb) s = 5.5
    else if (v.hardstyle || v.hardcore) s = 5
    else if (v.techno) s = 3.5
    else if (/dance|electronic/.test(g)) s = 2
  } else if (name === 'Тяжёлое' || id === 'activity:Тяжёлое') {
    if (v.slowed || v.chill) return 0
    if (/\bmetal(?:core)?\b|deathcore|death metal|nu[- ]?metal/.test(v.raw) || g === 'metal' || g === 'hard rock') s = 6
    else if (v.hardcore || g === 'hardcore') s = 5.5
    else if (v.hardstyle) s = 5
    else if (v.phonk) s = 3.5
  } else if (name === 'Вечеринка' || id === 'activity:Вечеринка') {
    if (v.slowed || v.chill) return 0
    if (v.hardstyle || v.hardcore) s = 5
    else if (/^(?:dance|house|electronic|electro house|baile funk)$/.test(g)) s = 4.5
    else if (v.phonk) s = 4
    else if (v.techno) s = 4
    else if (v.dnb) s = 3.5
  } else if (name === 'Рэп' || id === 'activity:Рэп') {
    if (/hip-hop\/rap|hip-hop|^rap$/.test(g)) s = v.chill ? 3.5 : 4.5
    else if (v.rap) s = v.chill ? 3 : 4
  } else if (meta.kind === 'activity' || id.startsWith('activity:')) {
    // Остальные активности («В дорогу», «Для работы», «Радость», «Доброе утро», «Спокойное», «Романтика» и др.):
    // берём песенные/мягкие треки владельца без хардстайла, хардкора, slowed и speeded. Доля ограничена 25–30% в mixOwn.
    if (v.slowed || v.speeded || v.hardstyle || v.hardcore) return 0
    if (/сон|колыбель|sleep/i.test(name + ' ' + id)) return 0
    const soft = /спокойн|мечтательн|грусть|романтик|чтени/i.test(name)
    if (soft) {
      if (v.techno || v.dnb) return 0
      if (g && /rock|punk|metal|hip-hop|rap|phonk|trap|techno|electronic|dance|house|club|hard|dubstep|drum/.test(g)) return 0
      if (b) {
        if (b < 55 || b > 105) return 0
        s = v.chill ? 3 : 2.6
      } else {
        // Без известного BPM берём только явные спокойные жанры (не угадываем «спокойное» по слову CALM/RELAX в названии).
        if (!/ambient|acoustic|chill|classical|jazz|soul|folk|soft|new age|lounge|lo-?fi/i.test(g)) return 0
        s = 2.2
      }
    } else {
      if (g && /hardstyle|hardcore|punk|metal/.test(g)) return 0
      if (/binaural|deep sleep|sleeping music|white noise/i.test(String(t.title || '') + ' ' + String(t.artist || ''))) return 0
      if (v.phonk) s = 2
      else if (v.chill) s = /работ|дорог/i.test(name) ? 2.6 : 2
      else s = 2.6
      if (b && (b < 70 || b > 170)) return 0
    }
  } else if (id === 'lang:ru') {
    if (/[а-яё]{2}/i.test(t.title)) s = 3
  } else if (id === 'lang:en') {
    if (fits(meta, t)) s = 2.5
  } else if (id.startsWith('genre:') || id.startsWith('mood:') || meta.kind === 'genre' || meta.kind === 'mood') {
    // Жанровые и mood-станции (mood:1 Hip-Hop/Rap, mood:2 Electronic и т.п.):
    // сначала подтверждённый жанр из каталога, затем однозначные маркеры в тегах/названии.
    const wanted = genreWanted(meta)
    if (genreAliasMatch(g, wanted)) s = 3
    for (const w of wanted) {
      let p = 0
      if (w.includes('hip-hop') || w === 'rap') {
        if (v.rap) p = 4.5
        else if (!w.includes('electronic') && v.phonk) p = 2.5
      }
      if (w === 'hardcore' || w === 'hardstyle') {
        if (v.hardcore || v.hardstyle) p = 4.5
      }
      if (w === 'phonk' || w === 'фонк') {
        if (v.phonk) p = 4.5
      }
      if (w === 'rock' || w === 'alternative' || w === 'hard rock') {
        // В рок не тащим фонк/хардстайл по случайному совпадению слов.
        if (!v.phonk && !v.hardstyle && !v.hardcore && v.rockMetal) p = Math.max(p, g ? 3.5 : 2.5)
      }
      if (w === 'electronic') {
        if (v.techno || v.dnb) p = Math.max(p, 4.2)
        else if (v.hardstyle || v.hardcore) p = Math.max(p, 4)
        else if (v.phonk) p = Math.max(p, 3.5)
      }
      if (w.includes('jungle') || w.includes('drum') || w === 'dnb') {
        if (v.dnb) p = Math.max(p, 4.5)
        else if (v.hardcore) p = Math.max(p, 3)
      }
      if (w === 'dance') {
        if (v.hardstyle) p = Math.max(p, 4)
        else if (v.techno) p = Math.max(p, 3.5)
        else if (v.phonk) p = Math.max(p, 3)
      }
      if (p > s) s = p
    }
  }

  if (s <= 0) return 0
  // Поправки к весу: ускоренные версии и каверы уступают оригиналу (не идут первыми),
  // а slowed в жанровых станциях получает низкий вес (первым не встанет и доля ограничена).
  if (v.speeded) s *= 0.6
  if (v.slowed) s = id.startsWith('genre:') || id.startsWith('mood:') || meta.kind === 'genre' || meta.kind === 'mood' || id === 'lang:ru' || id === 'lang:en'
    ? Math.min(s, 1.2) : s
  if (/\b(?:cover|кавер)\b/i.test(`${t.title || ''} ${t.album || ''}`)) s = Math.max(0.6, s - 1.2)
  return s
}

/** Базовое имя без скобок с версией — чтобы не ставить две версии одной песни подряд. */
export function baseSongKey(artist, title) {
  const clean = normStr(cleanSongTitle(title)) || normStr(title)
  // Полный артист, а не первое слово: иначе все «DJ DUDAH», «DJ SENSX» схлопываются в «dj».
  return `${normStr(artist)}|${clean}`
}

/** Ключ «голой песни» без артиста для окна анти-повтора (оригинал и кавер/ремикс не в одной порции). */
function bareSongKey(title) {
  const clean = normStr(cleanSongTitle(title))
  return clean.length >= 6 ? clean : ''
}

/**
 * Отбор своих треков для станции: по правилам станции, без исключённых и дизлайков,
 * без повтора одной и той же песни в разных версиях. Внутри одного веса порядок
 * случаен, чтобы каждая порция не начиналась одним и тем же треком.
 */
export function pickOwnTracks(meta, rows, { bpmOf = () => 0, excluded = null, allow = null, limit = 40, shuffle = true } = {}) {
  const scored = []
  const byKey = new Set()
  const seenBase = new Set()
  for (const raw of Array.isArray(rows) ? rows : []) {
    const t = raw && typeof raw === 'object' ? raw : null
    if (!t || !t.artist || !t.title) continue
    const score = userTrackScore(meta, t, bpmOf(t))
    if (score <= 0) continue
    if (excluded && (excluded.has(waveKeyOf(t.artist, t.title)) || (t.id && excluded.has(t.id)))) continue
    const key = waveKeyOf(t.artist, t.title)
    const bkey = baseSongKey(t.artist, t.title)
    if (byKey.has(key) || seenBase.has(bkey)) continue
    if (allow && !allow(t)) continue
    byKey.add(key)
    seenBase.add(bkey)
    scored.push({ t, score, r: shuffle ? Math.random() : 0.5 })
  }
  scored.sort((a, b) => Math.round(b.score * 2) - Math.round(a.score * 2) || a.r - b.r)
  const maxSlowed = Math.max(2, Math.ceil(limit * 0.18))
  const out = []
  const pickedIdx = new Set()
  const usedBare = new Set()
  let slowedCount = 0
  const tryPush = (x, enforceLimits) => {
    const t = x.t
    if (enforceLimits && trackTags(t).slowed) {
      if (slowedCount >= maxSlowed) return false
      slowedCount++
    }
    const bare = bareSongKey(t.title)
    if (bare && usedBare.has(bare)) return false
    if (bare) usedBare.add(bare)
    out.push(t)
    return true
  }
  const target = Math.max(0, limit)
  for (let i = 0; i < scored.length && out.length < target; i++) {
    if (tryPush(scored[i], true)) pickedIdx.add(i)
  }
  if (out.length < target) {
    for (let i = 0; i < scored.length && out.length < target; i++) {
      if (pickedIdx.has(i)) continue
      if (tryPush(scored[i], false)) pickedIdx.add(i)
    }
  }
  return out
}

/**
 * Смешивает свои треки и каталог (доля своих ~ ratio), не допуская одинаковых
 * песен в обеих частях. Если своих меньше нужной доли — добирает каталогом.
 */
export function blendStationTracks(own, catalog, limit, ratio = 0.55) {
  const out = []
  const seen = new Set(), seenBase = new Set()
  const seenBare = new Set()
  const ownList = []
  const catList = []
  const collect = (arr, list) => {
    for (const t of Array.isArray(arr) ? arr : []) {
      const key = waveKeyOf(t.artist, t.title), bkey = baseSongKey(t.artist, t.title), bare = bareSongKey(t.title)
      if (seen.has(key) || seenBase.has(bkey) || (bare && seenBare.has(bare))) continue
      seen.add(key); seenBase.add(bkey)
      if (bare) seenBare.add(bare)
      list.push(t)
    }
  }
  collect(own, ownList)
  collect(catalog, catList)
  let oi = 0, ci = 0, acc = ratio
  const maxLen = Math.max(0, limit)
  while (out.length < maxLen && (oi < ownList.length || ci < catList.length)) {
    acc += ratio
    if ((acc >= 1 || ci >= catList.length) && oi < ownList.length) {
      out.push(ownList[oi++])
      acc -= 1
    } else if (ci < catList.length) {
      out.push(catList[ci++])
    } else {
      out.push(ownList[oi++])
    }
  }
  return spreadStationArtists(out)
}

/**
 * Разносит одинакового исполнителя с соседних позиций (не меняет состав списка).
 * Первый трек (позиция 0) остаётся на месте.
 */
export function spreadStationArtists(list) {
  const out = Array.isArray(list) ? list.slice() : []
  for (let i = 1; i < out.length; i++) {
    const prevArtist = normStr(out[i - 1]?.artist)
    if (!prevArtist || normStr(out[i]?.artist) !== prevArtist) continue
    for (let j = i + 1; j < out.length; j++) {
      const candArtist = normStr(out[j]?.artist)
      if (candArtist && candArtist !== prevArtist) {
        const tmp = out[i]; out[i] = out[j]; out[j] = tmp
        break
      }
    }
  }
  return out
}
