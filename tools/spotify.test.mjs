import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  SPOTIFY_CAPABILITIES,
  SpotifyError,
  parseSpotifyUrl,
  parseSpotifyEmbed,
  fetchSpotifyEmbed,
  fetchSpotifyOembed,
  fetchSpotifyPlaylist,
  selectSpotifyTracks,
  parseSpotifyApiPlaylist,
  parseSpotifyApiSavedTracks,
  spotifyCatalogTrackId,
  toCatalogTracks,
  spotifyTrackQueries,
  resolveSpotifyFullSound,
} from './spotify.mjs'

// Все id — 22 base62-символа, как в настоящих ссылках Spotify.
const PLAYLIST_ID = '37i9dQZF1DXcBWIGoYBM5M'
const T1 = '3zOYmiNOuyDL0ClxJcEJ0T'
const T2 = '2sFepQNyl1WjpROruP8bJ0'
const T3 = '4cOdK2wGLETKBW3PvgPWqT'

function embedHtml(entity, extra = {}) {
  const pageProps = entity === null
    ? { ...extra }
    : { state: { data: { entity } }, ...extra }
  const html = `<!DOCTYPE html><html><head><title>Spotify</title></head><body>` +
    `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps } })}</script>` +
    `</body></html>`
  return html
}

// Компактный аналог реального embed (архивный снимок Today's Top Hits):
// у одного трека есть 30-сек audioPreview, у второго превью нет, третий
// неиграбелен в регионе, четвёртый — локальный файл (должен попасть в missing).
function playlistEntity() {
  return {
    type: 'playlist',
    name: "Today's Top Hits",
    uri: `spotify:playlist:${PLAYLIST_ID}`,
    id: PLAYLIST_ID,
    title: "Today's Top Hits",
    subtitle: 'Spotify',
    coverArt: { sources: [{ height: null, width: null, url: 'https://i.scdn.co/image/playlist-cover' }] },
    trackList: [
      {
        uri: `spotify:track:${T1}`, title: 'Stop The Wedding!', subtitle: 'Ashe', isExplicit: false,
        duration: 198840, isPlayable: true, entityType: 'track',
        audioPreview: { format: 'MP3_96', url: 'https://p.scdn.co/mp3-preview/a' },
      },
      {
        uri: `spotify:track:${T2}`, title: 'Housewife', subtitle: 'Tate McRae', isExplicit: true,
        duration: 208810, isPlayable: true, entityType: 'track', audioPreview: null,
      },
      {
        uri: `spotify:track:${T3}`, title: 'The End Of The World', subtitle: 'SIENNA SPIRO', isExplicit: false,
        duration: 170880, isPlayable: false, entityType: 'track', audioPreview: null,
      },
      {
        uri: 'spotify:local:artist:album:title:123', title: 'Local File', subtitle: 'Someone',
        duration: 1000, isPlayable: true, audioPreview: null,
      },
    ],
  }
}

function jsonResponse(data, status = 200) {
  return { status, ok: status >= 200 && status < 300, json: async () => data, text: async () => JSON.stringify(data) }
}

function htmlResponse(html, status = 200) {
  return { status, ok: status >= 200 && status < 300, text: async () => html, json: async () => ({}) }
}

function errorOf(fn) {
  try { fn() } catch (e) { return e }
  throw new Error('ожидалась ошибка')
}

test('capabilities: полного звука нет, превью частичное, лайки требуют OAuth', () => {
  assert.deepEqual(SPOTIFY_CAPABILITIES, {
    fullAudio: false,
    previewAudio: 'partial',
    publicPlaylist: 'embed',
    likes: 'oauth-required',
    webApi: 'token-required',
    anonymousToken: false,
  })
  assert.equal(Object.isFrozen(SPOTIFY_CAPABILITIES), true)
})

