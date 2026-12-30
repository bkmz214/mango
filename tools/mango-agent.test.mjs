import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { once } from 'node:events'
import { openCatalog, upsertTrack, setVector, normalizeKey } from './catalog.mjs'
import {
  BARS, round, sampleEvenly, percentileRank, evaluateResults, findProfileDirs,
  auditHub, probeDeliveryTrack, waveQualityFromEvents, buildChecks, buildReport,
  renderMarkdown, formatCliSummary, parseArgs, deliveryCandidates,
  parseYandexPlaylistRef, yandexPlaylistFromJson, mergePlaylistStore,
} from './mango-agent.mjs'

test('round: null и пустое не превращаются в 0', () => {
  assert.equal(round(null), null)
  assert.equal(round(undefined), null)
  assert.equal(round(''), null)
  assert.equal(round(0.12345, 3), 0.123)
  assert.equal(round(0), 0)
})

test('sampleEvenly: равномерно, без дублей, крайние включены', () => {
  const arr = Array.from({ length: 20 }, (_, i) => i)
  const got = sampleEvenly(arr, 5)
  assert.equal(got.length, 5)
  assert.equal(got[0], 0)
  assert.equal(got[got.length - 1], 19)
  assert.equal(new Set(got).size, 5)
  assert.deepEqual(sampleEvenly([1, 2, 3], 10), [1, 2, 3])
  assert.deepEqual(sampleEvenly([], 5), [])
})

test('percentileRank: доля значений строго ниже', () => {
  assert.equal(percentileRank([1, 2, 3, 4], 2), 25)
  assert.equal(percentileRank([1, 2, 3, 4], 5), 100)
  assert.equal(percentileRank([], 1), null)
})

test('evaluateResults: сид на #1, язык, онлайн и перцентиль считаются', () => {
  const model = {
    rows: [
      { id: 1, artist: 'A', title: 'One', tag: 'rap', vec: Float32Array.from([1, 0, 0, 0]), norm: 1 },
      { id: 2, artist: 'B', title: 'Two', tag: 'rap', vec: Float32Array.from([0.994, 0.111, 0, 0]), norm: 1 },
      { id: 3, artist: 'C', title: 'Три', tag: 'pop', vec: Float32Array.from([0, 1, 0, 0]), norm: 1 },
      ...Array.from({ length: 8 }, (_, i) => ({ id: 10 + i, artist: 'Far' + i, title: 'Far' + i, tag: 'pop', vec: Float32Array.from([0, 0.1, 0.99, 0]), norm: 1 })),
    ],
    byId: new Map(),
  }
  model.byId = new Map(model.rows.map((r) => [r.id, r]))
  const results = [
    { id: 'cat:1', artist: 'A', title: 'One', why: { similarity: 1 }, source: 'catalog' },
    { id: 'cat:2', artist: 'B', title: 'Two', why: { similarity: 0.91 }, source: 'catalog' },
    { id: 'it:9', artist: 'Икс', title: 'Онлайн', why: { similarity: 0.5 }, source: 'itunes' },
  ]
  const ev = evaluateResults(results, {
    model, seedVectors: [Float32Array.from([1, 0, 0, 0])],
    seedKey: normalizeKey('A', 'One'), lang: 'en',
  })
  assert.equal(ev.count, 3)
  assert.equal(ev.selfIndex, 0)
  assert.equal(ev.onlineCount, 1)
  assert.equal(ev.langMatch, 0.667)
  assert.ok(ev.top10Percentile > 80, 'перцентиль топ-10 должен быть высоким: ' + ev.top10Percentile)
  assert.ok(ev.offlineTop10Sim > 0.9)
})

