import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createListenStore } from './listen-store.mjs'
import { snapshotTasteEvents } from './profile-taste.mjs'
import { snapshotPlaylist, matchCatalogTracks, resolveOrder } from './profile-playlist.mjs'
import { normalizeYmId } from './rank.mjs'

function check(ok) {
  if (!ok) throw new Error('Неверный формат данных профиля Hub')
}

function readList(file, limit, field) {
  let stat
  try { stat = lstatSync(file) } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
  check(stat.isFile() && stat.size <= 32 * 1024 * 1024)
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  const list = field ? raw[field] : raw
  check(Array.isArray(list) && list.length <= limit)
  return list
}

function text(value) {
  check(typeof value === 'string' && value.trim() && value.length <= 8192)
  return value
}

function timestamp(row) {
  if (row.at == null) return {}
  check(Number.isSafeInteger(row.at) && row.at >= 0)
  return { at: row.at }
}

function song(row) {
  return { artist: row.artist ? text(row.artist) : '', title: text(row.title), ...timestamp(row) }
}

function historyItem(row) {
  const item = song(row)
  for (const field of ['ytId', 'source', 'songId']) {
    if (!row[field]) continue
    const value = text(row[field])
    check(field === 'ytId' ? /^[\w-]{11}$/.test(value) : /^[\w-]{1,128}$/.test(value))
    item[field] = value
  }
  if (row.ymId) item.ymId = text(normalizeYmId(row.ymId))
  if (row.duration != null) {
    check(Number.isFinite(row.duration) && row.duration > 0)
    item.duration = row.duration
  }
  if (row.scUrl) {
    const url = new URL(text(row.scUrl))
    check(url.protocol === 'https:' && ['soundcloud.com', 'www.soundcloud.com'].includes(url.host)
      && /^\/[\w-]+\/[\w-]+\/?$/.test(url.pathname))
    item.scUrl = `https://soundcloud.com${url.pathname}`
  }
  return item
}

function dislike(row) {
  if (row.scope === 'artist') return { scope: 'artist', artist: text(row.artist), ...timestamp(row) }
  if (row.scope === 'lang') return { scope: 'lang', lang: text(row.lang), ...timestamp(row) }
  check(!row.scope || row.scope === 'track')
  return song(row)
}

// No await between reads: other Hub request handlers cannot mutate these stores mid-snapshot.
export function snapshotHub(dir, catalog, playlistFile) {
  const events = snapshotTasteEvents(createListenStore(join(dir, 'listen.json')).snapshot())
  const history = readList(join(dir, 'history.json'), 200).map(historyItem)
  const searches = readList(join(dir, 'searches.json'), 20).map(text)
  const dislikes = readList(join(dir, 'dislikes.json'), 500).map(dislike)
  const playlists = readList(playlistFile, 10000, 'playlists').map(pl => snapshotPlaylist(pl, catalog))
  check(new Set(playlists.map(pl => pl.id)).size === playlists.length)
  return { events, history, searches, dislikes, playlists }
}

function reference(id) {
  check(typeof id === 'string' && /^[\w-]{1,128}$/.test(id))
  return id
}

// Maps come from the destination's verified matches, never from the archive.
export function prepareHubRestore(hub, catalog, songs, lists) {
  const offline = hub.libraryUnavailable === true
  if (offline) {
    check(!('localLikes' in hub) && !('localSongs' in hub) && songs.size <= 200000)
    // Only same-device identity matches from the current library can be retained.
    for (const [from, to] of songs) check(reference(from) === to)
    hub = { ...hub, localSongs: Array.from(songs.keys(), id => ({ id })), localLikes: [] }
  }
  for (const [field, limit] of [['history', 200], ['dislikes', 500], ['searches', 20],
    ['playlists', 10000], ['localSongs', 200000], ['localLikes', 200000]]) {
    check(Array.isArray(hub[field]) && hub[field].length <= limit)
  }
  const events = snapshotTasteEvents(hub.events)
  const searches = hub.searches.map(text)
  const dislikes = hub.dislikes.map(dislike)
  const sourceIds = new Set(hub.localSongs.map(row => reference(row.id)))
  check(sourceIds.size === hub.localSongs.length)
  function local(id) {
    check(sourceIds.has(id))
    return reference(songs.get(id))
  }
  check(new Set([...sourceIds].map(local)).size === sourceIds.size)
  const localLikes = hub.localLikes.map(local)
  check(new Set(localLikes).size === localLikes.length)
  const history = hub.history.map(row => {
    const item = historyItem(row)
    if (item.songId) {
      // Unavailable local history stays visible but must not point at another file.
      if (sourceIds.has(item.songId)) item.songId = local(item.songId)
      else delete item.songId
    }
    return item
  })
  const localPlaylists = []
  const playlists = hub.playlists.map(raw => {
    check(Array.isArray(raw.tracks))
    const pl = snapshotPlaylist(raw)
    pl.id = reference(lists.get(pl.id))
    const matches = matchCatalogTracks(raw.tracks, catalog)
    check(new Set(matches.values()).size === pl.tracks.length)
    for (const track of pl.tracks) track.id = matches.get(`cat:${track.id}`).slice(4)
    if (offline) {
      check(pl.id === raw.id && !('localIds' in raw))
      for (const key of pl.order ?? []) if (key.startsWith('s:')) matches.set(key, `s:${local(key.slice(2))}`)
    } else if (raw.localIds !== undefined) {
      check(Array.isArray(raw.localIds))
      const localIds = raw.localIds.map(local)
      raw.localIds.forEach((id, i) => matches.set(`s:${id}`, `s:${localIds[i]}`))
      localPlaylists.push({ id: pl.id, name: pl.name, localIds })
    }
    if (pl.order) pl.order = resolveOrder(pl.order, matches)
    return pl
  })
  check(new Set(playlists.map(pl => pl.id)).size === playlists.length)
  if (offline) return { events, searches, dislikes, history, playlists }
  return { events, searches, dislikes, history, playlists, localLikes, localPlaylists }
}