test('parseSpotifyUrl: ссылки, intl/embed, URI, legacy user-playlist и голый id', () => {
  const want = { kind: 'playlist', id: PLAYLIST_ID, uri: `spotify:playlist:${PLAYLIST_ID}`, url: `https://open.spotify.com/playlist/${PLAYLIST_ID}`, embedUrl: `https://open.spotify.com/embed/playlist/${PLAYLIST_ID}` }
  for (const input of [
    `https://open.spotify.com/playlist/${PLAYLIST_ID}?si=abc123`,
    `https://open.spotify.com/playlist/${PLAYLIST_ID}/`,
    `https://open.spotify.com/intl-ru/playlist/${PLAYLIST_ID}?si=x`,
    `https://open.spotify.com/embed/playlist/${PLAYLIST_ID}?utm_source=generator`,
    `open.spotify.com/playlist/${PLAYLIST_ID}`,
    `spotify:playlist:${PLAYLIST_ID}`,
    `spotify:user:alice:playlist:${PLAYLIST_ID}`,
    `  ${PLAYLIST_ID}  `,
  ]) {
    const got = parseSpotifyUrl(input)
    assert.equal(got.kind, want.kind, input)
    assert.equal(got.id, want.id, input)
    assert.equal(got.uri, want.uri, input)
    assert.equal(got.url, want.url, input)
    assert.equal(got.embedUrl, want.embedUrl, input)
  }
  const track = parseSpotifyUrl(`https://open.spotify.com/embed/track/${T1}?utm_source=generator`)
  assert.equal(track.kind, 'track')
  assert.equal(track.id, T1)
  assert.equal(parseSpotifyUrl(T1, { defaultKind: 'track' }).kind, 'track')
  assert.equal(parseSpotifyUrl(`https://open.spotify.com/album/${T2}`).kind, 'album')
  assert.equal(parseSpotifyUrl(`spotify:artist:${T3}`).kind, 'artist')
})

test('parseSpotifyUrl: чужие хосты, неверные id и неподдерживаемые типы отклоняются', () => {
  const bad = [
    '', '   ', 'not a url',
    `https://open.spotify.com.evil.example/playlist/${PLAYLIST_ID}`,
    `https://open.spotify.com/playlist/${PLAYLIST_ID.slice(0, 21)}`,
    `https://open.spotify.com/playlist/${PLAYLIST_ID}x`,
    `https://open.spotify.com/user/alice`,
    `https://open.spotify.com/show/${PLAYLIST_ID}`,
    `spotify:episode:${PLAYLIST_ID}`,
    `spotify:playlist:bad`,
  ]
  for (const input of bad) {
    const e = errorOf(() => parseSpotifyUrl(input))
    assert.equal(e instanceof SpotifyError, true, input)
    assert.equal(e.code, 'bad-url', input)
  }
})

test('parseSpotifyEmbed: плейлист, порядок, длительности, превью, missing и флаги', () => {
  const url = `https://open.spotify.com/playlist/${PLAYLIST_ID}`
  const p = parseSpotifyEmbed(embedHtml(playlistEntity()), { url })
  assert.equal(p.kind, 'playlist')
  assert.equal(p.id, PLAYLIST_ID)
  assert.equal(p.sourceId, `spotify:playlist:${PLAYLIST_ID}`)
  assert.equal(p.title, "Today's Top Hits")
  assert.equal(p.owner, 'Spotify')
  assert.equal(p.cover, 'https://i.scdn.co/image/playlist-cover')
  assert.equal(p.url, url)
  assert.equal(p.count, 3)
  assert.deepEqual(p.missing, [4])
  assert.deepEqual(p.tracks.map((t) => t.id), [T1, T2, T3])

  const [a, b, c] = p.tracks
  assert.equal(a.source, 'spotify')
  assert.equal(a.spotifyUri, `spotify:track:${T1}`)
  assert.equal(a.artist, 'Ashe')
  assert.equal(a.title, 'Stop The Wedding!')
  assert.equal(a.duration, 199)
  assert.equal(a.preview, 'https://p.scdn.co/mp3-preview/a')
  assert.equal(a.previewFormat, 'MP3_96')
  assert.equal(a.explicit, false)
  assert.equal(a.playable, true)
  assert.equal(a.cover, '')

  assert.equal(b.artist, 'Tate McRae')
  assert.equal(b.duration, 209)
  assert.equal(b.preview, '')
  assert.equal(b.explicit, true)
  assert.equal(b.playable, true)

  assert.equal(c.playable, false)
  assert.equal(c.preview, '')
  assert.equal(c.artist, 'SIENNA SPIRO')
  // локальный файл не попал в tracks, но его позиция видна в missing
  assert.equal(p.tracks.some((t) => t.title === 'Local File'), false)
})

