import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawn } from 'node:child_process'
import crypto from 'node:crypto'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import http from 'node:http'
import { openCatalog, setVector, upsertTrack, normalizeKey } from './catalog.mjs'
import { trackLang } from './lang.mjs'

const SEED_ARTIST = 'Сид Артист'
const SEED_TITLE = 'Затравка'

/** Офлайн-хаб с фикстурным каталогом: 64 русских + сид (ru) и 30 английских треков. */
async function withFixtureHub(t, fn, opts = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mango-wave-seed-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const data = path.join(root, 'data')
  fs.mkdirSync(data)
  const db = openCatalog(path.join(data, 'catalog.db'))
  // Английские треки ближе к русскому сиду по косинусу (0.99 против 0.8):
  // без языкового приоритета волна по русскому сиду уходит в английское.
  for (let i = 0; i < 30; i++) {
    const { id } = upsertTrack(db, { artist: 'English Artist ' + i, title: 'English Song ' + i, duration: 180 })
    setVector(db, id, [0.99, 0.141, 0, 0])
  }
  const { id: seedId } = upsertTrack(db, { artist: SEED_ARTIST, title: SEED_TITLE, duration: 180 })
  setVector(db, seedId, [1, 0, 0, 0])
  for (let i = 0; i < 64; i++) {
    const { id } = upsertTrack(db, { artist: 'Русский Артист ' + i, title: 'Русская Песня ' + i, duration: 180 })
    setVector(db, id, [0.8, 0.6, 0, 0])
  }
  db.close()
  fs.writeFileSync(path.join(data, 'listen.json'), JSON.stringify({ v: 2, events: [] }))
  fs.writeFileSync(path.join(data, 'history.json'), '[]')
  fs.writeFileSync(path.join(data, 'taste-onboarding.json'), 'null')
  // Плейлист из 12 русских треков, которых нет в каталоге: их векторы лежат
  // в seed-vectors.json (как после первого холодного резолва).
  const playlistTracks = Array.from({ length: 12 }, (_, i) => ({ id: 'ym:p' + i, artist: 'Онлайн Артист ' + (i + 1), title: 'Трек ' + (i + 1) }))
  fs.writeFileSync(path.join(data, 'catalog-playlists.json'), JSON.stringify({
    playlists: [{ id: 'plru', name: 'Русский плейлист', tracks: playlistTracks }],
  }))
  const memo = {}
  if (!opts.cold) {
    for (const t0 of playlistTracks) {
      memo[normalizeKey(t0.artist, t0.title)] = { vec: [1, 0, 0, 0], model: 'deezer', source: 'preview', at: 1, artist: t0.artist, title: t0.title }
    }
  }
  fs.writeFileSync(path.join(data, 'seed-vectors.json'), JSON.stringify(memo))

  const setup = `
    import { once } from 'node:events';
    const realFetch = globalThis.fetch.bind(globalThis);
    const SC = ${JSON.stringify(opts.scSearch || null)};
    globalThis.fetch = async (input, init) => {
      const raw = typeof input === 'string' ? input : (input && input.url) || String(input);
      const url = new URL(raw);
      if (url.hostname === 'itunes.apple.com' && url.pathname === '/search') {
        const term = url.searchParams.get('term') || '';
        const results = [];
        const titleHit = /^(Онлайн Артист \\d+) Трек (\\d+)$/.exec(term);
        if (titleHit) {
          const n = Number(titleHit[2]);
          results.push({ trackId: 7000 + n, trackName: 'Трек ' + n, artistName: titleHit[1],
            collectionName: 'Playlist', artworkUrl100: '', previewUrl: 'https://fixture.invalid/t' + n + '.m4a',
            trackTimeMillis: 180000, primaryGenreName: 'Pop', releaseDate: '2026-01-01T00:00:00Z' });
          return Response.json({ results });
        }
        const plArtist = /^(Онлайн Артист \\d+)$/.exec(term);
        if (plArtist) {
          for (let i = 1; i <= 4; i++) {
            results.push({ trackId: 9000 + i, trackName: 'Новый Онлайн ' + i, artistName: plArtist[1],
              collectionName: 'Online', artworkUrl100: '', previewUrl: 'https://fixture.invalid/o' + i + '.m4a',
              trackTimeMillis: 180000, primaryGenreName: 'Pop', releaseDate: '2026-01-01T00:00:00Z' });
          }
        }
        if (term.includes('Сид Артист')) {
          for (let i = 1; i <= 8; i++) {
            results.push({ trackId: 8000 + i, trackName: 'Новый Сид ' + i, artistName: 'Сид Артист',
              collectionName: 'Online', artworkUrl100: '', previewUrl: 'https://fixture.invalid/s' + i + '.m4a',
              trackTimeMillis: 180000, primaryGenreName: 'Pop', releaseDate: '2026-01-01T00:00:00Z' });
          }
        }
        return Response.json({ results });
      }
      if (SC && url.hostname === 'soundcloud.com' && (url.pathname === '/' || url.pathname === '/discover')) {
        return new Response('<html><script src="https://a.sndcdn.com/assets/app.js"></script></html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
      }
      if (SC && url.hostname === 'a.sndcdn.com') return new Response('client_id:"' + 'C'.repeat(32) + '"', { status: 200 });
      if (SC && url.hostname === 'api-v2.soundcloud.com' && url.pathname === '/search/tracks') {
        const q = url.searchParams.get('q') || '';
        return Response.json({ collection: q.includes(SC.match) ? SC.collection : [] });
      }
      if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') return realFetch(input, init);
      throw Error('Unexpected external fetch in offline test: ' + raw);
    };
    globalThis.__ytBootWarm = 1;
    globalThis.__firstSeed = { done: true, error: 'тестовый режим' };
    globalThis.__mangoTestListen = Object.assign(async server => {
      server.listen(0, '127.0.0.1'); await once(server, 'listening');
      globalThis.__hubPort = server.address().port;
      process.stdout.write('OFFLINE-PORT ' + server.address().port + '\\n');
      process.stdin.resume(); await once(process.stdin, 'end');
      server.closeAllConnections(); server.close(); process.exit(0);
    }, { realWaveRoute: true, realPlaylistRoute: true, realStationsRoute: true, realAudioRoute: true });
  `
  const child = spawn(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(setup),
    fileURLToPath(new URL('./hub-server.mjs', import.meta.url)), '--test-mode'], {
    cwd: root, windowsHide: true,
    env: {
      ...process.env, MANGO_DATA_DIR: data,
      MANGO_AUDIO_CACHE: opts.audioCacheDir || path.join(root, 'audio'), MANGO_LIBRARY: path.join(root, 'library'),
      MANGO_STAGING: path.join(root, 'staging'), YT_WARM_MAX: '0', GROW_CAP: '1', YTDLP_TIMEOUT: '1',
      WAVE_CATALOG_MIN: '10', EMBEDDER_URL: opts.embedderUrl || 'http://127.0.0.1:9',
      MANGO_PLAYLIST_WARM: opts.playlistWarm ? '1' : '',
      MANGO_SC_WAVE: '0',
    },
  })
  const ended = once(child, 'close')
  let stderr = ''
  child.stderr.on('data', (chunk) => { stderr += chunk })
  try {
    const port = await (async () => {
      let output = ''
      for await (const chunk of child.stdout) {
        output += chunk
        const m = /OFFLINE-PORT (\d+)/.exec(output)
        if (m) return m[1]
      }
      throw Error('Hub did not start: ' + stderr)
    })()
    await fn('http://127.0.0.1:' + port, data)
  } finally {
    try { child.stdin.end() } catch { /* уже закрыт */ }
    await ended
    if (process.env.WAVE_DEBUG && stderr) console.error('HUB STDERR:\n' + stderr.slice(-3000))
  }
}

