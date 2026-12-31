// Source IDs are references within one snapshot, never destination identities.
function identifier(value) {
  if (typeof value === 'number' && Number.isSafeInteger(value)) value = String(value)
  if (typeof value !== 'string' || !/^[\w-]{1,128}$/.test(value)) {
    throw new Error('Некорректный идентификатор в плейлисте')
  }
  return value
}

// Imported playlists use ym:<track>; search results can append :<album> or a bare colon.
const yandex = /^ym:\d{1,20}(?::\d{0,20})?$/
// Онлайн-треки из поиска (SoundCloud, YouTube, Deezer, iTunes) хранятся в
// каталожной части плейлиста как провайдерные id, а не строки локального каталога.
const provider = /^(?:yt|sc|dz|it|itunes|online|local):[\w.:-]{1,120}$/
const ownRef = (value) => yandex.test(value) || provider.test(value)

function trackIdentifier(value) {
  return typeof value === 'string' && ownRef(value) ? value : identifier(value)
}

function text(value) {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Нет названия в плейлисте')
  return value
}

function checkOrder(order) {
  if (!Array.isArray(order) || new Set(order).size !== order.length ||
      !order.every(key => typeof key === 'string' && (/^(cat|s):[\w-]{1,128}$/.test(key) ||
        (key.startsWith('cat:') && ownRef(key.slice(4)))))) {
    throw new Error('Некорректный порядок треков')
  }
}

// Numeric SQLite bindings in older catalogs produced text such as '101.0'.
function deezerId(value) {
  // The catalog also stores iTunes keys in deezer_id, always as exact text.
  if (typeof value === 'string' && /^it:[1-9]\d{0,18}$/.test(value)) return value
  return /^([1-9]\d{0,18})(?:\.0)?$/.exec(String(value))?.[1]
}

export function snapshotPlaylist(pl, catalog) {
  const seen = new Set()
  const tracks = []
  for (const row of pl.tracks ?? []) {
    const track = {
      id: trackIdentifier(row.id), artist: row.artist == null || row.artist === '' ? '' : text(row.artist), title: text(row.title),
    }
    // Старые синхронизации Яндекса сохраняли один трек дважды. Для снимка
    // профиля id — ключ, поэтому оставляем первое вхождение.
    if (seen.has(track.id)) continue
    seen.add(track.id)
    tracks.push(track)
  }
  const ids = new Set(tracks.map(row => `cat:${row.id}`))
  if (ids.size !== tracks.length) throw new Error('Повтор идентификатора трека')
  if (catalog) {
    const lookup = catalog.prepare('SELECT deezer_id FROM tracks WHERE id = ? AND artist = ? AND title = ?')
    for (const track of tracks) {
      if (!/^[1-9]\d*$/.test(track.id)) continue
      const id = deezerId(lookup.get(track.id, track.artist, track.title)?.deezer_id)
      if (id) track.deezerId = id
    }
  }
  const result = { id: identifier(pl.id), name: text(pl.name), tracks }
  if (pl.order !== undefined) {
    checkOrder(pl.order)
    if (pl.order.some(key => key.startsWith('cat:') && !ids.has(key))) {
      throw new Error('В порядке плейлиста есть неизвестный трек каталога')
    }
    result.order = [...pl.order]
  }
  return result
}

export function matchCatalogTracks(tracks, catalog) {
  const lookup = catalog.prepare('SELECT id, artist, title FROM tracks WHERE deezer_id IN (?, ?) LIMIT 2')
  const matches = new Map()
  const seen = new Set()
  for (const track of tracks) {
    const key = `cat:${trackIdentifier(track.id)}`
    if (seen.has(key)) throw new Error('Повтор идентификатора трека')
    seen.add(key)
    // Yandex и онлайн-ссылки — провайдерные id, а не номера строк локального каталога.
    // Они переносятся в плейлист как есть и не ищутся в таблице tracks.
    if (ownRef(track.id)) {
      if (track.deezerId != null) throw new Error('Противоречивые источники трека')
      matches.set(key, key)
      continue
    }
    const id = deezerId(track.deezerId)
    if (!id || id !== track.deezerId) continue
    const rows = lookup.all(id, id.startsWith('it:') ? null : `${id}.0`)
    if (rows.length === 1 && rows[0].artist === track.artist && rows[0].title === track.title) {
      matches.set(key, `cat:${identifier(rows[0].id)}`)
    }
  }
  return matches
}

// Local file references require separate verification by the library owner.
export function resolveOrder(order, verifiedMatches) {
  checkOrder(order)
  const used = new Set()
  return order.map(key => {
    const target = verifiedMatches.get(key)
    if (typeof target !== 'string' || !target.startsWith(key.startsWith('s:') ? 's:' : 'cat:') || used.has(target)) {
      throw new Error('Не удалось однозначно сопоставить треки плейлиста')
    }
    checkOrder([target])
    used.add(target)
    return target
  })
}