test('parseSpotifyEmbed: geo-block 451, прочие статусы, битый/пустой ответ', () => {
  const geo = embedHtml(null, {
    status: 451,
    title: 'Sorry, that’s not currently available.',
    description: 'This content is not available in your country.',
  })
  const e = errorOf(() => parseSpotifyEmbed(geo))
  assert.equal(e instanceof SpotifyError, true)
  assert.equal(e.code, 'geo-blocked')
  assert.equal(e.status, 451)
  assert.match(e.message, /451/)

  const unavailable = errorOf(() => parseSpotifyEmbed(embedHtml(null, { status: 500 })))
  assert.equal(unavailable.code, 'unavailable')
  assert.equal(unavailable.status, 500)

  assert.equal(errorOf(() => parseSpotifyEmbed('<html>no script</html>')).code, 'bad-response')
  assert.equal(errorOf(() => parseSpotifyEmbed('<script id="__NEXT_DATA__">{broken</script>')).code, 'bad-response')
  assert.equal(errorOf(() => parseSpotifyEmbed(embedHtml({ type: 'playlist', id: PLAYLIST_ID, trackList: [] }))).code, 'empty')
})

test('parseSpotifyEmbed: embed трека и альбома, обложка-фолбэк, null в trackList', () => {
  const trackEntity = {
    type: 'track', id: T1, uri: `spotify:track:${T1}`, title: 'Stop The Wedding!', subtitle: 'Ashe',
    duration: 198840, isPlayable: true,
    audioPreview: { format: 'MP3_96', url: 'https://p.scdn.co/mp3-preview/a' },
    coverArt: { sources: [{ url: 'https://i.scdn.co/image/track-cover', width: 300 }] },
  }
  const single = parseSpotifyEmbed(embedHtml(trackEntity))
  assert.equal(single.kind, 'track')
  assert.equal(single.sourceId, `spotify:track:${T1}`)
  assert.equal(single.count, 1)
  assert.equal(single.tracks[0].id, T1)
  assert.equal(single.tracks[0].cover, 'https://i.scdn.co/image/track-cover')
  assert.equal(single.tracks[0].preview, 'https://p.scdn.co/mp3-preview/a')

  const album = {
    type: 'album', id: T2, title: 'Album', subtitle: 'Artist',
    coverArt: { sources: [{ url: 'https://i.scdn.co/image/album-cover' }] },
    trackList: [null, { uri: `spotify:track:${T1}`, title: 'One', subtitle: 'Artist', duration: 61000, isPlayable: true }],
  }
  const p = parseSpotifyEmbed(embedHtml(album))
  assert.equal(p.kind, 'album')
  assert.deepEqual(p.missing, [1])
  assert.equal(p.count, 1)
  assert.equal(p.tracks[0].duration, 61)
  assert.equal(p.tracks[0].cover, 'https://i.scdn.co/image/album-cover')
})

test('fetchSpotifyEmbed: URL, заголовки, успех и HTTP-ошибки', async () => {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url, init })
    return htmlResponse(embedHtml(playlistEntity()))
  }
  const p = await fetchSpotifyEmbed(`https://open.spotify.com/playlist/${PLAYLIST_ID}?si=abc`, { fetchImpl })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, `https://open.spotify.com/embed/playlist/${PLAYLIST_ID}`)
  assert.match(calls[0].init.headers['User-Agent'], /Mozilla\/5\.0/)
  assert.equal(calls[0].init.headers.Accept.includes('text/html'), true)
  assert.ok(calls[0].init.signal instanceof AbortSignal)
  assert.equal(p.sourceId, `spotify:playlist:${PLAYLIST_ID}`)
  assert.equal(p.embedUrl, `https://open.spotify.com/embed/playlist/${PLAYLIST_ID}`)

  const http451 = await fetchSpotifyEmbed(PLAYLIST_ID, {
    fetchImpl: async () => htmlResponse('', 451),
  }).catch((e) => e)
  assert.equal(http451.code, 'geo-blocked')
  assert.equal(http451.status, 451)

  const http500 = await fetchSpotifyEmbed(PLAYLIST_ID, {
    fetchImpl: async () => htmlResponse('', 500),
  }).catch((e) => e)
  assert.equal(http500.code, 'http-error')
  assert.equal(http500.status, 500)

  const network = await fetchSpotifyEmbed(PLAYLIST_ID, {
    fetchImpl: async () => { throw new Error('reset') },
  }).catch((e) => e)
  assert.equal(network.code, 'network')
})

