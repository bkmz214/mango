import { pickBest, stripCredits, stripEditionSuffix, tokens } from './yt-resolve.mjs'
export { stripEditionSuffix }

export function unavailableTracks(now = Date.now) {
  const until = new Map()
  return {
    record(key, noMatch, reserveOffline) {
      if (!noMatch || reserveOffline) return false
      if (until.size >= 300) until.delete(until.keys().next().value)
      until.set(key, now() + 120000)
      return true
    },
    has(key, retry = false) {
      if (retry || until.get(key) <= now()) until.delete(key)
      return until.has(key)
    },
  }
}

export async function searchScImport(search, query) {
  const started = performance.now()
  try { return await search(query, 12, 8000) }
  catch (error) {
    const left = Math.floor(8000 - (performance.now() - started))
    if (left < 1000 || error.killed || !/ECONNRESET|ConnectionResetError|connection reset|WinError 10054/i.test(`${error.code} ${error.stderr} ${error.message}`)) throw error
    return search(query, 12, left)
  }
}

export function reserveHealth(now = Date.now) {
  let lastTimeout = -Infinity, until = 0
  return {
    paused: () => now() < until,
    report(status) {
      const time = now()
      if (status === 'timeout' && time - lastTimeout < 60000) until = time + 30000
      if (status === 'ok') until = 0
      lastTimeout = status === 'timeout' ? time : -Infinity
    },
  }
}

// Только для одного разрешения трека. Ошибки транспорта не запоминаем.
export function searchOnce(search) {
  let pending
  return () => pending ??= Promise.resolve().then(search).catch(error => {
    pending = undefined
    throw error
  })
}

export function verifiedReserve(row, release) {
  const norm = s => String(s || '').normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ')
  const credits = s => norm(s).replace(/, | & /g, ',')
  return !!release && !!row?.artist && !!row.title && release.duration > 30 &&
    Number.isFinite(row.duration) && Math.abs(row.duration - release.duration) <= 3 &&
    credits(row.artist) === credits(release.artist) && norm(row.title) === norm(release.title)
}

function uniqueYmTrack(rows) {
  const ids = new Set(rows.map(row => /^ym:(\d+):/.exec(row.id)?.[1]))
  return ids.size === 1 ? rows[0] : undefined
}

export function exactRelease(rows, artist, title, unique = false) {
  const norm = s => String(s || '').normalize('NFC').toLowerCase().trim().replace(/\s+/g, ' ')
  // Диакритику снимаем (NFD + combining marks): Яндекс пишет «MC Stér», а в
  // каталоге артист «Mc Ster» — это одна запись. Дубликаты в списке Яндекса
  // («nightfxrce, DVSPAIR, NIGHTFXRCE») схлопывает Set, иначе трек с Яндекса
  // уходил в 15–20-секундный холодный путь YouTube (замер 2026-12-26).
  const creditList = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().split(/\s*(?:,|&)\s*/).map(x => x.trim().replace(/\s+/g, ' ')).filter(Boolean)
  const credits = s => [...new Set(creditList(s))].join(',')
  const candidates = rows.filter(row => /^ym:\d+:\d*$/.test(row.id) && row.duration > 30 && norm(row.title) === norm(title))
  const requested = credits(artist)
  const exact = candidates.filter(row => credits(row.artist) === requested)
  if (exact.length || !requested || requested.includes(',')) return unique ? uniqueYmTrack(exact) : exact[0]
  const lead = candidates.filter(row => creditList(row.artist)[0] === requested)
  return unique ? uniqueYmTrack(lead) : lead.length === 1 ? lead[0] : undefined
}

/**
 * Точный релиз в Яндексе для потока /yt-audio: сначала строгое название, иначе —
 * совпадение после снятия только нейтральных издательских скобок. Версии (Sped Up,
 * Slowed, Remix) по-прежнему не подменяют запрошенную песню.
 */
