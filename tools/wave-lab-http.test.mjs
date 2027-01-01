import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { openCatalog, setVector, upsertTrack, normalizeKey } from './catalog.mjs'

const DAY = 86400000

/** Офлайн-хаб с каталогом-фикстурой для лаборатории волны и полок. */
async function withLabHub(t, fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mango-wave-lab-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const data = path.join(root, 'data')
  fs.mkdirSync(data)
  const db = openCatalog(path.join(data, 'catalog.db'))
  const add = (artist, title, vec) => {
    const { id } = upsertTrack(db, { artist, title, duration: 180 })
    setVector(db, id, vec)
    return id
  }
  add('Старт', 'Старт', [1, 0, 0, 0])
  add('Финиш', 'Финиш', [0, 0, 1, 0])
  add('Плюс', 'Плюс', [1, 0, 0, 0])
  add('Минус', 'Минус', [0, 1, 0, 0])
  add('Ностальгия', 'Старый Трек', [0.8, 0.6, 0, 0])
  // Кандидаты для алхимии: направления вокруг [1, -0.6, 0, 0].
  for (let i = 0; i < 16; i++) {
    const a = -0.54 + (i - 8) * 0.06
    add('Алхимик ' + i, 'Кандидат ' + i, [Math.cos(a), Math.sin(a), 0, 0])
  }
  // Кандидаты для пути: дуги от [1,0,0,0] к [0,0,1,0].
  for (let i = 0; i < 20; i++) {
    const a = (i + 1) * (Math.PI / 2) / 21
    add('Путь ' + i, 'Точка ' + i, [Math.cos(a), 0, Math.sin(a), 0])
  }
  // Ближайшие к «Плюс» треки — для проверки snooze.
  add('Кластер', 'Близкий 1', [1, 0.02, 0, 0])
  add('Кластер', 'Близкий 2', [1, 0.05, 0, 0])
  add('Кластер', 'Близкий 3', [1, 0.08, 0, 0])
  for (let i = 0; i < 12; i++) add('Общий ' + i, 'Фон ' + i, [0.7, 0.6, 0.2, 0.1])
  db.close()

  const now = Date.now()
  const recentTs = now - 2 * DAY
  const events = []
  for (let i = 0; i < 5; i++) {
    events.push({ ts: recentTs + i * 1000, type: 'finish', key: 'Плюс|Плюс', artist: 'Плюс', title: 'Плюс', ratio: 1, dur: 180, pos: 180 })
  }
  events.push({ ts: now - 60 * DAY, type: 'finish', key: 'Ностальгия|Старый Трек', artist: 'Ностальгия', title: 'Старый Трек', ratio: 0.9, dur: 180, pos: 162 })
  for (let i = 0; i < 3; i++) {
    events.push({ ts: now - 10 * DAY + i * 1000, type: 'start', key: 'Скип Артист|Скип Трек', artist: 'Скип Артист', title: 'Скип Трек', dur: 180, pos: 0 })
    events.push({ ts: now - 10 * DAY + i * 1000 + 500, type: 'skip', key: 'Скип Артист|Скип Трек', artist: 'Скип Артист', title: 'Скип Трек', ratio: 0.04, dur: 180, pos: 7 })
  }
  fs.writeFileSync(path.join(data, 'listen.json'), JSON.stringify({ v: 2, events }))
  fs.writeFileSync(path.join(data, 'history.json'), '[]')
  fs.writeFileSync(path.join(data, 'taste-onboarding.json'), 'null')
  // Вектор проверенной новинки: полка не должна верить одному имени артиста.
  fs.writeFileSync(path.join(data, 'seed-vectors.json'), JSON.stringify({
    [normalizeKey('Плюс', 'Новинка Плюс')]: { vec: [1, 0, 0, 0], model: 'preview', source: 'itunes', at: now, artist: 'Плюс', title: 'Новинка Плюс' },
  }))

  const releaseDate = new Date(now - 5 * DAY).toISOString()
  const mark = path.join(root, 'external-calls.log')
  const setup = `
    import { once } from 'node:events';
    import fs from 'node:fs';
    const realFetch = globalThis.fetch.bind(globalThis);
    const MARK = ${JSON.stringify(mark)};
    const RELEASE = ${JSON.stringify(releaseDate)};
    const log = (s) => { try { fs.appendFileSync(MARK, s + '\\n') } catch {} };
    globalThis.fetch = async (input, init = {}) => {
      const raw = typeof input === 'string' ? input : (input && input.url) || String(input);
      const url = new URL(raw);
      if (url.hostname === 'itunes.apple.com' && url.pathname === '/search') {
        const term = url.searchParams.get('term') || '';
        const results = [];
        if (term.includes('Плюс')) {
          results.push({ trackId: 501, trackName: 'Новинка Плюс', artistName: 'Плюс', collectionName: 'New', artworkUrl100: '',
            previewUrl: 'https://fixture.invalid/n1.m4a', trackTimeMillis: 180000, primaryGenreName: 'Pop', releaseDate: RELEASE });
          results.push({ trackId: 502, trackName: 'Старая Плюс', artistName: 'Плюс', collectionName: 'Old', artworkUrl100: '',
            previewUrl: 'https://fixture.invalid/n2.m4a', trackTimeMillis: 180000, primaryGenreName: 'Pop', releaseDate: '2020-01-01T00:00:00Z' });
          results.push({ trackId: 503, trackName: 'Чужая Плюс', artistName: 'Плюс', collectionName: 'New', artworkUrl100: '',
            previewUrl: 'https://fixture.invalid/n3.m4a', trackTimeMillis: 180000, primaryGenreName: 'Pop', releaseDate: RELEASE });
        }
        return Response.json({ results });
      }
      if (url.hostname === 'api.listenbrainz.org' && url.pathname.startsWith('/1/cf/recommendation/user/')) {
        log('listenbrainz-cf');
        return Response.json({ payload: { mbids: [{ recording_mbid: 'mbid-1', score: 0.9 }, { recording_mbid: 'mbid-2', score: 0.8 }] } });
      }
      if (url.hostname === 'api.listenbrainz.org' && url.pathname === '/1/metadata/recording/') {
        return Response.json({
          'mbid-1': { recording: { name: 'LB Трек 1', length: 180000 }, artist: { name: 'LB Артист 1' } },
          'mbid-2': { recording: { name: 'LB Трек 2', length: 190000 }, artist: { name: 'LB Артист 2' } },
        });
      }
      if (url.hostname === 'api.listenbrainz.org' && url.pathname === '/1/submit-listens') {
        log('scrobble:' + (init.method || '') + ':' + String(init.headers?.Authorization || '').split(' ')[0]);
        return Response.json({ status: 'ok' });
      }
      if (url.hostname === 'ws.audioscrobbler.com') {
        log('lastfm');
        return Response.json({ similartracks: { track: [
          { name: 'LastFm Трек 1', artist: { name: 'LastFm Артист 1' }, duration: 180 },
          { name: 'LastFm Трек 2', artist: { name: 'LastFm Артист 2' }, duration: 190 },
        ] } });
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
      MANGO_AUDIO_CACHE: path.join(root, 'audio'), MANGO_LIBRARY: path.join(root, 'library'),
      MANGO_STAGING: path.join(root, 'staging'), YT_WARM_MAX: '0', GROW_CAP: '1', YTDLP_TIMEOUT: '1',
      WAVE_CATALOG_MIN: '10', EMBEDDER_URL: 'http://127.0.0.1:9', MANGO_PLAYLIST_WARM: '',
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
    await fn('http://127.0.0.1:' + port, { data, mark })
  } finally {
    try { child.stdin.end() } catch { /* уже закрыт */ }
    await ended
    if (process.env.WAVE_DEBUG && stderr) console.error('HUB STDERR:\n' + stderr.slice(-3000))
  }
}

const post = (base, p, body, method = 'POST') => fetch(base + p, {
  method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000),
})

test('алхимия: плюс минус минус, размеченные треки не возвращаются', { timeout: 20000 }, async (t) => {
  await withLabHub(t, async (base) => {
    const q = new URLSearchParams({ limit: '8' })
    q.append('plus', 'Плюс|Плюс')
    q.append('minus', 'Минус|Минус')
    const res = await fetch(base + '/wave/alchemy?' + q, { signal: AbortSignal.timeout(8000) })
    const body = await res.json()
    assert.equal(res.status, 200)
    assert.equal(body.source, 'alchemy')
    assert.equal(body.used.plus.length, 1)
    assert.equal(body.used.minus.length, 1)
    assert.ok(body.results.length >= 4, 'должна быть выдача: ' + JSON.stringify(body).slice(0, 300))
    assert.ok(!body.results.some((r) => r.artist === 'Плюс' || r.artist === 'Минус'), 'рецепт не в выдаче')
    assert.ok(body.results.some((r) => r.artist.startsWith('Алхимик')), 'ожидались ближайшие к вектору алхимии')
    const bad = await fetch(base + '/wave/alchemy', { signal: AbortSignal.timeout(8000) })
    assert.equal(bad.status, 400)
  })
})

test('путь между треками: шаги по порядку, концы исключены', { timeout: 20000 }, async (t) => {
  await withLabHub(t, async (base) => {
    const q = new URLSearchParams({
      fromArtist: 'Старт', fromTitle: 'Старт', toArtist: 'Финиш', toTitle: 'Финиш', steps: '4', limit: '8',
    })
    const res = await fetch(base + '/wave/path?' + q, { signal: AbortSignal.timeout(8000) })
    const body = await res.json()
    assert.equal(res.status, 200)
    assert.equal(body.source, 'path')
    assert.equal(body.waypoints, 4)
    assert.ok(body.results.length >= 4, 'нужно по треку на шаг: ' + JSON.stringify(body).slice(0, 300))
    const steps = body.results.map((r) => r.pathStep)
    assert.deepEqual(steps, [...steps].sort((a, b) => a - b), 'порядок шагов пути сохраняется')
    assert.ok(new Set(steps).size >= 3, 'треки должны покрывать разные шаги: ' + steps.join(','))
    assert.ok(!body.results.some((r) => r.artist === 'Старт' || r.artist === 'Финиш'))
    assert.ok(body.results.every((r) => r.pathProgress > 0 && r.pathProgress < 1))
  })
})

test('snooze трека скрывает его из волны и отпускает после DELETE', { timeout: 20000 }, async (t) => {
  await withLabHub(t, async (base) => {
    const q = new URLSearchParams({ limit: '8', novelty: '0' })
    q.append('plus', 'Плюс|Плюс')
    q.append('minus', 'Минус|Минус')
    const before = await (await fetch(base + '/wave/alchemy?' + q)).json()
    assert.ok(before.results.length >= 3, 'до snooze есть выдача')
    const victim = before.results[0]
    let res = await post(base, '/snoozes', { artist: victim.artist, title: victim.title })
    assert.equal(res.status, 200)
    let list = await (await fetch(base + '/snoozes')).json()
    assert.equal(list.results.length, 1)
    assert.ok(list.results[0].until - Date.now() > 29 * DAY)
    const after = await (await fetch(base + '/wave/alchemy?' + q)).json()
    assert.ok(!after.results.some((r) => r.artist === victim.artist && r.title === victim.title), 'snooze скрыл трек')
    res = await post(base, '/snoozes', { artist: victim.artist, title: victim.title }, 'DELETE')
    assert.equal(res.status, 200)
    list = await (await fetch(base + '/snoozes')).json()
    assert.equal(list.results.length, 0)
    const back = await (await fetch(base + '/wave/alchemy?' + q)).json()
    assert.ok(back.results.some((r) => r.artist === victim.artist && r.title === victim.title), 'после снятия трек вернулся; victim=' + victim.artist + '/' + victim.title + ' before=' + before.results.map((r) => r.artist + '/' + r.title).join('; ') + ' back=' + back.results.map((r) => r.artist + '/' + r.title).join('; '))
  })
})

test('тонкая настройка артиста сохраняется и сбрасывается', { timeout: 20000 }, async (t) => {
  await withLabHub(t, async (base) => {
    let res = await post(base, '/wave/tune', { artist: 'Кластер', action: 'less' })
    assert.equal(res.status, 200)
    let body = await (await fetch(base + '/wave/tune')).json()
    assert.equal(body.results.length, 1)
    assert.equal(body.results[0].action, 'less')
    res = await post(base, '/wave/tune', { artist: 'Кластер', action: 'more' })
    body = await (await fetch(base + '/wave/tune')).json()
    assert.equal(body.results.length, 1)
    assert.equal(body.results[0].action, 'more')
    res = await post(base, '/wave/tune', { artist: 'Кластер', action: 'clear' })
    body = await (await fetch(base + '/wave/tune')).json()
    assert.equal(body.results.length, 0)
    res = await post(base, '/wave/tune', { artist: 'Кластер', action: 'nope' })
    assert.equal(res.status, 400)
  })
})

test('внешние источники: секреты не отдаются, ListenBrainz/Last.fm дают треки с бейджем', { timeout: 25000 }, async (t) => {
  await withLabHub(t, async (base) => {
    let res = await post(base, '/external-sources', {
      listenbrainzUser: 'fixture-user', listenbrainzToken: 'test-token', lastfmApiKey: 'test-key',
    })
    assert.equal(res.status, 200)
    let body = await res.json()
    assert.equal(body.listenbrainzUser, 'fixture-user')
    assert.equal(body.hasListenBrainzToken, true)
    assert.equal(body.hasLastFmKey, true)
    assert.ok(!('listenbrainzToken' in body) && !('lastfmApiKey' in body), 'секреты не возвращаются')
    assert.ok(!JSON.stringify(body).includes('test-token') && !JSON.stringify(body).includes('test-key'))
    const got = await (await fetch(base + '/external-sources')).json()
    assert.equal(got.hasListenBrainzToken, true)
    assert.ok(!JSON.stringify(got).includes('test-token'))

    // Персональная волна: ListenBrainz CF + Last.fm по последнему треку.
    const personal = await (await fetch(base + '/wave?limit=12&novelty=0.3', { signal: AbortSignal.timeout(12000) })).json()
    const sources = personal.results.map((r) => r.source)
    assert.ok(sources.includes('listenbrainz'), 'ListenBrainz должен быть в волне: ' + sources.join(','))
    assert.ok(sources.includes('lastfm'), 'Last.fm должен быть в волне: ' + sources.join(','))
    const lb = personal.results.find((r) => r.source === 'listenbrainz')
    assert.ok(lb.reason && lb.online, 'у внешнего трека есть причина и признак онлайн')

    // Волна по сиду: Last.fm по сиду.
    const seed = await (await fetch(base + '/wave?' + new URLSearchParams({
      limit: '10', seedArtist: 'Старт', seedTitle: 'Старт', novelty: '0.3',
    }), { signal: AbortSignal.timeout(12000) })).json()
    assert.ok(seed.results.some((r) => r.source === 'lastfm' && r.artist === 'LastFm Артист 1'), 'Last.fm для сид-волны')
  })
})

test('полки: «Забытое» по истории и «Новинки» только с подтверждённым звуком', { timeout: 25000 }, async (t) => {
  await withLabHub(t, async (base) => {
    const res = await fetch(base + '/shelves?limit=8', { signal: AbortSignal.timeout(12000) })
    const body = await res.json()
    assert.equal(res.status, 200)
    assert.ok(body.forgotten.some((r) => r.title === 'Старый Трек'), 'забытый трек на полке: ' + JSON.stringify(body.forgotten).slice(0, 300))
    const old = body.forgotten.find((r) => r.title === 'Старый Трек')
    assert.ok(old.daysAgo >= 59 && old.reason.includes('давно'))
    assert.ok(body.releaseRadar.some((r) => r.title === 'Новинка Плюс'), 'новинка любимого артиста: ' + JSON.stringify(body.releaseRadar).slice(0, 300))
    assert.ok(!body.releaseRadar.some((r) => r.title === 'Чужая Плюс'), 'релиз без проверенной близости не показываем')
    assert.ok(!body.releaseRadar.some((r) => r.title === 'Старая Плюс'), 'старый релиз не новинка')
    assert.ok(body.releaseRadar.every((r) => r.source === 'itunes' && r.reason))
  })
})

test('отчёт скипов и скроббл ListenBrainz', { timeout: 25000 }, async (t) => {
  await withLabHub(t, async (base, { mark }) => {
    const rep = await (await fetch(base + '/wave/skip-report?minSkips=2')).json()
    assert.ok(rep.results.some((r) => r.artist === 'Скип Артист' && r.skips === 3 && r.skipRate >= 0.99), JSON.stringify(rep).slice(0, 300))

    await post(base, '/external-sources', { listenbrainzToken: 'test-token' })
    let res = await post(base, '/listen', { type: 'finish', artist: 'Плюс', title: 'Плюс', ratio: 1, dur: 180, pos: 180 })
    assert.equal(res.status, 200)
    // Превью и техсбой скробблить не должны.
    res = await post(base, '/listen', { type: 'finish', artist: 'Плюс', title: 'Плюс', ratio: 1, preview: true })
    assert.equal(res.status, 200)
    for (let i = 0; i < 40; i++) {
      if (fs.existsSync(mark) && fs.readFileSync(mark, 'utf8').includes('scrobble:POST:Token')) break
      await new Promise((r) => setTimeout(r, 50))
    }
    const text = fs.existsSync(mark) ? fs.readFileSync(mark, 'utf8') : ''
    const lines = text.split('\n').filter((l) => l.startsWith('scrobble:'))
    assert.equal(lines.length, 1, 'ровно один скроббл без превью: ' + text)
    assert.equal(lines[0], 'scrobble:POST:Token')
  })
})