test('волна по русскому сиду: сид не первый и выдача на языке сида', { timeout: 20000 }, async (t) => {
  await withFixtureHub(t, async (base) => {
    const res = await fetch(base + '/wave?limit=10&novelty=0.3&salt=42&seedArtist=' + encodeURIComponent(SEED_ARTIST) + '&seedTitle=' + encodeURIComponent(SEED_TITLE), { signal: AbortSignal.timeout(8000) })
    const body = await res.json()
    assert.equal(res.status, 200)
    assert.equal(body.results.length, 10, 'волна должна вернуть 10 треков: ' + JSON.stringify(body).slice(0, 200))
    const self = body.results.find((r) => r.artist === SEED_ARTIST && r.title === SEED_TITLE)
    assert.equal(self, undefined, 'сид не должен стоять в собственной волне')
    const ru = body.results.filter((r) => trackLang(r.artist, r.title) === 'ru').length
    assert.ok(ru / body.results.length >= 0.7, 'русский сид → русская волна, а не ' + ru + '/' + body.results.length)
    assert.ok(body.results.some((r) => r.source === 'itunes'), 'онлайн-добор должен добавить треки вне каталога')
  })
})

test('волна по русскому плейлисту: язык плейлиста и онлайн-добор', { timeout: 20000 }, async (t) => {
  await withFixtureHub(t, async (base) => {
    const res = await fetch(base + '/wave-playlist?limit=10&playlistId=plru', { signal: AbortSignal.timeout(8000) })
    const body = await res.json()
    assert.equal(res.status, 200)
    assert.equal(body.results.length, 10, 'плейлист-волна должна вернуть 10 треков: ' + JSON.stringify(body).slice(0, 200))
    const ru = body.results.filter((r) => trackLang(r.artist, r.title) === 'ru').length
    assert.ok(ru / body.results.length >= 0.7, 'русский плейлист → русская волна, а не ' + ru + '/' + body.results.length)
    const online = body.results.filter((r) => r.source === 'itunes' || r.online).length
    assert.ok(online >= 2, 'плейлист-волна должна добирать онлайн при низком покрытии, онлайн: ' + online)
  })
})

