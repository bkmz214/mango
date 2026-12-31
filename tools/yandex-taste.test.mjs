import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  buildYandexTasteEvents,
  emptyYandexTaste,
  fetchYandexTaste,
  parseAlbumDetails,
  parseDislikedArtists,
  parseLikedAlbumRefs,
  parseLikedArtists,
  parseYandexHistory,
  readYandexTaste,
  writeYandexTaste,
  yandexHistoryMissingIds,
  yandexTasteStats,
} from './yandex-taste.mjs'

const DAY = 24 * 60 * 60 * 1000
const DIRTY = (v) => String(v || '').replace(/\s+/g, ' ').trim()

function model(over = {}) {
  return {
    id: '111',
    title: 'Song',
    version: '',
    artists: [{ name: 'Artist A' }],
    albums: [{ title: 'Album' }],
    durationMs: 183000,
    available: true,
    ...over,
  }
}

test('история: fullModel, UUID и разрешённые старые записи; служебные типы и дубли отбрасываются', () => {
  const uuid = '21ecd119-3db9-4feb-975d-ad051ab45128'
  const payload = {
    result: {
      historyTabs: [
        {
          date: '2026-12-12',
          items: [
            {
              context: { type: 'album' },
              tracks: [
                { type: 'track', data: { fullModel: model({ title: 'Song', version: 'Slowed', artists: [{ name: ' Artist  A ' }, { name: 'B' }], durationMs: 183400 }) } },
                { type: 'track', data: { fullModel: model({ id: '222', title: 'Already (Remix)', version: 'Remix' }) } },
                { type: 'track', data: { itemId: { trackId: uuid } } },
                { type: 'track', data: { itemId: { trackId: 'lost' } } },
                { type: 'track', data: { fullModel: model({ id: 'dup', title: 'Dup' }) } },
                { type: 'track', data: { fullModel: model({ id: 'dup', title: 'Dup' }) } },
                { type: 'audiobook', data: { fullModel: model({ id: 'book', title: 'Book' }) } },
                { type: 'track', data: { fullModel: model({ id: 'hidden', title: 'Hidden', available: false }) } },
              ],
            },
          ],
        },
        {
          date: '2026-12-10',
          items: [{ tracks: [{ type: 'track', data: { fullModel: model({ id: '111', title: 'Song', version: 'Slowed' }) } }] }],
        },
      ],
    },
  }
  const missing = yandexHistoryMissingIds(payload)
  assert.deepEqual(missing, [uuid, 'lost'])
  const resolved = new Map([[uuid, model({ id: uuid, title: 'Resolved', artists: [{ name: 'Res' }] })]])
  const rows = parseYandexHistory(payload, resolved)
  assert.deepEqual(rows.map((r) => r.title), ['Song (Slowed)', 'Already (Remix)', 'Resolved', 'Dup', 'Hidden', 'Song (Slowed)'])
  const first = rows[0]
  assert.equal(first.artist, 'Artist A, B')
  assert.equal(first.album, 'Album')
  assert.equal(first.duration, 183)
  assert.equal(first.date, '2026-12-12')
  assert.equal(first.ts, Date.UTC(2026, 11, 12, 12))
  assert.equal(first.context, 'album')
  assert.equal(first.available, true)
  assert.equal(rows.find((r) => r.title === 'Resolved').id, uuid)
  assert.equal(rows.find((r) => r.title === 'Hidden').available, false)
  // Один и тот же трек в разные даты — разные записи истории.
  assert.equal(rows.filter((r) => r.id === '111').length, 2)
  // Без resolved-модели старые записи просто выпадают.
  assert.equal(parseYandexHistory(payload).some((r) => r.title === 'Resolved'), false)
})

