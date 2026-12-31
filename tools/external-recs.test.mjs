import test from 'node:test'
import assert from 'node:assert/strict'
import {
  parseListenBrainzCf, fetchListenBrainzCf, parseLastFmSimilar, fetchLastFmSimilar,
  buildListenBrainzListen, submitListenBrainzListen,
} from './external-recs.mjs'

test('ListenBrainz CF: разбирает MBID + метаданные в artist/title по порядку', () => {
  const payload = {
    payload: { mbids: [{ recording_mbid: 'm1', score: 0.9 }, { recording_mbid: 'm2', score: 0.5 }, { recording_mbid: 'gone', score: 0.4 }] },
  }
  const meta = {
    m1: { artist: { name: 'Artist One' }, recording: { name: 'Song One', length: 200000 } },
    m2: { artist: { artists: [{ name: 'Artist Two' }] }, recording: { name: 'Song Two' } },
  }
  const rows = parseListenBrainzCf(payload, meta)
  assert.deepEqual(rows.map((r) => r.title), ['Song One', 'Song Two'])
  assert.equal(rows[0].artist, 'Artist One')
  assert.equal(rows[1].artist, 'Artist Two')
  assert.equal(rows[0].score, 0.9)
  assert.equal(rows[0].mbid, 'm1')
})

test('ListenBrainz CF: делает два запроса и передаёт limit', async () => {
  const calls = []
  const fetchJson = async (url, init) => {
    calls.push({ url, init })
    if (url.includes('/cf/recommendation/user/') && url.includes('/recording')) {
      return { payload: { mbids: [{ recording_mbid: 'abc', score: 0.7 }] } }
    }
    if (url.includes('/metadata/recording')) {
      return { abc: { artist: { name: 'X' }, recording: { name: 'Y' } } }
    }
    throw new Error('unexpected ' + url)
  }
  const rows = await fetchListenBrainzCf('user name', { fetchJson, limit: 10 })
  assert.equal(calls.length, 2)
  assert.ok(calls[0].url.includes('user%20name'))
  assert.ok(calls[0].url.includes('count=10'))
  assert.equal(calls[1].init.method, 'POST')
  assert.deepEqual(JSON.parse(calls[1].init.body), { recording_mbids: 'abc', inc: 'artist' })
  assert.equal(rows[0].artist, 'X')
  assert.equal(rows[0].title, 'Y')
})

test('ListenBrainz CF: пустой ответ/ошибка метаданных не роняют источник', async () => {
  const rows = await fetchListenBrainzCf('nobody', {
    fetchJson: async (url) => {
      if (url.includes('/cf/')) return { payload: { mbids: [] } }
      throw new Error('should not be called')
    },
  })
  assert.deepEqual(rows, [])
})

test('Last.fm: разбирает похожие треки, одиночный объект и мусор', () => {
  const rows = parseLastFmSimilar({
    similartracks: {
      track: [
        { name: 'Similar One', artist: { name: 'Band A' }, duration: 200 },
        { name: 'Similar Two', artist: { name: 'Band B' }, duration: 180 },
        { name: '', artist: { name: 'Bad' } },
      ],
    },
  })
  assert.deepEqual(rows.map((r) => r.title), ['Similar One', 'Similar Two'])
  assert.equal(rows[0].artist, 'Band A')
  assert.equal(rows[0].duration, 200)
  const single = parseLastFmSimilar({ similartracks: { track: { name: 'Solo', artist: { name: 'One' } } } })
  assert.equal(single.length, 1)
  assert.deepEqual(parseLastFmSimilar({ similartracks: { track: [] } }), [])
  assert.deepEqual(parseLastFmSimilar(null), [])
})

test('Last.fm: ошибка API приходит исключением с кодом', async () => {
  await assert.rejects(
    fetchLastFmSimilar('key', 'A', 'B', { fetchJson: async () => ({ error: 10, message: 'Invalid API key' }) }),
    /Invalid API key/,
  )
})

test('Last.fm: URL содержит метод, артиста, трек, ключ и лимит', async () => {
  let seen = ''
  const rows = await fetchLastFmSimilar('KEY', 'A & B', 'Song/One', {
    limit: 5,
    fetchJson: async (url) => {
      seen = url
      return { similartracks: { track: [{ name: 'S', artist: { name: 'X' } }] } }
    },
  })
  assert.ok(seen.includes('method=track.getsimilar'))
  assert.ok(seen.includes('api_key=KEY'))
  assert.ok(seen.includes('limit=5'))
  assert.ok(seen.includes('artist=A+%26+B') || seen.includes('artist=A%20%26%20B'))
  assert.equal(rows[0].title, 'S')
})

test('ListenBrainz scrobble: payload и POST с токеном', async () => {
  const payload = buildListenBrainzListen('Artist', 'Title', { ts: 1700000000123, album: 'Album' })
  assert.equal(payload.listen_type, 'single')
  assert.equal(payload.payload[0].listened_at, 1700000000)
  assert.equal(payload.payload[0].track_metadata.artist_name, 'Artist')
  assert.equal(payload.payload[0].track_metadata.track_name, 'Title')
  assert.equal(payload.payload[0].track_metadata.release_name, 'Album')
  let call = null
  const res = await submitListenBrainzListen('tok', 'Artist', 'Title', {
    ts: 1700000000123,
    fetchJson: async (url, init) => { call = { url, init }; return { status: 'ok' } },
  })
  assert.equal(res.status, 'ok')
  assert.ok(call.url.endsWith('/1/submit-listens'))
  assert.equal(call.init.method, 'POST')
  assert.equal(call.init.headers.Authorization, 'Token tok')
})