test('фоновый прогрев плейлиста: добирает векторы без /resume и без блокировки', { timeout: 30000 }, async (t) => {
  let embedCalls = 0
  let resumeCalls = 0
  const embedder = http.createServer((req, res) => {
    let body = ''
    req.on('data', (c) => { body += c })
    req.on('end', () => {
      if (req.url === '/healthz') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        return res.end(JSON.stringify({ state: 'ok' }))
      }
      if (req.url === '/embed') {
        embedCalls += 1
        res.writeHead(200, { 'Content-Type': 'application/json' })
        return res.end(JSON.stringify({ vec: [1, 0, 0, 0] }))
      }
      if (req.url === '/resume' || req.url === '/pause') {
        if (req.url === '/resume') resumeCalls += 1
        res.writeHead(200, { 'Content-Type': 'application/json' })
        return res.end('{"ok":true}')
      }
      res.writeHead(404)
      res.end()
    })
  })
  await new Promise((resolve) => embedder.listen(0, '127.0.0.1', resolve))
  t.after(() => embedder.close())
  const embedUrl = 'http://127.0.0.1:' + embedder.address().port
  await withFixtureHub(t, async (base, data) => {
    // Первый «поздний» запрос запускает фоновый таймер прогрева (как /wave в приложении).
    const stations = await fetch(base + '/stations', { signal: AbortSignal.timeout(4000) })
    assert.equal(stations.status, 200)
    const seedFile = path.join(data, 'seed-vectors.json')
    let saved = {}
    const deadline = Date.now() + 12000
    while (Date.now() < deadline) {
      try { saved = JSON.parse(fs.readFileSync(seedFile, 'utf8')) } catch { saved = {} }
      if (Object.keys(saved).length >= 12) break
      await new Promise((r) => setTimeout(r, 150))
    }
    assert.ok(Object.keys(saved).length >= 12, 'прогрев должен сохранить векторы треков плейлиста: ' + Object.keys(saved).length)
    assert.ok(saved[normalizeKey('Онлайн Артист 12', 'Трек 12')]?.vec?.length, 'последний трек плейлиста тоже прогрет')
    assert.equal(resumeCalls, 0, 'фоновый прогрев не должен снимать паузу эмбеддера через /resume')
    assert.ok(embedCalls >= 12, 'эмбеддер вызван для треков плейлиста: ' + embedCalls)
    const res = await fetch(base + '/wave-playlist?limit=10&playlistId=plru', { signal: AbortSignal.timeout(8000) })
    const body = await res.json()
    assert.equal(res.status, 200)
    assert.ok((body.seeds || 0) >= 10, 'после прогрева волна опирается на все треки плейлиста, затравок: ' + body.seeds)
    assert.equal(body.results.length, 10)
  }, { cold: true, playlistWarm: true, embedderUrl: embedUrl })
})