export function ymAudioMatch(rows, artist, title, duration) {
  const knownDuration = Number.isFinite(duration) && duration > 0
  if (knownDuration) {
    rows = rows.filter(row => Number.isFinite(row.duration) && Math.abs(row.duration - duration) <= 3)
  }
  const norm = s => String(s || '').normalize('NFC').toLowerCase().trim().replace(/\s+/g, ' ')
  const creditList = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().split(/\s*(?:,|&)\s*/).map(x => x.trim().replace(/\s+/g, ' ')).filter(Boolean)
  const credits = s => [...new Set(creditList(s))].join(',')
  const requested = credits(artist)
  const fullTitle = norm(title)
  // «(HARDTEKK)» в каталоге и «- HARDTEKK» в Яндексе, а также перестановка
  // гостей в скобках — одна запись. Сравниваем без пунктуации и нейтральных
  // пометок, но только как дополнительную ступень после строгих правил.
  const looseKey = s => tokens(stripEditionSuffix(s))
    .filter(w => !['feat', 'ft', 'prod', 'extended', 'mix'].includes(w))
    .sort().join(' ')
  // Один явно указанный гость может быть ещё и последним артистом в Яндексе.
  // При той же длительности допускаем одну лишнюю букву только в этом кредите.
  const guest = knownDuration && requested.includes(',') && /\(feat\. ([^(),&;]+)\)$/.exec(fullTitle)
  const guestName = guest ? credits(guest[1]) : ''
  if (guestName && !requested.split(',').includes(guestName)) {
    const withGuest = rows.filter(row => {
      if (!/^ym:\d+:\d*$/.test(row.id) || row.duration <= 30 || norm(row.title) !== fullTitle) return false
      const listed = credits(row.artist)
      if (listed === requested) return true
      if (!listed.startsWith(requested + ',')) return false
      const extra = listed.slice(requested.length + 1)
      return extra === guestName || (guestName.length >= 4 && extra.length === guestName.length + 1 &&
        extra.split('').some((letter, i) => /[a-z]/.test(letter) && extra.slice(0, i) + extra.slice(i + 1) === guestName))
    })
    if (withGuest.length) return uniqueYmTrack(withGuest)
  }
  const exact = exactRelease(rows, artist, title, knownDuration)
  if (exact) return exact
  const base = norm(stripEditionSuffix(title))
  if (!base) return undefined
  const candidates = (rows || []).filter(row => /^ym:\d+:\d*$/.test(row.id) && row.duration > 30 && norm(stripEditionSuffix(row.title)) === base)
  if (!requested) return undefined
  const exactC = candidates.filter(row => credits(row.artist) === requested)
  if (exactC.length) return knownDuration ? uniqueYmTrack(exactC) : exactC[0]
  if (!knownDuration) {
    // Один и тот же дуэт Яндекса и каталога может быть записан в другом порядке.
    const wanted = new Set(creditList(artist))
    const sameSet = candidates.filter(row => {
      const list = [...new Set(creditList(row.artist))]
      return list.length === wanted.size && list.every(x => wanted.has(x))
    })
    if (sameSet.length) {
      const full = sameSet.filter(row => norm(row.title) === fullTitle)
      return full.length ? full[0] : uniqueYmTrack(sameSet)
    }
  }
  if (!requested.includes(',')) {
    const lead = candidates.filter(row => creditList(row.artist)[0] === requested)
    if (lead.length) {
      if (knownDuration) return uniqueYmTrack(lead)
      // У одной песни бывает несколько изданий с разными приглашёнными MC
      // (и тот же первый артист). Без длительности берём первое по релевантности.
      const fullLead = lead.filter(row => norm(row.title) === fullTitle)
      if (fullLead.length) return fullLead[0]
      return lead.length === 1 ? lead[0] : undefined
    }
  }

  // Второй проход: пунктуация, порядок гостей и Extended Mix. Версии
  // (Slowed, Sped Up, Remix) остаются в looseKey и по-прежнему не подменяют оригинал.
  const loose = looseKey(title)
  if (loose) {
    const looseCandidates = (rows || []).filter(row =>
      /^ym:\d+:\d*$/.test(row.id) && row.duration > 30 && looseKey(row.title) === loose)
    const sameCredits = looseCandidates.filter(row => credits(row.artist) === requested)
    if (sameCredits.length) return knownDuration ? uniqueYmTrack(sameCredits) : sameCredits[0]
    const requestedList = [...new Set(creditList(artist))]
    const wanted = new Set(requestedList)
    const titleWords = new Set(tokens(title))
    const guestCredits = looseCandidates.filter(row => {
      const list = [...new Set(creditList(row.artist))]
      if (!requestedList.every(x => list.includes(x))) return false
      const extra = list.filter(x => !wanted.has(x))
      return extra.length > 0 && extra.every(x => tokens(x).length > 0 && tokens(x).every(w => titleWords.has(w)))
    })
    if (guestCredits.length) return knownDuration ? uniqueYmTrack(guestCredits) : guestCredits[0]
    if (!requested.includes(',')) {
      const lead = looseCandidates.filter(row => creditList(row.artist)[0] === requested)
      if (lead.length) return knownDuration ? uniqueYmTrack(lead) : lead.length === 1 ? lead[0] : undefined
    }
  }


  // Only a word with a visible prefix and a same-length masked suffix may differ.
  // Compare the full title here: stripping edition labels can hide a different mix.
  const words = fullTitle.split(' ')
  const masked = new Map()
  for (const row of rows || []) {
    const id = /^ym:(\d+):\d*$/.exec(row.id)?.[1]
    if (!id || !Number.isFinite(row.duration) || row.duration <= 30 || credits(row.artist) !== requested) continue
    const parts = norm(row.title).split(' ')
    if (parts.length !== words.length) continue
    let masks = 0
    const matches = parts.every((part, i) => {
      if (part === words[i]) return true
      const match = /^(\p{L}{2,})(\*{2,})$/u.exec(part)
      if (!match || !/^\p{L}+$/u.test(words[i]) || !words[i].startsWith(match[1]) || words[i].length !== part.length) return false
      masks++
      return true
    })
    if (matches && masks === 1 && !masked.has(id)) masked.set(id, row)
  }
  return masked.size === 1 ? masked.values().next().value : undefined
}