test('auditHub: seed-вектор, дописанный хабом в копию, виден при пересчёте', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mango-agent-test-'))
  let srv = null
  try {
    const profileDir = path.join(root, 'profile')
    const hubDataDir = path.join(root, 'hubcopy')
    fs.mkdirSync(profileDir)
    fs.mkdirSync(hubDataDir)
    const db = openCatalog(path.join(profileDir, 'catalog.db'))
    const vecs = [[1, 0, 0, 0], [0.8, 0.2, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]]
    const ids = []
    for (let i = 0; i < vecs.length; i++) {
      const { id } = upsertTrack(db, { artist: 'Cat' + i, title: 'Track' + i, duration: 100 + i })
      setVector(db, id, vecs[i])
      ids.push(id)
    }
    db.close()
    fs.writeFileSync(path.join(profileDir, 'catalog-playlists.json'), JSON.stringify({
      playlists: [{ id: 'pl1', name: 'Test', tracks: [{ artist: 'Cold', title: 'Track' }] }],
    }))
    fs.writeFileSync(path.join(profileDir, 'listen.json'), JSON.stringify({ v: 2, events: [] }))
    fs.writeFileSync(path.join(profileDir, 'history.json'), '[]')
    fs.writeFileSync(path.join(profileDir, 'seed-vectors.json'), '{}')
    // Хаб работал с копией и дописал туда вектор холодного сида.
    fs.writeFileSync(path.join(hubDataDir, 'seed-vectors.json'), JSON.stringify({
      [normalizeKey('Cold', 'Track')]: { vec: [1, 0, 0, 0], source: 'preview', model: 'deezer', at: 1 },
    }))

    srv = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1')
      res.setHeader('Content-Type', 'application/json')
      if (url.pathname === '/health') return res.end(JSON.stringify({ ok: true }))
      if (url.pathname === '/wave') {
        const results = [
          { id: 'cat:' + ids[0], artist: 'Cat0', title: 'Track0', source: 'catalog', why: { similarity: 0.99 } },
          { id: 'cat:' + ids[1], artist: 'Cat1', title: 'Track1', source: 'catalog', why: { similarity: 0.92 } },
        ]
        return res.end(JSON.stringify({ results, onlineCount: 0, localCount: 0, ready: true, evidence: 1 }))
      }
      if (url.pathname === '/wave/quality') return res.end(JSON.stringify({ starts: 0, finishes: 0, skips: 0, saves: 0 }))
      res.statusCode = 404
      res.end(JSON.stringify({ error: 'not found' }))
    })
    srv.listen(0, '127.0.0.1')
    await once(srv, 'listening')
    const hubUrl = 'http://127.0.0.1:' + srv.address().port
    const out = await auditHub({
      hubUrl, profileDir, hubDataDir, embedderUrl: 'http://127.0.0.1:9',
      opts: { seeds: 1, playlists: 0, deliverySample: 0, timeoutMs: 5000, memoWaitMs: 5 },
    })
    const item = out.metrics.trackWave.items[0]
    assert.equal(item.ok, true)
    assert.equal(item.offlineReachable, false)
    assert.ok(item.offlineTop10Sim > 0.9)
    assert.ok(item.top10Percentile >= 60, 'вектор из копии хаба должен дать перцентиль топ-10, а не 0/null: ' + item.top10Percentile)
    assert.equal(out.offline.seedVectors, 0, 'исходный профиль не должен был содержать memo')
  } finally {
    if (srv) { srv.closeAllConnections?.(); await new Promise((r) => srv.close(r)) }
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('probeDeliveryTrack: 503 busy повторяется и завершается успехом', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mango-probe-test-'))
  let srv = null
  const oldCwd = process.cwd()
  try {
    const audio = path.join(root, 'track.bin')
    fs.writeFileSync(audio, Buffer.alloc(8192, 7))
    let hits = 0
    srv = http.createServer((req, res) => {
      hits++
      if (hits === 1) {
        res.writeHead(503, { 'Content-Type': 'application/json' })
        return res.end('{"busy":true}')
      }
      const data = fs.readFileSync(audio)
      res.writeHead(206, { 'Content-Type': 'audio/mp4', 'Content-Range': 'bytes 0-4095/8192', 'Content-Length': 4096 })
      res.end(data.subarray(0, 4096))
    })
    srv.listen(0, '127.0.0.1')
    await once(srv, 'listening')
    const hub = 'http://127.0.0.1:' + srv.address().port
    const ok = await probeDeliveryTrack(hub, { artist: 'A', title: 'B' }, { timeoutMs: 5000, retries: 2, retryDelayMs: 5 })
    assert.equal(ok.ok, true)
    assert.equal(ok.firstTry, false)
    assert.equal(ok.busyRetries, 1)
    assert.equal(ok.status, 206)
    assert.ok(ok.bytes >= 4096)
    assert.ok(ok.ttfbMs >= 0)
    assert.equal(hits, 2)
  } finally {
    if (srv) { srv.closeAllConnections?.(); await new Promise((r) => srv.close(r)) }
    fs.rmSync(root, { recursive: true, force: true })
    process.chdir(oldCwd)
  }
})

