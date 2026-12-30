/**
 * Дизлайки: трек, артист, язык.
 *
 * Раньше дизлайк был только трековым, и «не хочу этого артиста» приходилось
 * выражать треком за треком. Здесь три уровня в одном списке, различаются полем
 * `scope`: нет поля — трек (старый формат), `artist` — весь артист, `lang` — язык.
 *
 * Модуль чистый: файл читает вызывающий, правила проверяются тестом. Так же
 * устроены wave-local и wave-exclude, и по той же причине.
 */

import { normStr } from './rank.mjs'
import { artistGroupKey } from './artist-affinity.mjs'

/** Ключ трека: регистр и лишние пробелы не должны мешать. */
export function dislikeKeyOf(artist, title) {
  return normStr(artist) + '|' + normStr(title)
}

export function isArtistDislike(x) {
  return Boolean(x && x.scope === 'artist' && String(x.artist || '').trim())
}

export function isLangDislike(x) {
  return Boolean(x && x.scope === 'lang' && String(x.lang || '').trim())
}

export function isTrackDislike(x) {
  return Boolean(x && !x.scope && String(x.title || '').trim())
}

/** Множество артистов-дизлайков (нормализованные имена). */
export function artistDislikeSet(list) {
  const out = new Set()
  for (const x of Array.isArray(list) ? list : []) {
    if (!isArtistDislike(x)) continue
    // Тот же групповой ключ, что у лимита артиста и профиля: «скрыть A»
    // должно скрывать и «A & B» / «A feat. B».
    const a = artistGroupKey(x.artist)
    if (a) out.add(a)
  }
  return out
}

/** Множество языков-дизлайков (коды вида ru/en). */
export function langDislikeSet(list) {
  const out = new Set()
  for (const x of Array.isArray(list) ? list : []) {
    if (!isLangDislike(x)) continue
    const l = String(x.lang || '').trim().toLowerCase()
    if (l) out.add(l)
  }
  return out
}

/**
 * Отсеять треки по всем трём уровням.
 *
 * @param {Array} tracks  элементы выдачи: {artist, title}
 * @param {Array} dislikes  содержимое data/dislikes.json
 * @param {(artist:string,title:string)=>string} langOf  определитель языка
 */
export function filterByDislikes(tracks, dislikes, langOf = null) {
  const list = Array.isArray(tracks) ? tracks : []
  const bad = new Set()
  for (const x of Array.isArray(dislikes) ? dislikes : []) {
    if (isTrackDislike(x)) bad.add(dislikeKeyOf(x.artist, x.title))
  }
  const artists = artistDislikeSet(dislikes)
  const langs = langDislikeSet(dislikes)
  if (!bad.size && !artists.size && !langs.size) return list
  return list.filter((t) => {
    if (bad.has(dislikeKeyOf(t && t.artist, t && t.title))) return false
    if (artists.size && artists.has(artistGroupKey(t && t.artist))) return false
    if (langs.size && typeof langOf === 'function') {
      const l = String(langOf(t && t.artist, t && t.title) || '').toLowerCase()
      if (l && langs.has(l)) return false
    }
    return true
  })
}