// tools/yt-query.mjs — варианты поискового запроса для YouTube.
//
// Зачем. `ytsearch` возвращает ноль кандидатов, если в запросе два артиста
// («A, B» или «A & B»). Человек получал 14 с тишины и 504: 9 треков из 40
// (22%) в волне не находились вообще.
//
// Порядок. Полная строка идёт ПЕРВОЙ, потому что она точнее. Замер 2026-12-06
// на «Casiio & Sling Dilly — Ol' Chip»:
//
//   «Casiio & Sling Dilly Ol' Chip»  840 мс → «Ol' Chip» (Casiio - Topic), точное
//   «Casiio Ol' Chip»               2082 мс → мусор: «This $85 Casio Mod…»
//   «Ol' Chip»                      1068 мс → мусор: «Chip Off The Ol' Block»
//
// Первый артист ловил «Casio» вместо «Casiio» — не тот трек. Поэтому широкий
// вариант — только фолбэк, когда точный не нашёл НИЧЕГО (тогда терять нечего).
// Цена: у 22% треков лишний пустой поиск ~0.9-1.9 с. Точность важнее.

/** Первый артист: «A, B & C» → «A». feat./ft./x/vs тоже считаются разделителем. */
export function firstArtist(artist) {
  return String(artist || '')
    .split(/\s*(?:,|&|\bfeat\.?\b|\bft\.?\b|\sx\s|\bvs\.?\b)\s*/i)[0]
    .trim()
}