test('любимые артисты, ссылки на альбомы, дизлайки: нормализация и дедупликация', () => {
  const artists = parseLikedArtists({ result: { artists: [
    { id: 1, name: ' ShadowReiker ', genres: ['electronics', ' '] },
    { id: 2, name: 'shadowreiker' },
    { id: 3, name: '' },
    { id: 4, name: 'Yxnti Sensei' },
  ] } })
  assert.deepEqual(artists, [
    { id: '1', name: 'ShadowReiker', genres: ['electronics'] },
    { id: '4', name: 'Yxnti Sensei', genres: [] },
  ])
  assert.deepEqual(parseLikedAlbumRefs({ result: { albums: [{ id: 10, timestamp: 1700000000 }, { title: 'no id' }, { id: '20' }] } }), [
    { id: '10', timestamp: 1700000000 },
    { id: '20', timestamp: 0 },
  ])
  assert.deepEqual(parseDislikedArtists({ result: { artists: [{ id: 5, name: 'Nope' }, { id: 6, name: ' nope ' }] } }), [{ id: '5', name: 'Nope' }])
  assert.deepEqual(parseDislikedArtists({ result: [] }), [])
})

test('альбом: тома разворачиваются, артисты и длительность сохраняются', () => {
  const explicit = parseAlbumDetails('a1', { result: {
    id: 1, title: ' BOLOTO ', year: 2025, genre: 'electronic', artists: [{ name: 'Skurt' }, { name: 'bratishkin' }],
    volumes: [[
      { id: 1, title: 'Track 1', artists: [{ name: 'Skurt' }], durationMs: 120000 },
      { id: 2, title: 'Track 2', version: 'Speed Up', artists: [{ name: 'bratishkin' }], durationMs: 99000 },
    ], [
      { id: 1, title: 'Track 1', artists: [{ name: 'Skurt' }], durationMs: 120000 },
      { id: 3, title: 'Track 3', artists: [{ name: 'Skurt' }], durationMs: 121000 },
    ]],
  } })
  assert.equal(explicit.id, 'a1')
  assert.equal(explicit.title, 'BOLOTO')
  assert.deepEqual(explicit.artists, ['Skurt', 'bratishkin'])
  assert.deepEqual(explicit.tracks.map((t) => t.title), ['Track 1', 'Track 2 (Speed Up)', 'Track 3'])
  assert.equal(explicit.tracks[0].duration, 120)
  assert.equal(explicit.tracks[0].album, 'BOLOTO')

  // Сборник без своих артистов: берём до трёх самых частых артистов треков.
  const compilation = parseAlbumDetails('a2', { result: {
    id: 2, title: 'Comp', artists: [],
    volumes: [[
      { id: 11, title: 'One', artists: [{ name: 'Alpha' }] },
      { id: 12, title: 'Two', artists: [{ name: 'Alpha, Beta' }] },
      { id: 13, title: 'Three', artists: [{ name: 'Beta' }] },
      { id: 14, title: 'Four', artists: [{ name: 'Gamma' }] },
      { id: 15, title: 'Five', artists: [{ name: 'Delta' }] },
    ]],
  } })
  assert.deepEqual(compilation.artists, ['Alpha', 'Beta', 'Gamma'])
})