test('findProfileDirs: находит вложенные профили и не путает с мусором', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mango-profiles-test-'))
  try {
    const mk = (dir, files = true) => {
      fs.mkdirSync(dir, { recursive: true })
      if (files) {
        fs.writeFileSync(path.join(dir, 'catalog.db'), '')
        fs.writeFileSync(path.join(dir, 'listen.json'), '{"events":[]}')
      }
    }
    mk(path.join(root, 'user-a'))
    mk(path.join(root, 'nested', 'user-b'))
    mk(path.join(root, 'empty'), false)
    const got = findProfileDirs(root).map((p) => path.basename(p)).sort()
    assert.deepEqual(got, ['user-a', 'user-b'])
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('waveQualityFromEvents: повторяет логику /wave/quality', () => {
  const ev = [
    { type: 'start', personalWave: true, artist: 'A', title: 'One', ts: 1 },
    { type: 'finish', artist: 'A', title: 'One', ratio: 0.95, ts: 2 },
    { type: 'start', personalWave: true, artist: 'B', title: 'Two', ts: 3 },
    { type: 'skip', artist: 'B', title: 'Two', ratio: 0.1, ts: 4 },
    { type: 'start', artist: 'C', title: 'Three', ts: 5 },
    { type: 'skip', artist: 'C', title: 'Three', ratio: 0.1, ts: 6 },
  ]
  const q = waveQualityFromEvents(ev)
  assert.equal(q.starts, 2)
  assert.equal(q.finishes, 1)
  assert.equal(q.skips, 1)
  assert.equal(q.finishRate, 0.5)
  assert.equal(q.skipRate, 0.5)
})

test('buildChecks и отчёт: провалы языка/самоповтора/доставки ловятся', () => {
  const report = buildReport({
    profiles: [{
      id: 'u1', dir: '/tmp/u1', error: '',
      offline: { catalog: { totalTracks: 100, vectors: 90, ruShare: 0.1 }, onboarding: { artists: [], clusterIds: [], playlistIds: [] }, profile: null, listen: { events: 0, uniqueTracks: 0, goodTracks: 0, quickSkips: 0 }, history: { count: 0, onlineCount: 0 }, playlists: [], seedVectors: 0, libraryVectors: 0, unplayable: 0 },
      metrics: {
        playlists: [],
        trackWave: {
          source: 'history', sampled: 2, attempted: 2, ok: 2, skipped: 0,
          items: [
            { artist: 'A', title: 'Ru', seedLang: 'ru', offlineReachable: false, skipped: '', latencyMs: 4000, ok: true, count: 20, selfIndex: 0, top10Percentile: 95, langMatch: 0.2, onlineShare: 0, uniqueArtists10: 9 },
            { artist: 'B', title: 'En', seedLang: 'en', offlineReachable: true, skipped: '', latencyMs: 1000, ok: true, count: 20, selfIndex: -1, top10Percentile: 93, langMatch: 0.9, onlineShare: 0, uniqueArtists10: 9 },
          ],
        },
        personal: { resultCount: 20, top10Percentile: 93, onlineCount: 0, localCount: 0, latencyMs: 500, error: '' },
        quality: { starts: 20, finishes: 1, skips: 15, saves: 0, finishRate: 0.05, skipRate: 0.75 },
        delivery: { skipped: false, count: 2, ok: 1, firstTryOk: 1, busyAttempts: 0, successRate: 0.5, busyRate: 0, ttfbP50Ms: 5000, ttfbP90Ms: 9000, items: [] },
      },
    }],
    personas: [],
  })
  const byId = Object.fromEntries(report.checks.map((c) => [c.id, c]))
  assert.equal(byId['wave.track.lang'].status, 'fail')
  assert.equal(byId['wave.track.self'].status, 'fail')
  assert.equal(byId['wave.track.online'].status, 'fail')
  assert.equal(byId['wave.track.resolve'].status, 'pass')
  assert.equal(byId['wave.personal.finish'].status, 'fail')
  assert.equal(byId['delivery.success'].status, 'fail')
  assert.equal(report.summary.status, 'fail')
  const md = renderMarkdown(report)
  assert.match(md, /Mango Agent/)
  assert.match(md, /FAIL/)
  assert.match(formatCliSummary(report), /FAIL/)
})

test('buildChecks: быстрый скип-тест — WARN, а не FAIL по удержанию', () => {
  const report = buildReport({
    profiles: [{
      id: 'skip', dir: '/tmp/skip', error: '',
      offline: { catalog: { totalTracks: 100, vectors: 90 }, onboarding: {}, profile: null, listen: { events: 40 }, history: { count: 0 }, playlists: [], seedVectors: 0 },
      metrics: {
        playlists: [],
        trackWave: { source: 'none', sampled: 0, attempted: 0, ok: 0, skipped: 0, items: [] },
        personal: { resultCount: 20, top10Percentile: 95, onlineCount: 5, localCount: 0, latencyMs: 500, error: '' },
        quality: { starts: 20, finishes: 0, skips: 15, saves: 0, finishRate: 0, skipRate: 0.75, rapidSkips: 14 },
        delivery: { skipped: true, count: 0, items: [] },
      },
    }],
    personas: [],
  })
  const chk = report.checks.find((c) => c.id === 'wave.personal.finish')
  assert.equal(chk.status, 'warn')
  assert.match(chk.name, /скип-тест/)
  assert.match(chk.detail, /14 из 15/)
})

test('buildChecks: низкое покрытие плейлиста — WARN при живых затравках, FAIL без них', () => {
  const mk = (hubSeeds) => ({
    profiles: [{
      id: 'pl', dir: '/tmp/pl', error: '',
      offline: { catalog: { totalTracks: 100, vectors: 90 }, onboarding: {}, profile: null, listen: { events: 0 }, history: { count: 0 }, playlists: [], seedVectors: 0 },
      metrics: {
        playlists: [{
          id: 'pl1', name: 'Импорт', total: 100, reachable: 3, reachableShare: 0.03,
          catalogMatched: 3, memoMatched: 0, dominantLang: 'ru', hubSeeds, seedVectorsUsed: 3,
          latencyMs: 500, status: 200, error: '', count: 24, onlineShare: 0.25, onlineCount: 6,
          top10Percentile: 95, offlineTop10Sim: 0.8, ruShare: 0.9, langMatch: 0.95,
        }],
        trackWave: { source: 'none', sampled: 0, attempted: 0, ok: 0, skipped: 0, items: [] },
        personal: null, quality: null, delivery: { skipped: true, count: 0, items: [] },
      },
    }],
    personas: [],
  })
  const warn = buildReport(mk(4)).checks.find((c) => c.id === 'wave.playlist.pl1.coverage')
  assert.equal(warn.status, 'warn')
  assert.match(warn.detail, /затравок: 4/)
  const fail = buildReport(mk(1)).checks.find((c) => c.id === 'wave.playlist.pl1.coverage')
  assert.equal(fail.status, 'fail')
})

test('waveQualityFromEvents: считает быстрые скипы <15% отдельно', () => {
  const q = waveQualityFromEvents([
    { type: 'start', artist: 'A', title: 'One', personalWave: true, ts: 1 },
    { type: 'skip', artist: 'A', title: 'One', ratio: 0.05, ts: 2 },
    { type: 'start', artist: 'B', title: 'Two', personalWave: true, ts: 3 },
    { type: 'skip', artist: 'B', title: 'Two', ratio: 0.60, ts: 4 },
  ])
  assert.equal(q.starts, 2)
  assert.equal(q.skips, 2)
  assert.equal(q.rapidSkips, 1)
})

test('buildChecks: хороший профиль проходит все проверки', () => {
  const report = buildReport({
    profiles: [{
      id: 'ok', dir: '/tmp/ok', error: '',
      offline: { catalog: { totalTracks: 100, vectors: 90 }, onboarding: {}, profile: null, listen: { events: 0 }, history: { count: 0 }, playlists: [], seedVectors: 0 },
      metrics: {
        playlists: [],
        trackWave: {
          source: 'history', sampled: 1, attempted: 1, ok: 1, skipped: 0,
          items: [{ artist: 'A', title: 'En', seedLang: 'en', offlineReachable: true, skipped: '', latencyMs: 500, ok: true, count: 20, selfIndex: -1, top10Percentile: 95, langMatch: 1, onlineShare: 0, uniqueArtists10: 9 }],
        },
        personal: { resultCount: 20, top10Percentile: 95, onlineCount: 5, localCount: 0, latencyMs: 500, error: '' },
        quality: { starts: 20, finishes: 12, skips: 3, saves: 2, finishRate: 0.6, skipRate: 0.15 },
        delivery: { skipped: false, count: 2, ok: 2, firstTryOk: 2, busyAttempts: 0, successRate: 1, busyRate: 0, ttfbP50Ms: 4000, ttfbP90Ms: 9000, items: [] },
      },
    }],
  })
  const failed = report.checks.filter((c) => c.status === 'fail' || c.status === 'warn')
  assert.deepEqual(failed.map((c) => c.id), [])
  assert.equal(report.summary.status, 'pass')
})

test('deliveryCandidates: история важнее волны и плейлиста, локальные файлы пропускаются', () => {
  const data = {
    history: { recent: [{ artist: 'H', title: 'Hist', songId: 'local-1' }, { artist: 'H2', title: 'Hist2' }] },
    playlists: [{ id: 'p1' }],
    tracksByPlaylist: new Map([['p1', [{ artist: 'P', title: 'Pl' }]]]),
  }
  const got = deliveryCandidates(data, [{ artist: 'W', title: 'Wave' }], 3)
  assert.deepEqual(got.map((x) => x.artist + '|' + x.title), ['H2|Hist2', 'W|Wave', 'P|Pl'])
  assert.equal(got[0].origin, 'history')
})

test('parseArgs: профили, персоны, доставка', () => {
  const a = parseArgs(['--profile', 'a', '--profile=b', '--no-personas', '--seeds', '5', '--no-delivery', '--out', 'rep'])
  assert.deepEqual(a.profiles, ['a', 'b'])
  assert.equal(a.personas, false)
  assert.equal(a.seeds, 5)
  assert.equal(a.noDelivery, true)
  assert.equal(a.out, 'rep')
  assert.equal(BARS.deliverySuccess > 0.9, true)
})

test('parseYandexPlaylistRef: ссылка с ps.-префиксом, обычная, голый id', () => {
  assert.equal(
    parseYandexPlaylistRef('https://music.yandex.ru/playlists/ps.2bcb0be6-4058-4233-bbb1-8dba5d81434b?ref_id=13D9&utm_medium=share_link_tg'),
    'ps.2bcb0be6-4058-4233-bbb1-8dba5d81434b',
  )
  assert.equal(
    parseYandexPlaylistRef('https://music.yandex.ru/playlists/aa98acb8-7d7a-0332-837e-cade03f59486?utm_source=desktop'),
    'aa98acb8-7d7a-0332-837e-cade03f59486',
  )
  assert.equal(parseYandexPlaylistRef('2bcb0be6-4058-4233-bbb1-8dba5d81434b'), '2bcb0be6-4058-4233-bbb1-8dba5d81434b')
  assert.equal(parseYandexPlaylistRef('ps.2bcb0be6-4058-4233-bbb1-8dba5d81434b'), 'ps.2bcb0be6-4058-4233-bbb1-8dba5d81434b')
  assert.equal(parseYandexPlaylistRef('https://example.com/album/123'), null)
  assert.equal(parseYandexPlaylistRef(''), null)
})

test('yandexPlaylistFromJson: треки, артисты, название и стабильный id', () => {
  const json = {
    result: {
      title: 'Мой 2026',
      tracks: [
        { track: { id: 101, title: 'Не выдумывай', artists: [{ name: 'CREAM SODA' }], album: { title: 'A' }, durationMs: 201000 } },
        { track: { id: '102', title: 'Дуэт', artists: [{ name: 'A' }, { name: 'B' }], album: { title: 'B' }, durationMs: 50000 } },
        { id: 103, title: 'Без обёртки', artists: [{ name: 'C' }] },
      ],
    },
  }
  const pl = yandexPlaylistFromJson(json, 'ps.2bcb0be6-4058-4233-bbb1-8dba5d81434b')
  assert.equal(pl.id, 'ext:ps.2bcb0be6-4058-4233-bbb1-8dba5d81434b')
  assert.equal(pl.name, 'Мой 2026')
  assert.equal(pl.tracks.length, 3)
  assert.deepEqual(pl.tracks[0], { id: 'ym:101', artist: 'CREAM SODA', title: 'Не выдумывай', album: 'A', duration: 201 })
  assert.equal(pl.tracks[1].artist, 'A, B')
  assert.equal(pl.tracks[1].id, 'ym:102')
  assert.equal(pl.tracks[2].title, 'Без обёртки')
  assert.equal(pl.ymSource, 'ym:ps.2bcb0be6-4058-4233-bbb1-8dba5d81434b')
  assert.equal(yandexPlaylistFromJson({ result: { title: 'Пусто', tracks: [] } }, 'x').tracks.length, 0)
})

test('mergePlaylistStore: добавляет внешний плейлист в копию и не дублирует', () => {
  const ext = { id: 'ext:ps.x', name: 'Мой 2026', tracks: [{ id: 'ym:1', artist: 'A', title: 'T' }] }
  const store = { playlists: [{ id: 'own', name: 'свой', tracks: [] }], updatedAt: 5 }
  const once1 = mergePlaylistStore(store, [ext])
  assert.equal(once1.playlists.length, 2)
  assert.equal(once1.playlists[0].id, 'own')
  assert.equal(once1.playlists[1].id, 'ext:ps.x')
  assert.equal(once1.playlists[1].name, 'Мой 2026')
  assert.equal(once1.updatedAt, 5)
  const twice = mergePlaylistStore(once1, [ext])
  assert.equal(twice.playlists.length, 2)
  const fromArray = mergePlaylistStore([{ id: 'own', tracks: [] }], [ext])
  assert.equal(fromArray.playlists.length, 2)
  assert.deepEqual(mergePlaylistStore({ playlists: [] }, []), { playlists: [] })
})

test('auditHub: внешний плейлист (--playlist) проверяется даже без записи в профиле', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mango-agent-ext-'))
  let srv = null
  try {
    const profileDir = path.join(root, 'profile')
    fs.mkdirSync(profileDir)
    const db = openCatalog(path.join(profileDir, 'catalog.db'))
    const { id } = upsertTrack(db, { artist: 'Cat', title: 'Track', duration: 100 })
    setVector(db, id, [1, 0, 0, 0])
    db.close()
    fs.writeFileSync(path.join(profileDir, 'catalog-playlists.json'), JSON.stringify({ playlists: [] }))
    fs.writeFileSync(path.join(profileDir, 'listen.json'), JSON.stringify({ v: 2, events: [] }))
    fs.writeFileSync(path.join(profileDir, 'history.json'), '[]')
    const seen = []
    srv = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1')
      res.setHeader('Content-Type', 'application/json')
      if (url.pathname === '/health') return res.end(JSON.stringify({ ok: true }))
      if (url.pathname === '/wave-playlist') {
        seen.push(url.searchParams.get('playlistId'))
        if (url.searchParams.get('playlistId') !== 'ext:ps.demo') return res.end(JSON.stringify({ results: [] }))
        return res.end(JSON.stringify({
          seeds: 1,
          results: [{ id: 'cat:' + id, artist: 'Cat', title: 'Track', source: 'catalog', why: { similarity: 0.9 } }],
        }))
      }
      if (url.pathname === '/wave/quality') return res.end(JSON.stringify({ starts: 0, finishes: 0, skips: 0, saves: 0 }))
      res.statusCode = 404
      res.end(JSON.stringify({ error: 'not found' }))
    })
    srv.listen(0, '127.0.0.1')
    await once(srv, 'listening')
    const out = await auditHub({
      hubUrl: 'http://127.0.0.1:' + srv.address().port, profileDir, hubDataDir: profileDir,
      embedderUrl: 'http://127.0.0.1:9',
      opts: {
        seeds: 0, playlists: 0, deliverySample: 0, timeoutMs: 5000, memoWaitMs: 0,
        extraPlaylists: [{ id: 'ext:ps.demo', name: 'Мой 2026', tracks: [{ artist: 'Cold', title: 'Песня' }, { artist: 'Cold', title: 'Song' }] }],
      },
    })
    assert.deepEqual(seen, ['ext:ps.demo'])
    assert.equal(out.metrics.playlists.length, 1)
    assert.equal(out.metrics.playlists[0].name, 'Мой 2026')
    assert.equal(out.metrics.playlists[0].total, 2)
    assert.equal(out.metrics.playlists[0].count, 1)
    // ruShare — доля русских в самом плейлисте, а не в выдаче (иначе язык
    // плейлиста подменяется языком волны и проверка языка врёт).
    assert.equal(out.metrics.playlists[0].ruShare, 0.5)
    assert.equal(out.metrics.playlists[0].langMatch, 0)
    assert.equal(out.metrics.playlists[0].top5[0].title, 'Track')
  } finally {
    if (srv) { srv.closeAllConnections?.(); await new Promise((r) => srv.close(r)) }
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('parseArgs: --playlist принимает ссылку или id и повторяется', () => {
  const a = parseArgs(['--playlist', 'https://music.yandex.ru/playlists/ps.x', '--playlist=abc'])
  assert.deepEqual(a.extraPlaylists, ['https://music.yandex.ru/playlists/ps.x', 'abc'])
})