/** Варианты запроса в порядке убывания точности, без повторов. */
export function ytQueryVariants(artist, title) {
  const a = String(artist || '').normalize('NFC').trim()
  const t = String(title || '').normalize('NFC').trim()
  const out = []
  const push = (s) => {
    const q = String(s || '').replace(/\s+/g, ' ').trim()
    if (q && !out.includes(q)) out.push(q)
  }
  if (!t) {
    push(a)
    return out
  }
  // В поиске «-Us» может исключить слово Us. Меняем только запрос, не данные для pickBest.
  if (/\s-[\p{L}\p{N}]/u.test(t)) {
    const plain = t.replace(/\s+-\s*/g, ' ').trim()
    if (plain) push(a + ' ' + plain)
  }
  if (a) push(a + ' ' + t)
  const first = firstArtist(a)
  // Один запасной запрос с артистом. Версию и исходные данные для pickBest сохраняем.
  const plain = s => s.replace(/[’‘ʼ]/g, "'").replace(/[“”«»]/g, ' ').replace(/[–—]/g, ' ')
  const short = stripCredits(plain(t))
  if (short) push(plain(a) + ' ' + short)
  // Нейтральная пометка издания («[Extended Mix]», «Original Mix») мешает
  // поиску: ролик может называться без неё. Снимаем её только в запросе;
  // pickBest всё равно сверяет версию и, для Extended, длительность релиза.
  const base = stripEditionSuffix(plain(t))
  if (base && base !== plain(t)) {
    if (a) push(plain(a) + ' ' + base)
    if (first) push(first + ' ' + base)
  }
  if (first && first.toLowerCase() !== a.toLowerCase()) push(first + ' ' + t)
  push(t)
  return out
}

// Запасной ролик тоже должен пройти проверку артиста и названия.
// Сравниваем с лучшим по длительности, чтобы не переключиться на другую версию.
export function alternateIds(rows, best, artist, title) {
  const ids = new Set()
  for (const row of rows) {
    if (!row.id || row.id === best.id) continue
    if (Math.abs(row.duration - best.duration) > Math.max(12, best.duration * 0.1)) continue
    if (pickBest([row], artist, title)) ids.add(row.id)
  }
  return [...ids]
}

// В выдаче по одному названию проверяем и запасные записи до ранжирования.
export function artistCandidates(rows, query, artist, title) {
  const normalize = s => String(s || '').normalize('NFC').trim().replace(/\s+/g, ' ')
  if (!artist || normalize(query) !== normalize(title)) return rows
  const names = normalize(artist).split(/\s*(?:,|&|\s+x\s+|\s+feat\.?\s+|\s+ft\.?\s+)\s*/i)
    .map(name => tokens(name).join(' ')).filter(Boolean)
  if (!names.length) return []
  return rows.filter(row => [row.channel || row.uploader, row.title].some(field => {
    const text = ` ${tokens(field || '').join(' ')} `
    return names.some(name => text.includes(` ${name} `))
  }))
}

// Один общий бюджет на резервный CLI. null означает только подтверждённый промах.
export async function searchCliVariants(artist, title, search, now = Date.now) {
  const deadline = now() + 8000
  let failure
  for (const q of ytQueryVariants(artist, title)) {
    const timeout = Math.min(4000, deadline - now())
    if (timeout <= 0) throw new Error('yt-dlp: таймаут поиска')
    let rows
    try { rows = await search(q, timeout) } catch (error) { failure = error; continue }
    rows = artistCandidates(rows, q, artist, title)
    const best = pickBest(rows, artist, title)
    if (best) {
      const alt = alternateIds(rows, best, artist, title)
      const hit = { ...best, alt }
      if (alt.length) hit.alternatives = rows.filter(row => alt.includes(row.id))
      return hit
    }
  }
  if (failure) throw failure
  return null
}

// Резерв ищет только метаданные. Промах не перебивает ещё работающий каталог.
export async function catalogOrBackup(catalog, backup, delay = 2500) {
  let timer
  try {
    const slow = new Promise(resolve => { timer = setTimeout(()=>resolve(true),delay) })
    if (!await Promise.race([catalog.then(()=>false),slow])) return await catalog
    const other = Promise.resolve().then(backup).catch(()=>null)
    return await Promise.race([catalog.then(hit=>hit || other),other.then(hit=>hit || catalog)])
  } finally { clearTimeout(timer) }
}