test('события: история — finish×0.4, артист — like×0.75, альбом — суммарно 1.0, дизлайк — dislike×1', () => {
  const now = Date.UTC(2027, 0, 10, 12)
  const fetchedAt = now - 2 * DAY
  const historyTs = Date.UTC(2026, 11, 12, 12)
  const albumTs = Math.floor((now - 5 * DAY) / 1000)
  const state = {
    v: 1, fetchedAt,
    history: [
      { id: '123', artist: 'Hist', title: 'Numeric', ts: historyTs, available: true },
      { id: '21ecd119-3db9-4feb-975d-ad051ab45128', artist: 'Hist', title: 'Uuid', ts: historyTs + 1000, available: true },
    ],
    likedArtists: [{ id: '25239073', name: 'ShadowReiker' }],
    likedAlbums: [
      { id: 'comp', title: 'Comp', artists: ['сборник'], timestamp: 0, tracks: [
        { id: '1', artist: 'Alpha', title: 'A1' }, { id: '2', artist: 'Alpha', title: 'A2' },
        { id: '3', artist: 'Beta', title: 'B1' }, { id: '4', artist: 'Gamma', title: 'G1' },
      ] },
      { id: 'boloto', title: 'BOLOTO', artists: ['Skurt', 'bratishkin'], timestamp: albumTs, tracks: [] },
    ],
    dislikedArtists: [{ id: '99', name: 'Nope' }],
  }
  const events = buildYandexTasteEvents(state, { now })
  const by = (type, artist, albumLike) => events.find((e) => e.type === type && e.artist === artist && (albumLike === undefined || e.albumLike === albumLike))

  const h = by('finish', 'Hist')
  assert.equal(h.weightScale, 0.4)
  assert.equal(h.ts, historyTs)
  assert.equal(h.ymId, '123')
  assert.equal(h.imported, 'yandex')
  assert.equal(h.key, DIRTY('hist|numeric').toLowerCase())
  const uuidEvent = events.find((e) => e.type === 'finish' && e.title === 'Uuid')
  assert.equal('ymId' in uuidEvent, false)

  const liked = by('like', 'ShadowReiker')
  assert.equal(liked.scope, 'artist')
  assert.equal(liked.title, '')
  assert.equal(liked.weightScale, 0.75)
  assert.equal(liked.ts, fetchedAt - 60 * 60 * 1000)
  assert.equal(liked.imported, 'yandex')

  // Сборник: три артиста из треков, суммарный вес 2 * weightScale * 3 = 1.0.
  assert.equal(by('like', 'Alpha').albumLike, 'comp')
  assert.equal(by('like', 'Delta'), undefined)
  const compEvents = events.filter((e) => e.albumLike === 'comp')
  assert.deepEqual(compEvents.map((e) => e.artist).sort(), ['Alpha', 'Beta', 'Gamma'])
  assert.ok(compEvents.every((e) => Math.abs(e.weightScale - 1 / 6) < 1e-12))
  assert.ok(compEvents.every((e) => e.ts === fetchedAt - 60 * 60 * 1000))
  assert.equal(compEvents.reduce((sum, e) => sum + e.weightScale * 2, 0), 1)

  // Альбом с явными артистами и датой лайка: вес 1.0 на двоих, время не позже якоря.
  const boloto = events.filter((e) => e.albumLike === 'boloto')
  assert.deepEqual(boloto.map((e) => e.artist).sort(), ['Skurt', 'bratishkin'])
  assert.ok(boloto.every((e) => e.weightScale === 0.25))
  assert.ok(boloto.every((e) => e.ts === albumTs * 1000))
  assert.equal(boloto.reduce((sum, e) => sum + e.weightScale * 2, 0), 1)

  const disliked = by('dislike', 'Nope')
  assert.equal(disliked.weightScale, 1)
  assert.equal(disliked.scope, 'artist')
  assert.equal(disliked.title, '')
  assert.equal(disliked.ts, fetchedAt - 60 * 60 * 1000)

  // События отсортированы по времени; веса не превышают допустимый clamp.
  for (let i = 1; i < events.length; i += 1) assert.ok(events[i].ts >= events[i - 1].ts)
  assert.ok(events.every((e) => e.weightScale >= 0 && e.weightScale <= 1))
})

