import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { openCatalog, setVector, upsertTrack } from './catalog.mjs'
import { buildOnboardingProfile, saveProfile } from './onboarding.mjs'

test('first 20 use the imported taste even after a different listening history', { timeout: 20000 }, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mango-first-wave-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const data = path.join(root, 'data')
  fs.mkdirSync(data)
  // All sources and the playlist store are isolated from the installed profile.
  const db = openCatalog(path.join(data, 'catalog.db'))
  const ids = [[], [], [], []]
  for (let group = 0; group < ids.length; group++) {
    for (let i = 0; i < 28; i++) {
      const duration = group === 0 && i < 3 ? 201.5 : null
      const { id } = upsertTrack(db, { artist: `Fixture ${group}-${i}`, title: `Song ${group}-${i}`, duration })
      const vec = [0, 0, 0, 0]; vec[group] = 1
      setVector(db, id, vec)
      ids[group].push(id)
    }
  }
  const profile = buildOnboardingProfile(db, { playlistIds: [ids[0][0], ids[1][0]] })
  db.close()
  assert.ok(profile.vec?.[0] > 0 && profile.vec?.[1] > 0)
  saveProfile(path.join(data, 'taste-onboarding.json'), profile)
  const playlistFile = path.join(data, 'catalog-playlists.json')
  fs.writeFileSync(playlistFile, JSON.stringify({ playlists: [] }))
  fs.writeFileSync(path.join(data, 'library-vectors.json'), JSON.stringify({
    LibraryFixture_near: { artist:'Fixture Near', title:'Local neighbour', vec:[1,0,0,0] },
    LibraryFixture_far: { artist:'Fixture Far', title:'Local outsider', vec:[0,0,1,0] },
  }))
  const fixtureAuth = path.join(root, 'fixture-auth.json')
  fs.writeFileSync(fixtureAuth, JSON.stringify({ token: 'offline-fixture' }))
  const setup = `
    import { once } from 'node:events';
    import net from 'node:net';
    net.Socket.prototype.connect = function () { throw Error('Outbound socket in offline test'); };
    globalThis.fetch = async input => {
      const url = new URL(input);
      if (url.pathname.endsWith('/getAlbumList2')) {
        return Response.json({ 'subsonic-response': { albumList2: { album: [{ id: 'fixture' }] } } });
      }
      if (url.pathname.endsWith('/getAlbum')) {
        const song = [[0, 'wrong', 245], [0, 'exact', 202], [1, 'short', 150], [2, 'similar-a', 201], [2, 'similar-b', 202], [3, 'unknown', 202]]
          .map(([i, id, duration]) => ({ id: 'LibraryFixture_' + id, artist: 'Fixture 0-' + i, title: 'Song 0-' + i, duration, size: 1000 }));
        song.push({id:'LibraryFixture_near',artist:'Fixture Near',title:'Local neighbour',size:1000},
          {id:'LibraryFixture_far',artist:'Fixture Far',title:'Local outsider',size:1000});
        return Response.json({ 'subsonic-response': { album: { song } } });
      }
      if (url.origin === 'https://itunes.apple.com' && url.pathname === '/lookup') {
        return Response.json({ results: [{ trackId: 101, trackTimeMillis: 201500, artistName: 'Fixture artist', trackName: 'Fixture recording' }] });
      }
      if (url.href === 'https://api.deezer.com/track/103') {
        return Response.json({ id: 103, duration: 202, artist: { name: 'Fixture artist' }, title: 'Fixture Deezer' });
      }
      if (url.origin === 'https://api.music.yandex.net' && url.pathname === '/search') {
        if (url.searchParams.get('text') === 'Fixture Band, Fixture Producer & Fixture Duo Demo (feat. Riko Blaze)') {
          const title = 'Demo';
          const artists = ['Fixture Band', 'Fixture Producer', 'Fixture Duo', 'Ricko Blaze'].map(name => ({ name }));
          return Response.json({ result: { tracks: { results: [
            { id: 73, title, version: 'feat. Riko Blaze; Remix', artists, durationMs: 208000 },
            { id: 74, title, version: 'feat. Riko Blaze', artists, durationMs: 208000 },
          ] } } });
        }
        const title = url.searchParams.get('text').replace('Fixture artist ', '');
        if (title === 'Fixture no stream') return new Response(null, { status: 503 });
        const item = { title, artists: [{ name: 'Fixture artist' }] };
        return Response.json({ result: { tracks: { results: [
          { ...item, id: 70, durationMs: 145000 },
          { ...item, id: 71, title: title + ' (Slowed)', durationMs: 202000 },
          { ...item, id: 72, durationMs: 202000 },
        ] } } });
      }
      if (url.href === 'https://api.music.yandex.net/tracks/72/download-info') {
        return Response.json({ result: [{ codec: 'mp3', downloadInfoUrl: 'https://fixture.invalid/info' }] });
      }
      if (url.href === 'https://api.music.yandex.net/tracks/74/download-info') {
        return Response.json({ result: [{ codec: 'mp3', downloadInfoUrl: 'https://fixture.invalid/guest-info' }] });
      }
      if (url.href === 'https://fixture.invalid/info') return new Response('<host>fixture.invalid</host><s>test</s><ts>1</ts><path>/exact</path>');
      if (url.href === 'https://fixture.invalid/guest-info') return new Response('<host>fixture.invalid</host><s>test</s><ts>1</ts><path>/with-guest</path>');
      throw Error('Unexpected fetch in offline test');
    };
    globalThis.__ytBootWarm = 1;
    globalThis.__firstSeed = { done: true, error: 'векторы: тестовый отказ анализа' };
    globalThis.__mangoTestListen = Object.assign(async server => {
      server.listen(0, '127.0.0.1'); await once(server, 'listening');
      process.stdout.write('OFFLINE-PORT ' + server.address().port + '\\n');
      process.stdin.resume(); await once(process.stdin, 'end');
      server.closeAllConnections(); server.close(); process.exit(0);
    }, { realWaveRoute: true, realOnboardingRoute: true });
  `
  const child = spawn(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(setup),
    fileURLToPath(new URL('./hub-server.mjs', import.meta.url)), '--test-mode'], {
    cwd: root, windowsHide: true, env: { ...process.env, MANGO_DATA_DIR: data,
      MANGO_AUDIO_CACHE: path.join(root, 'audio'), MANGO_LIBRARY: path.join(root, 'library'),
      MANGO_STAGING: path.join(root, 'staging'), MANGO_YM_TOKEN: fixtureAuth, YT_WARM_MAX: '0' },
  })
  const ended = once(child, 'close')
  let stderr = ''
  child.stderr.on('data', chunk => { stderr += chunk })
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
    const wave = async () => {
      const res = await fetch(`http://127.0.0.1:${port}/wave?online=0&onboarding=1&limit=20&novelty=0&salt=42`, { signal: AbortSignal.timeout(6000) })
      assert.equal(res.status, 200)
      const reply = await res.json()
      assert.equal(reply.results.length, 20, JSON.stringify(reply))
      return reply.results.map(t => t.id)
    }
    const first = await wave()
    const assertRecordingMatch = row => {
      const index = ids[0].slice(0, 4).indexOf(Number(row.id?.slice(4)))
      if (index < 0) return
      assert.equal(row.duration, index < 3 ? 201.5 : undefined, 'carry catalog duration through the rank worker')
      assert.equal(row.songId, index === 0 ? 'LibraryFixture_exact' : undefined,
        'use a local file only for a unique compatible recording')
    }
    for (const onboarding of [false, true]) {
      const params = new URLSearchParams({ limit: '4', novelty: '0', salt: '42', local: '0', online: '0' })
      if (onboarding) params.set('onboarding', '1')
      for (let group = 0; group < ids.length; group++) {
        for (let i = group === 0 ? 4 : 0; i < ids[group].length; i++) params.append('exclude', `Fixture ${group}-${i}|Song ${group}-${i}`)
      }
      const checked = await (await fetch(`http://127.0.0.1:${port}/wave?online=0&${params}`, { signal: AbortSignal.timeout(6000) })).json()
      assert.deepEqual(checked.results.map(row => row.id).sort(), ids[0].slice(0, 4).map(id => `cat:${id}`).sort())
      checked.results.forEach(assertRecordingMatch)
    }
    const unconfirmed = await fetch(`http://127.0.0.1:${port}/stream-url?exactRecording=1&id=${first[0]}`, { signal: AbortSignal.timeout(2000) })
    assert.equal(unconfirmed.status, 200)
    assert.equal((await unconfirmed.json()).code, 'CAT_NO_SOURCE')
    const legacy = openCatalog(path.join(data, 'catalog.db'))
    try {
      const guest = upsertTrack(legacy, { artist: 'Fixture Band, Fixture Producer & Fixture Duo', title: 'Demo (feat. Riko Blaze)', duration: 208.012 })
      const guestReply = await (await fetch(`http://127.0.0.1:${port}/stream-url?exactRecording=1&id=cat:${guest.id}`, { signal: AbortSignal.timeout(4000) })).json()
      assert.equal(guestReply.url, 'https://fixture.invalid/get-mp3/test/1/with-guest')
      for (const [sourceId, title, expected] of [['it:101', 'Fixture recording', 201.5], ['it:102', 'Fixture alternate', null], ['103', 'Fixture Deezer', 202]]) {
        const { id } = upsertTrack(legacy, { deezer_id: sourceId, artist: 'Fixture artist', title, preview_url: 'https://fixture.invalid/silent' })
        const reply = await (await fetch(`http://127.0.0.1:${port}/stream-url?exactRecording=1&id=cat:${id}`, { signal: AbortSignal.timeout(4000) })).json()
        assert.equal(legacy.prepare('SELECT * FROM tracks WHERE id = ?').get(id).duration, expected)
        if (expected === null) assert.equal(reply.code, 'CAT_NO_SOURCE')
        else assert.equal(reply.url, 'https://fixture.invalid/get-mp3/test/1/exact')
      }
    } finally { legacy.close() }
    const noStream = openCatalog(path.join(data, 'catalog.db'))
    try {
      const { id } = upsertTrack(noStream, { artist: 'Fixture artist', title: 'Fixture no stream', duration: 202, preview_url: 'https://fixture.invalid/silent' })
      const response = await fetch(`http://127.0.0.1:${port}/stream-url?exactRecording=1&id=cat:${id}`, { signal: AbortSignal.timeout(4000) })
      const reply = await response.json()
      assert.equal(reply.preview, true, 'the preview must never be marked as a full recording')
      assert.equal(reply.source, 'preview')
    } finally { noStream.close() }
    const tasteGroups = ids.slice(0, 2).map(group => new Set(group.map(id => `cat:${id}`)))
    assert.ok(tasteGroups.every(group => first.some(id => group.has(id))))
    assert.ok(first.every(id => tasteGroups.some(group => group.has(id))))
    const old = ids.slice(2).flat().map((id, i) => ({ type: 'like', catalogId: id,
      artist: `Fixture ${2 + Math.floor(i / 28)}-${i % 28}`, title: `Song ${2 + Math.floor(i / 28)}-${i % 28}`,
      ts: Date.now() - 20 * 86400000 + i * 60000 }))
    fs.writeFileSync(path.join(data, 'listen.json'), JSON.stringify({ v: 2, events: old }))
    assert.deepEqual(await wave(), first)
    const ordinary = await fetch(`http://127.0.0.1:${port}/wave?online=0&limit=20&novelty=0&salt=42&local=0`, { signal: AbortSignal.timeout(6000) })
    assert.equal(ordinary.status, 200)
    const next = (await ordinary.json()).results
    assert.equal(next.length, 20)
    // 2.3.23: старые лайки намеренно возвращаются в обычную волну как личные
    // треки, но рекомендации (не personal) по-прежнему должны следовать
    // сохранённому уточнению вкуса, а не старой истории.
    const fromOldTaste = next.filter(track => !track.personal && !tasteGroups.some(group => group.has(track.id))).length
    assert.equal(fromOldTaste, 0, 'old listening history must not override the saved refinement on the next launch')
    // Keep the new likes outside the recent-play exclusion window so the test
    // measures learning, not the deliberate suppression of just-heard tracks.
    const profileFile = path.join(data, 'taste-onboarding.json')
    const saved = JSON.parse(fs.readFileSync(profileFile, 'utf8'))
    fs.writeFileSync(profileFile, JSON.stringify({ ...saved, ts: Math.floor((Date.now() - 30 * 86400000) / 1000) }))
    const learned = await fetch(`http://127.0.0.1:${port}/wave?online=0&limit=20&novelty=0&salt=42&local=0`, { signal: AbortSignal.timeout(6000) })
    assert.equal(learned.status, 200)
    assert.ok((await learned.json()).results.some(track => !track.personal && !tasteGroups.some(group => group.has(track.id))), 'new listening must still influence the wave')
    // A weak artist-only profile points the wrong way; the imported collection
    // supplies several confirmed recordings, while the recommendations stay new.
    const known = ids[0].slice(0, 8)
    fs.writeFileSync(profileFile, JSON.stringify({ ...saved, evidence: 3, artists: 1, vec: [0, 0, 1, 0] }))
    fs.writeFileSync(path.join(data, 'onboarding.json'), JSON.stringify({ artists: ['Fixture 2-0'] }))
    fs.writeFileSync(playlistFile, JSON.stringify({ playlists: [{ id: 'ym:fixture', ymSource: 'ym:fixture', tracks: known.map((id, i) => ({ id: `ym:${id}`, artist: `Fixture 0-${i}`, title: `Song 0-${i}` })) }] }))
    const exclusions = new URLSearchParams({ onboarding: '1', limit: '20', novelty: '0', salt: '42', online: '0' })
    known.forEach((_, i) => exclusions.append('exclude', `Fixture 0-${i}|Song 0-${i}`))
    const basedOnCollection = await (await fetch(`http://127.0.0.1:${port}/wave?online=0&${exclusions}`, { signal: AbortSignal.timeout(6000) })).json()
    const newFromCollection = new Set(ids[0].slice(8).map(id => `cat:${id}`))
    assert.ok(basedOnCollection.results.filter(row => newFromCollection.has(row.id)).length >= 12,
      'first wave should use saved playlist recordings to find new tracks despite a weak unrelated artist profile')
    const mixed = [0, 1].flatMap(group => ids[group].slice(0, 8).map((id,i) => ({ id:`ym:${id}`, artist:`Fixture ${group}-${i}`, title:`Song ${group}-${i}` })))
    fs.writeFileSync(playlistFile, JSON.stringify({ playlists:[{id:'ym:mixed',ymSource:'ym:mixed',tracks:mixed}] }))
    const mixedWave = await (await fetch(`http://127.0.0.1:${port}/wave?online=0&onboarding=1&limit=20&novelty=0&salt=42`, { signal: AbortSignal.timeout(6000) })).json()
    const top = mixedWave.results.slice(0, 20)
    const savedNames = new Set(mixed.map(t=>t.title))
    assert.equal(top.length, 20)
    assert.ok(top.every(t=>!savedNames.has(t.title)), 'discovery must not replay the saved tracks')
    assert.ok(tasteGroups.every(group=>top.some(t=>group.has(t.id))), 'both directions should be represented in the first batch')
    const averaged = openCatalog(path.join(data, 'catalog.db'))
    try {
      for (let i = 0; i < 20; i++) {
        const { id } = upsertTrack(averaged, { artist: `Averaged ${i}`, title: `Not a neighbour ${i}` })
        setVector(averaged, id, [.707,.707,0,0])
      }
    } finally { averaged.close() }
    const openings = []
    const tails = []
    for (const salt of [42,70,99]) {
      const reply = await (await fetch(`http://127.0.0.1:${port}/wave?online=0&onboarding=1&limit=20&novelty=1&salt=${salt}`, { signal: AbortSignal.timeout(6000) })).json()
      assert.equal(reply.results.length,20)
      const head = reply.results.slice(0,3)
      assert.ok(head.every(t=>tasteGroups.some(group=>group.has(t.id))), 'novelty must not put averaged decoys in the opening')
      assert.ok(tasteGroups.every(group=>head.some(t=>group.has(t.id))), 'the opening must include both listening directions')
      openings.push(head.map(t=>t.id).join(','))
      tails.push(reply.results.slice(3).map(t=>t.id).join(','))
    }
    assert.equal(new Set(openings).size, 1, 'novelty must not shuffle the close opening')
    assert.ok(new Set(tails).size > 1, 'the rest of the batch should still vary')
    fs.writeFileSync(path.join(data, 'listen.json'), JSON.stringify({ v: 2, events: [] }))
    const fromPlaylist = await (await fetch(`http://127.0.0.1:${port}/wave?online=0&limit=20&novelty=1&salt=42&local=0`, { signal: AbortSignal.timeout(6000) })).json()
    // Личные треки (лайки/плейлисты) в обычной волне могут стоять и в начале;
    // вкусовые рекомендации проверяем по не-personal части очереди.
    const ordinaryRecommendations = fromPlaylist.results.filter(t=>!t.personal)
    const ordinaryHead = ordinaryRecommendations.slice(0,3)
    assert.equal(ordinaryHead.length,3)
    assert.ok(ordinaryHead.every(t=>!savedNames.has(t.title) && tasteGroups.some(group=>group.has(t.id))),
      'a cold ordinary start should use the current collection rather than the weak saved artist profile')
    assert.ok(tasteGroups.every(group=>ordinaryHead.some(t=>group.has(t.id))))
    assert.equal(fromPlaylist.results.length,20)
    assert.ok(fromPlaylist.results.filter(t=>!t.personal).every(t=>!savedNames.has(t.title) && tasteGroups.some(group=>group.has(t.id))),
      'the ordinary queue must still use the same taste after the opening')
    const withLocal = await (await fetch(`http://127.0.0.1:${port}/wave?online=0&limit=20&novelty=1&salt=42&local=0.25`, { signal: AbortSignal.timeout(6000) })).json()
    assert.deepEqual(withLocal.results.filter(t=>!t.personal && t.source==='local').map(t=>t.songId),['LibraryFixture_near'],
      'allow sound-checked local discoveries but reject a local recording outside the same taste')
    const more = new URLSearchParams({limit:'12',novelty:'1',salt:'99',local:'0',online:'0',previous:JSON.stringify(['Fixture 1-8','Song 1-8'])})
    // Exhaust one direction entirely, but leave enough neighbours in the other.
    for (let i=0;i<28;i++) more.append('exclude',`Fixture 0-${i}|Song 0-${i}`)
    for (const t of fromPlaylist.results) more.append('exclude',`${t.artist}|${t.title}`)
    const nextBatch = await (await fetch(`http://127.0.0.1:${port}/wave?online=0&${more}`, { signal: AbortSignal.timeout(6000) })).json()
    const unavailable = new Set([...savedNames,...fromPlaylist.results.map(t=>t.title)])
    const available = ids[1].slice(8).filter((_,i)=>!unavailable.has(`Song 1-${i+8}`))
    assert.equal(nextBatch.results.length,Math.min(12,available.length))
    // Личные треки из плейлиста возвращаются в обычную волну отдельно;
    // вкусовой добор проверяем по рекомендациям.
    const nextRecommendations = nextBatch.results.filter(t=>!t.personal)
    assert.ok(nextRecommendations.length > 0)
    assert.ok(nextRecommendations.every(t=>tasteGroups[1].has(t.id) && !unavailable.has(t.title)),
      'top-up must use the remaining taste direction, not unrelated groups, saved tracks or queued tracks')
    for (let i=0;i<28;i++) more.append('exclude',`Fixture 1-${i}|Song 1-${i}`)
    const exhausted = await (await fetch(`http://127.0.0.1:${port}/wave?online=0&${more}`, { signal: AbortSignal.timeout(6000) })).json()
    assert.deepEqual(exhausted.results,[], 'do not silently replace exhausted taste with arbitrary catalog tracks')
    // A cold import can have no catalog matches and only a weak artist signal.
    // After excluding already queued songs, leave the two close candidates intact.
    fs.writeFileSync(playlistFile, JSON.stringify({ playlists: [{tracks:[{id:'ym:1',artist:'Not in catalog',title:'Unseen (Slowed)'}]}] }))
    const sparse = new URLSearchParams({ onboarding: '1', limit: '20', novelty: '0.3', salt: '42', online: '0' })
    for (let i = 2; i < ids[2].length; i++) sparse.append('exclude', `Fixture 2-${i}|Song 2-${i}`)
    const sparseWave = await (await fetch(`http://127.0.0.1:${port}/wave?online=0&${sparse}`, { signal: AbortSignal.timeout(6000) })).json()
    assert.deepEqual(sparseWave.results.map(row => row.id).sort(), ids[2].slice(0, 2).map(id => `cat:${id}`).sort(),
      'a weak import must not fill the first Wave with distant recordings')
    const empty = openCatalog(path.join(data, 'catalog.db'))
    try { empty.exec('DELETE FROM vectors') } finally { empty.close() }
    const idle = await (await fetch(`http://127.0.0.1:${port}/wave?online=0&${exclusions}`, { signal: AbortSignal.timeout(6000) })).json()
    assert.equal(idle.catalogPreparing, false, 'an idle Hub with no scheduled seed must not report progress')
    assert.match(idle.error, /анализ треков/, 'the first wave should explain a stopped catalog analysis')

    const get = async route => (await fetch(`http://127.0.0.1:${port}/onboarding/${route}`, { signal: AbortSignal.timeout(2000) })).json()
    const cold = (await get('clusters')).clusters.find(tile => tile.tag === 'ambient')
    assert.ok(cold, 'a new user can select a genre before catalog seeding')
    const seeded = openCatalog(path.join(data, 'catalog.db'))
    try {
      const { id } = upsertTrack(seeded, { artist: 'Fixture', title: 'Ambient', tag: cold.tag })
      setVector(seeded, id, [1, 0, 0, 0])
    } finally { seeded.close() }
    const submit = async requestId => (await fetch(`http://127.0.0.1:${port}/onboarding/choice`, {
      method: 'POST', body: JSON.stringify({ requestId, clusterIds: [], tags: [cold.tag], artists: [] }), signal: AbortSignal.timeout(2000),
    })).json()
    const requestId = 'offline-fixture-1'
    await submit(requestId)
    const finished = await get('progress')
    assert.equal(finished.saved, true)
    assert.deepEqual((await get('status')).choice.tags, ['ambient'])
    await submit(requestId)
    assert.deepEqual(await get('progress'), finished, 'retrying a lost response must not run the job again')
    assert.equal(finished.requestId, requestId)
    await submit('offline-fixture-2')
    assert.equal((await get('progress')).requestId, 'offline-fixture-2')
  } finally {
    child.stdin.end()
    const timer = setTimeout(() => child.kill(), 1000)
    try { await ended } finally { clearTimeout(timer) }
  }
})