test('fetchSpotifyOembed: только метаданные, канонический URL без si-параметров', async () => {
  const urls = []
  const fetchImpl = async (url) => {
    urls.push(url)
    return jsonResponse({
      title: "Today's Top Hits",
      thumbnail_url: 'https://i.scdn.co/image/cover',
      thumbnail_width: 300,
      thumbnail_height: 300,
      iframe_url: `https://open.spotify.com/embed/playlist/${PLAYLIST_ID}?utm_source=oembed`,
      provider_name: 'Spotify',
    })
  }
  const meta = await fetchSpotifyOembed(`https://open.spotify.com/playlist/${PLAYLIST_ID}?si=secret`, { fetchImpl })
  assert.equal(urls.length, 1)
  assert.equal(urls[0], `https://open.spotify.com/oembed?url=${encodeURIComponent(`https://open.spotify.com/playlist/${PLAYLIST_ID}`)}`)
  assert.deepEqual(meta, {
    title: "Today's Top Hits",
    cover: 'https://i.scdn.co/image/cover',
    width: 300,
    height: 300,
    embedUrl: `https://open.spotify.com/embed/playlist/${PLAYLIST_ID}?utm_source=oembed`,
    provider: 'Spotify',
    url: `https://open.spotify.com/playlist/${PLAYLIST_ID}`,
  })
  assert.equal('tracks' in meta, false)
})

test('fetchSpotifyPlaylist: успех через embed; geo-block отдаёт code=geo-blocked с meta из oEmbed', async () => {
  const embedCalls = []
  const okFetch = async (url) => {
    embedCalls.push(url)
    if (url.startsWith('https://open.spotify.com/embed/')) return htmlResponse(embedHtml(playlistEntity()))
    throw new Error('oembed не должен вызываться: ' + url)
  }
  const ok = await fetchSpotifyPlaylist(PLAYLIST_ID, { fetchImpl: okFetch })
  assert.equal(ok.count, 3)
  assert.equal(embedCalls.length, 1)

  const calls = []
  const geoFetch = async (url) => {
    calls.push(url)
    if (url.startsWith('https://open.spotify.com/embed/')) {
      return htmlResponse(embedHtml(null, {
        status: 451, title: 'Sorry, that’s not currently available.',
        description: 'This content is not available in your country.',
      }))
    }
    if (url.startsWith('https://open.spotify.com/oembed?')) {
      return jsonResponse({
        title: "Today's Top Hits", thumbnail_url: 'https://i.scdn.co/image/cover',
        thumbnail_width: 300, thumbnail_height: 300,
        iframe_url: `https://open.spotify.com/embed/playlist/${PLAYLIST_ID}?utm_source=oembed`,
        provider_name: 'Spotify',
      })
    }
    throw new Error('unexpected ' + url)
  }
  const e = await fetchSpotifyPlaylist(PLAYLIST_ID, { fetchImpl: geoFetch }).catch((err) => err)
  assert.equal(e instanceof SpotifyError, true)
  assert.equal(e.code, 'geo-blocked')
  assert.equal(e.status, 451)
  assert.equal(e.meta.title, "Today's Top Hits")
  assert.equal(e.meta.cover, 'https://i.scdn.co/image/cover')
  assert.equal(calls.filter((u) => u.includes('/oembed?')).length, 1)
  assert.equal('tracks' in e.meta, false)

  // oEmbed тоже упал — исходная geo-block ошибка остаётся, meta нет
  const e2 = await fetchSpotifyPlaylist(PLAYLIST_ID, {
    fetchImpl: async (url) => url.includes('/oembed?') ? jsonResponse({}, 500) : htmlResponse('', 451),
  }).catch((err) => err)
  assert.equal(e2.code, 'geo-blocked')
  assert.equal(e2.status, 451)
  assert.equal(e2.meta, undefined)

  // oembedFallback=false — без второго запроса
  let n = 0
  const e3 = await fetchSpotifyPlaylist(PLAYLIST_ID, {
    oembedFallback: false,
    fetchImpl: async () => { n++; return htmlResponse('', 451) },
  }).catch((err) => err)
  assert.equal(e3.code, 'geo-blocked')
  assert.equal(n, 1)

  // ссылка на трек не принимается как плейлист
  const e4 = await fetchSpotifyPlaylist(`https://open.spotify.com/track/${T1}`, {
    fetchImpl: async () => { throw new Error('fetch не должен вызываться') },
  }).catch((err) => err)
  assert.equal(e4.code, 'bad-url')
})

test('selectSpotifyTracks: limit/trackIds/sourceId и пропуски сохраняют порядок', () => {
  const p = parseSpotifyEmbed(embedHtml(playlistEntity()))
  assert.equal(p.count, 3)
  assert.deepEqual(p.missing, [4])

  const all = selectSpotifyTracks(p, { mode: 'download', limit: 4, sourceId: p.sourceId, trackIds: [T1, T2, T3, null] })
  assert.equal(all.count, 3)
  assert.deepEqual(all.tracks.map((t) => t.id), [T1, T2, T3])

  const first2 = selectSpotifyTracks(p, { mode: 'download', limit: 2, sourceId: p.sourceId, trackIds: [T1, T2] })
  assert.equal(first2.count, 2)
  assert.deepEqual(first2.tracks.map((t) => t.id), [T1, T2])
  assert.equal(first2.tracks[2], undefined)

  assert.equal(selectSpotifyTracks(p, { limit: 0 }).count, 3)
  assert.equal(selectSpotifyTracks(p, {}).count, 3)

  for (const limit of [0, -1, 1.5, 5, '2', null]) {
    assert.throws(() => selectSpotifyTracks(p, { mode: 'download', limit, sourceId: p.sourceId, trackIds: [T1, T2] }))
  }
  assert.throws(() => selectSpotifyTracks(p, { mode: 'download', limit: 2, sourceId: p.sourceId, trackIds: [T2, T1] }), /изменился/)
  assert.throws(() => selectSpotifyTracks(p, { mode: 'download', limit: 4, sourceId: p.sourceId, trackIds: [T1, T2, T3, T3] }), /изменился/)
  assert.throws(() => selectSpotifyTracks(p, { mode: 'download', limit: 2, sourceId: 'spotify:playlist:other', trackIds: [T1, T2] }), /изменился/)
})

test('parseSpotifyApiPlaylist: документированная схема Web API, сортировка обложек, missing/omitted', () => {
  const payload = {
    id: PLAYLIST_ID,
    name: 'API Playlist',
    owner: { display_name: 'Alice' },
    images: [
      { url: 'https://i.scdn.co/image/small', width: 64, height: 64 },
      { url: 'https://i.scdn.co/image/big', width: 640, height: 640 },
    ],
    tracks: {
      total: 5,
      items: [
        {
          added_at: '2026-01-01T00:00:00Z',
          track: {
            id: T1, name: 'Stop The Wedding!', type: 'track', uri: `spotify:track:${T1}`,
            artists: [{ name: 'Ashe' }, { name: 'Guest' }],
            album: { name: 'Album', release_date: '2025-05-01', images: [{ url: 'https://i.scdn.co/image/album', width: 300, height: 300 }] },
            duration_ms: 198840, preview_url: 'https://p.scdn.co/mp3-preview/a', explicit: false,
          },
        },
        { added_at: '2026-01-01T00:00:00Z', track: null },
        { track: { id: null, name: 'Local', type: 'track', is_local: true, artists: [{ name: 'X' }] } },
        {
          track: {
            id: T2, name: 'Housewife', type: 'track', uri: `spotify:track:${T2}`,
            artists: [{ name: 'Tate McRae' }],
            album: { name: 'Album 2', release_date: '2024-01-01', images: [] },
            duration_ms: 208810, preview_url: null, explicit: true,
          },
        },
      ],
    },
  }
  const p = parseSpotifyApiPlaylist(payload)
  assert.equal(p.kind, 'playlist')
  assert.equal(p.id, PLAYLIST_ID)
  assert.equal(p.sourceId, `spotify:playlist:${PLAYLIST_ID}`)
  assert.equal(p.title, 'API Playlist')
  assert.equal(p.owner, 'Alice')
  assert.equal(p.cover, 'https://i.scdn.co/image/big')
  assert.equal(p.count, 2)
  assert.deepEqual(p.missing, [2, 3])
  assert.equal(p.omitted, 1)
  const [a, b] = p.tracks
  assert.equal(a.id, T1)
  assert.equal(a.artist, 'Ashe, Guest')
  assert.equal(a.album, 'Album')
  assert.equal(a.cover, 'https://i.scdn.co/image/album')
  assert.equal(a.duration, 199)
  assert.equal(a.year, 2025)
  assert.equal(a.preview, 'https://p.scdn.co/mp3-preview/a')
  assert.equal(a.explicit, false)
  assert.equal(a.source, 'spotify')
  assert.equal(b.id, T2)
  assert.equal(b.year, 2024)
  assert.equal(b.preview, '')
  assert.equal(b.explicit, true)
  assert.equal(b.playable, true)
  assert.equal(p.url, '')

  assert.equal(errorOf(() => parseSpotifyApiPlaylist(null)).code, 'bad-response')
  assert.equal(errorOf(() => parseSpotifyApiPlaylist({ tracks: { items: [] } })).code, 'empty')
})

test('parseSpotifyApiSavedTracks: лайки из /v1/me/tracks (требуют OAuth), эпизоды и local пропускаются', () => {
  const payload = {
    total: 6,
    items: [
      {
        added_at: '2026-01-01T00:00:00Z',
        track: {
          id: T1, name: 'Stop The Wedding!', type: 'track', uri: `spotify:track:${T1}`,
          artists: [{ name: 'Ashe' }],
          album: { name: 'Album', release_date: '2025-05-01', images: [{ url: 'https://i.scdn.co/image/album', width: 300 }] },
          duration_ms: 198840, preview_url: 'https://p.scdn.co/mp3-preview/a', explicit: false,
        },
      },
      { track: { id: null, name: 'Local', type: 'track', is_local: true, artists: [{ name: 'X' }] } },
      { track: { id: T2, name: 'Some Podcast', type: 'episode', show: { name: 'Show' } } },
      {
        track: {
          id: T3, name: 'The End', type: 'track', uri: `spotify:track:${T3}`,
          artists: [{ name: 'SIENNA SPIRO' }],
          album: { name: 'Album 3', release_date: '2023-01-01', images: [] },
          duration_ms: 170880, preview_url: null, explicit: false,
        },
      },
    ],
  }
  const p = parseSpotifyApiSavedTracks(payload)
  assert.equal(p.kind, 'liked')
  assert.equal(p.sourceId, 'spotify:liked')
  assert.equal(p.title, 'Spotify: Мне нравится')
  assert.equal(p.url, 'https://open.spotify.com/collection/tracks')
  assert.equal(p.count, 2)
  assert.deepEqual(p.missing, [2, 3])
  assert.equal(p.omitted, 2)
  assert.deepEqual(p.tracks.map((t) => t.id), [T1, T3])
  assert.equal(p.tracks[0].artist, 'Ashe')
  assert.equal(p.tracks[0].duration, 199)
  assert.equal(errorOf(() => parseSpotifyApiSavedTracks({ items: [] })).code, 'empty')
})

test('toCatalogTracks / spotifyCatalogTrackId: id с префиксом spotify: и поля Mango', () => {
  const p = parseSpotifyEmbed(embedHtml(playlistEntity()))
  const cat = toCatalogTracks(p.tracks)
  assert.equal(cat.length, 3)
  assert.equal(cat[0].id, `spotify:${T1}`)
  assert.equal(cat[0].source, 'spotify')
  assert.equal(cat[0].artist, 'Ashe')
  assert.equal(cat[0].title, 'Stop The Wedding!')
  assert.equal(cat[0].duration, 199)
  assert.equal(cat[0].preview, 'https://p.scdn.co/mp3-preview/a')
  assert.equal(cat[1].preview, '')
  assert.equal(spotifyCatalogTrackId(T1), `spotify:${T1}`)
  assert.equal(spotifyCatalogTrackId(`spotify:${T1}`), `spotify:${T1}`)
  assert.equal(spotifyCatalogTrackId({ id: T2 }), `spotify:${T2}`)
  assert.equal(spotifyCatalogTrackId(''), '')
  assert.deepEqual(toCatalogTracks([null, { id: '', title: 'no id' }]), [])
})

test('spotifyTrackQueries: «artist title» и варианты для поиска полного звука', () => {
  assert.deepEqual(spotifyTrackQueries({ artist: 'Ashe', title: 'Stop The Wedding!' }), [
    'Ashe Stop The Wedding!',
    'Ashe - Stop The Wedding!',
  ])
  assert.deepEqual(spotifyTrackQueries({ artist: 'Ashe, Guest', title: 'Song (feat. Bob)' }), [
    'Ashe, Guest Song (feat. Bob)',
    'Ashe, Guest - Song (feat. Bob)',
    'Ashe, Guest Song',
    'Ashe Song',
  ])
  assert.deepEqual(spotifyTrackQueries({ artist: '', title: 'Lonely Title' }), ['Lonely Title'])
  assert.deepEqual(spotifyTrackQueries({ artist: 'X', title: '' }), [])
})

test('resolveSpotifyFullSound: поиск по очереди запросов, ошибки не роняют остальные, порядок сохранён', async () => {
  const tracks = [
    { id: T1, artist: 'Ashe', title: 'Stop The Wedding!' },
    { id: T2, artist: 'Tate McRae', title: 'Housewife' },
    { id: T3, artist: 'SIENNA SPIRO', title: 'The End' },
  ]
  const seen = []
  const search = async (q, track) => {
    seen.push(`${track.id}:${q}`)
    if (track.id === T1) return q.includes(' - ') ? [{ id: 'sc:1', source: 'soundcloud', q }] : []
    if (track.id === T2) return [{ id: 'yt:2', source: 'youtube', q }]
    if (track.id === T3) throw new Error('network down')
    return []
  }
  const match = (candidates, track) => candidates.find((c) => c && c.id) || null
  const result = await resolveSpotifyFullSound(tracks, { search, match, concurrency: 2 })
  assert.equal(result.length, 3)
  assert.deepEqual(result.map((t) => t.id), [T1, T2, T3])
  assert.equal(result[0].full.id, 'sc:1')
  assert.equal(result[0].fullQuery, 'Ashe - Stop The Wedding!')
  assert.deepEqual(result[0].queries, ['Ashe Stop The Wedding!', 'Ashe - Stop The Wedding!'])
  assert.equal(result[1].full.id, 'yt:2')
  assert.equal(result[1].fullQuery, 'Tate McRae Housewife')
  assert.equal(result[2].full, null)
  assert.equal(result[2].fullQuery, '')
  assert.equal(result[2].queries.length, 2)
  assert.equal(seen.some((s) => s.startsWith(`${T1}:`)), true)
  assert.equal(seen.some((s) => s.startsWith(`${T3}:`)), true)

  // без match берётся первый кандидат
  const plain = await resolveSpotifyFullSound([tracks[1]], { search })
  assert.equal(plain[0].full.id, 'yt:2')

  // пустой список и отсутствие search
  assert.deepEqual(await resolveSpotifyFullSound([], { search }), [])
  const e = await resolveSpotifyFullSound([tracks[1]], {}).catch((err) => err)
  assert.equal(e.code, 'bad-argument')
})