test('хранилище: отсутствие файла — пусто, запись инвалидирует кэш чтения, битый JSON не роняет', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mango-ym-taste-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'yandex-taste.json')
  assert.deepEqual(readYandexTaste(file), emptyYandexTaste())
  const state = {
    fetchedAt: 1000, history: [{ id: '1', artist: 'A', title: 'B', ts: 500, date: '2026-12-12', available: true }],
    likedArtists: [{ id: '2', name: 'C' }], likedAlbums: [{ id: '3', title: 'D', artists: ['E'], tracks: [] }],
    likedAlbumsTotal: 3, dislikedArtists: [{ id: '4', name: 'F' }],
  }
  writeYandexTaste(state, file)
  const first = readYandexTaste(file)
  assert.equal(first.history.length, 1)
  assert.equal(first.likedAlbumsTotal, 3)
  assert.equal(readYandexTaste(file), first, 'повторное чтение отдаёт кэш по mtime/size')
  assert.deepEqual(yandexTasteStats(first), {
    fetchedAt: 1000, historyEntries: 1, historyTracks: 1, likedArtists: 1, likedAlbums: 3, dislikedArtists: 1,
  })
  writeYandexTaste(emptyYandexTaste(), file)
  assert.equal(readYandexTaste(file).history.length, 0)
  fs.writeFileSync(file, '{broken')
  assert.deepEqual(readYandexTaste(file), emptyYandexTaste())
})

function response(status, body) {
  return { status, ok: status >= 200 && status < 300, json: async () => body }
}

test('fetchYandexTaste: резолвит старые записи POST-ом, листает страницы, тянет альбомы и дизлайки', async () => {
  const calls = []
  const missingId = '21ecd119-3db9-4feb-975d-ad051ab45128'
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url)
    const route = u.pathname + u.search
    calls.push({ method: init.method || 'GET', route, body: init.body ? JSON.parse(init.body) : null, auth: init.headers?.Authorization })
    if (u.pathname === '/account/status') return response(200, { result: { account: { uid: 777 } } })
    if (u.pathname === '/music-history') {
      return response(200, { result: { historyTabs: [{ date: '2026-12-12', items: [{ tracks: [
        { type: 'track', data: { fullModel: model({ id: '500', title: 'Fresh' }) } },
        { type: 'track', data: { itemId: { trackId: missingId } } },
      ] }] }] } })
    }
    if (u.pathname === '/music-history/items') {
      return response(200, { result: { items: [{ type: 'track', data: { fullModel: model({ id: missingId, title: 'Old', artists: [{ name: 'Old Artist' }] }) } }] } })
    }
    if (u.pathname === '/users/777/likes/artists/page') {
      const page = Number(u.searchParams.get('page'))
      if (page === 0) return response(200, { result: { artists: [{ id: 'a', name: 'First' }], pager: { total: 2 } } })
      if (page === 1) return response(200, { result: { artists: [{ id: 'b', name: 'Second' }], pager: { total: 2 } } })
      throw Error('artists: лишняя страница ' + page)
    }
    if (u.pathname === '/users/777/likes/albums/page') {
      const page = Number(u.searchParams.get('page'))
      if (page === 0) return response(200, { result: { albums: [{ id: 'al1', timestamp: 1700000000 }, { id: 'al2', timestamp: 0 }], pager: { total: 2 } } })
      if (page === 1) return response(200, { result: { albums: [], pager: { total: 2 } } })
      throw Error('albums: лишняя страница ' + page)
    }
    if (u.pathname === '/albums/al1/with-tracks') {
      return response(200, { result: { id: 'al1', title: 'Album One', artists: [{ name: 'First' }], volumes: [[{ id: 1, title: 'T1', artists: [{ name: 'First' }], durationMs: 60000 }]] } })
    }
    if (u.pathname === '/users/777/dislikes/artists') return response(200, { result: { artists: [{ id: 'd', name: 'Disliked' }] } })
    throw Error('Unexpected route: ' + route)
  }
  const seen = []
  const state = await fetchYandexTaste({ token: 'fixture-token', fetchImpl, albumLimit: 1, onResponse: (res) => seen.push(res.status) })
  assert.equal(state.fetchedAt > 0, true)
  assert.deepEqual(state.history.map((h) => h.title), ['Fresh', 'Old'])
  assert.deepEqual(state.likedArtists.map((a) => a.name), ['First', 'Second'])
  assert.deepEqual(state.dislikedArtists.map((a) => a.name), ['Disliked'])
  assert.equal(state.likedAlbumsTotal, 2, 'всего лайкнутых альбомов в Яндексе')
  assert.equal(state.likedAlbums.length, 1, 'при лимите 1 детально тянется только первый альбом')
  assert.equal(state.likedAlbums[0].title, 'Album One')
  assert.equal(state.likedAlbums[0].timestamp, 1700000000)
  assert.ok(seen.length > 0 && seen.every((s) => s === 200))
  assert.ok(calls.every((c) => c.auth === 'OAuth fixture-token'))
  const post = calls.find((c) => c.route === '/music-history/items')
  assert.equal(post.method, 'POST')
  assert.deepEqual(post.body, { items: [{ type: 'track', data: { itemId: { trackId: missingId } } }] })
  assert.ok(calls.some((c) => c.route === '/users/777/likes/artists/page?page=1&pageSize=100'))
  assert.equal(calls.some((c) => c.route === '/users/777/likes/artists/page?page=2&pageSize=100'), false)
  assert.equal(calls.some((c) => c.route.includes('/albums/al2/')), false)
})

