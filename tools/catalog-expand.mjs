#!/usr/bin/env node
// Досев каталога по слабым жанрам: добавляет в data/catalog.db узнаваемые
// треки артистов-опор (Miles Davis, Metallica, Bob Marley…) с каноническим
// стилевым тегом. Векторы считаются следом: node tools/catalog-embed.mjs.
//
//   node tools/catalog-expand.mjs --genres jazz,classical,metal --per-genre 8

import { pathToFileURL } from 'node:url'
import { openCatalog, upsertTrack, countTracks, findByKey } from './catalog.mjs'
import { styleAnchors } from './genre-styles.mjs'
import { artistMatches } from './grow-sources.mjs'

const UA = 'MangoMusic/1.0 (+local personal music app)'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export const WEAK_GENRES = [
  'jazz', 'classical', 'metal', 'reggae', 'blues', 'latin', 'funk', 'gospel',
  'k-pop', 'j-pop', 'punk rock', 'nu metal', 'russian rap',
]

function toRow(t) {
  return {
    deezer_id: 'it:' + t.trackId,
    artist: t.artistName,
    title: t.trackName,
    album: t.collectionName || null,
    preview_url: t.previewUrl,
    cover_url: t.artworkUrl100 ? t.artworkUrl100.replace('100x100bb', '600x600bb') : null,
    genre: t.primaryGenreName || null,
    tag: null,
    popularity: 0,
    duration: Number(t.trackTimeMillis) / 1000,
  }
}

async function searchItunes(q, limit, fetchImpl = fetch) {
  const url = 'https://itunes.apple.com/search?term=' + encodeURIComponent(q) + '&entity=song&limit=' + limit + '&country=US'
  for (let i = 0; i < 3; i += 1) {
    try {
      const r = await fetchImpl(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) })
      if (!r.ok) throw new Error('HTTP ' + r.status)
      return (await r.json()).results || []
    } catch {
      await sleep(500 * (i + 1))
    }
  }
  return []
}

export async function expandGenres(db, { genres = WEAK_GENRES, perGenre = 8, perAnchor = 2, pauseMs = 300, fetchImpl = fetch, log = () => {} } = {}) {
  const added = []
  const skipped = []
  for (const genreTag of genres) {
    const anchors = styleAnchors(genreTag)
    if (!anchors.length) { log('нет опор для ' + genreTag); continue }
    let got = 0
    for (const anchor of anchors) {
      if (got >= perGenre) break
      const list = await searchItunes(anchor, 10, fetchImpl)
      let fromAnchor = 0
      for (const t of list) {
        if (fromAnchor >= perAnchor || got >= perGenre) break
        if (!t || !t.trackName || !t.artistName || !t.previewUrl) continue
        const dur = Number(t.trackTimeMillis) / 1000
        if (!(dur >= 45)) continue
        if (!artistMatches(anchor, t.artistName)) continue
        if (findByKey(db, t.artistName, t.trackName)) { skipped.push([genreTag, t.artistName, t.trackName]); continue }
        const row = { ...toRow(t), tag: genreTag }
        const { id, inserted } = upsertTrack(db, row)
        if (inserted) {
          added.push({ id, tag: genreTag, artist: row.artist, title: row.title })
          got += 1
          fromAnchor += 1
        }
      }
      if (pauseMs) await sleep(pauseMs)
    }
    log(genreTag + ': +' + got)
  }
  return { added, skipped }
}

async function main() {
  const args = process.argv.slice(2)
  const arg = (name, fallback) => {
    const i = args.indexOf('--' + name)
    return i >= 0 && args[i + 1] ? args[i + 1] : fallback
  }
  const dbPath = arg('db', 'data/catalog.db')
  const genres = arg('genres', WEAK_GENRES.join(',')).split(',').map((s) => s.trim()).filter(Boolean)
  const perGenre = Number(arg('per-genre', 8))
  const perAnchor = Number(arg('per-anchor', 2))
  const db = openCatalog(dbPath)
  const before = countTracks(db)
  console.log('каталог:', dbPath, 'треков:', before)
  const res = await expandGenres(db, { genres, perGenre, perAnchor, log: console.log })
  console.log('итог: +' + res.added.length + ', всего ' + countTracks(db))
  db.close()
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error('expand failed:', e.message); process.exit(1) })
}