test('волна по редкому сиду без превью: вектор считается по SoundCloud-фолбэку', { timeout: 30000 }, async (t) => {
  const embedUrls = []
  let clipFetch = null
  const embedder = http.createServer((req, res) => {
    let body = ''
    req.on('data', (c) => { body += c })
    req.on('end', async () => {
      if (req.url === '/embed') {
        let target = ''
        try { target = JSON.parse(body).url || '' } catch { target = '' }
        embedUrls.push(target)
        // Настоящий эмбеддер сам скачивает URL: проверяем, что /sc-clip отдаёт аудио.
        if (target.includes('/sc-clip')) {
          try {
            const cr = await fetch(target, { signal: AbortSignal.timeout(10000) })
            const buf = Buffer.from(await cr.arrayBuffer())
            clipFetch = { status: cr.status, bytes: buf.length, head: buf.subarray(0, 12).toString('latin1'), text: buf.toString('utf8').slice(0, 200), err: '' }
          } catch (e) { clipFetch = { status: 0, bytes: 0, head: '', err: String(e.message || e) } }
        }
        res.writeHead(200, { 'Content-Type': 'application/json' })
        return res.end(JSON.stringify({ vec: [1, 0, 0, 0] }))
      }
      if (req.url === '/healthz') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        return res.end('{"state":"ok"}')
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end('{"ok":true}')
    })
  })
  await new Promise((resolve) => embedder.listen(0, '127.0.0.1', resolve))
  t.after(() => embedder.close())
  const embedUrl = 'http://127.0.0.1:' + embedder.address().port
  const seedArtist = 'MEZZIA, Mohamed Al-Baidani'
  const seedTitle = 'CURE FOR ME HARDTEKK'
  const scTrack = 'https://soundcloud.com/fixture/cure-for-me-hardtekk'
  // Кэш хаба — в .tmp проекта, а не в os.tmpdir: ffmpeg здесь не может писать в Temp.
  const scratchBase = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.tmp', 'wave-seed-sc-' + process.pid + '-' + Date.now())
  const audioDir = path.join(scratchBase, 'audio')
  t.after(() => fs.rmSync(scratchBase, { recursive: true, force: true }))
  await withFixtureHub(t, async (base, data) => {
    // Готовим «уже скачанный» полный SC-трек в кэше хаба, чтобы /sc-clip
    // сделал из него 30-секундный отрывок через ffmpeg без сети.
    const ffmpeg = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'ffmpeg.exe')
    if (!fs.existsSync(ffmpeg)) { t.skip('нет bin/ffmpeg.exe'); return }
    const scDir = path.join(audioDir, 'sc')
    fs.mkdirSync(scDir, { recursive: true })
    const fullFile = path.join(scDir, crypto.createHash('sha1').update(scTrack).digest('hex').slice(0, 32) + '.m4a')
    execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=5',
      '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', fullFile])
    const res = await fetch(base + '/wave?limit=10&novelty=0.3&salt=42&online=0&seedArtist=' +
      encodeURIComponent(seedArtist) + '&seedTitle=' + encodeURIComponent(seedTitle), { signal: AbortSignal.timeout(12000) })
    const body = await res.json()
    assert.equal(res.status, 200)
    assert.equal(body.error, undefined, 'волна не должна отказывать: ' + JSON.stringify(body).slice(0, 200))
    assert.ok(body.results.length >= 1, 'волна должна собраться по SoundCloud-вектору')
    assert.equal(body.results.some((r) => r.artist === seedArtist && r.title === seedTitle), false, 'сид не первый в своей волне')
    assert.ok(embedUrls.some((u) => u.includes('/sc-clip?u=' + encodeURIComponent(scTrack) + '&d=30')),
      'эмбеддер должен получить 30-секундный отрывок slowed-варианта через /sc-clip: ' + JSON.stringify(embedUrls))
    assert.equal(clipFetch?.status, 200, '/sc-clip должен отдать отрывок: ' + JSON.stringify(clipFetch))
    assert.ok((clipFetch?.bytes || 0) > 10000, 'отрывок не пустой: ' + JSON.stringify(clipFetch))
    assert.match(clipFetch?.head || '', /ftyp/, 'отрывок — валидный m4a (faststart): ' + JSON.stringify(clipFetch))
    const seedFile = path.join(data, 'seed-vectors.json')
    let saved = {}
    const deadline = Date.now() + 5000
    while (Date.now() < deadline) {
      try { saved = JSON.parse(fs.readFileSync(seedFile, 'utf8')) } catch { saved = {} }
      if (saved[normalizeKey(seedArtist, seedTitle)]?.vec?.length) break
      await new Promise((r) => setTimeout(r, 150))
    }
    const memo = saved[normalizeKey(seedArtist, seedTitle)]
    assert.equal(memo?.source, 'soundcloud', 'вектор сохранён в seed-vectors.json: ' + JSON.stringify(Object.keys(saved)))
  }, {
    embedderUrl: embedUrl,
    audioCacheDir: audioDir,
    scSearch: {
      match: 'CURE FOR ME HARDTEKK',
      collection: [{
        id: 424242,
        permalink_url: scTrack,
        title: 'Baidani - CURE FOR ME HARDTEKK (SLOWED)',
        user: { username: 'MEZZIA, Mohamed Al' },
        duration: 242000,
        policy: 'ALLOW',
      }],
    },
  })
})