test('fetchYandexTaste: сбой одного альбома не обнуляет импорт; 401/403 всплывают как истёкшая сессия', async () => {
  const calls = []
  const okFetch = async (url, init = {}) => {
    const u = new URL(url)
    calls.push(u.pathname)
    if (u.pathname === '/account/status') return response(200, { result: { account: { uid: 9 } } })
    if (u.pathname === '/music-history') return response(200, { result: { historyTabs: [] } })
    if (u.pathname.endsWith('/likes/artists/page')) return response(200, { result: { artists: [], pager: { total: 0 } } })
    if (u.pathname.endsWith('/likes/albums/page')) {
      if (new URLSearchParams(u.search).get('page') === '0') return response(200, { result: { albums: [{ id: 'bad' }, { id: 'good' }], pager: { total: 2 } } })
      return response(200, { result: { albums: [] } })
    }
    if (u.pathname === '/albums/bad/with-tracks') return response(500, { error: 'boom' })
    if (u.pathname === '/albums/good/with-tracks') return response(200, { result: { id: 'good', title: 'Good', artists: [{ name: 'G' }], volumes: [[{ id: 1, title: 'T', artists: [{ name: 'G' }] }]] } })
    if (u.pathname === '/users/9/dislikes/artists') return response(200, { result: [] })
    throw Error('Unexpected route: ' + u.pathname)
  }
  const state = await fetchYandexTaste({ token: 'fixture-token', fetchImpl: okFetch })
  assert.equal(state.likedAlbumsTotal, 2)
  assert.deepEqual(state.likedAlbums.map((a) => a.id), ['good'])

  const statuses = []
  const deny = async () => response(401, { error: 'unauthorized' })
  await assert.rejects(fetchYandexTaste({ token: 'fixture-token', fetchImpl: deny, onResponse: (r) => statuses.push(r.status) }),
    (e) => e.status === 401 && /Сессия Яндекса истекла/.test(e.message))
  assert.deepEqual(statuses, [401])

  // Старые записи истории: 403 на /music-history/items — это истёкшая сессия, а не «нет истории».
  let n = 0
  const denyItems = async (url) => {
    n += 1
    const u = new URL(url)
    if (u.pathname === '/account/status') return response(200, { result: { account: { uid: 9 } } })
    if (u.pathname === '/music-history') return response(200, { result: { historyTabs: [{ date: '2026-12-12', items: [{ tracks: [{ type: 'track', data: { itemId: { trackId: 'old' } } }] }] }] } })
    if (u.pathname === '/music-history/items') return response(403, { error: 'forbidden' })
    throw Error('unexpected ' + u.pathname)
  }
  await assert.rejects(fetchYandexTaste({ token: 'fixture-token', fetchImpl: denyItems }), (e) => e.status === 403)
  assert.equal(n, 3)
  await assert.rejects(fetchYandexTaste({ token: '', fetchImpl: okFetch }), /Войди в Яндекс Музыку/)
})
