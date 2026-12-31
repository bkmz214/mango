import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'

test('/yandex-taste: статус, импорт сигналов, очистка и истёкшая сессия', { timeout: 30000 }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mango-ym-taste-http-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const data = path.join(root, 'data')
  fs.mkdirSync(data)
  fs.writeFileSync(path.join(data, 'catalog-playlists.json'), JSON.stringify({ playlists: [] }))
  fs.writeFileSync(path.join(data, 'history.json'), '[]')
  fs.writeFileSync(path.join(data, 'taste-onboarding.json'), 'null')
  const auth = path.join(root, 'auth.json')
  fs.writeFileSync(auth, JSON.stringify({ token: 'offline-fixture' }))
  const failFlag = path.join(root, 'fail.flag')
  const setup = `
    import { once } from 'node:events';
    import fs from 'node:fs';
    const realFetch = globalThis.fetch.bind(globalThis);
    const track = (id, title, artist) => ({
      id, title, artists: [{ name: artist }], albums: [{ title: 'Album' }], durationMs: 180000, available: true,
    });
    globalThis.fetch = async (input, init = {}) => {
      const raw = typeof input === 'string' ? input : (input && input.url) || String(input);
      const url = new URL(raw);
      if (url.origin === 'https://api.music.yandex.net') {
        if (fs.existsSync(process.env.MANGO_TEST_FAIL_FLAG)) return Response.json({ error: 'unauthorized' }, { status: 401 });
        if (url.pathname === '/account/status') return Response.json({ result: { account: { uid: 777 } } });
        if (url.pathname === '/music-history') {
          return Response.json({ result: { historyTabs: [{ date: '2026-12-12', items: [{ tracks: [
            { type: 'track', data: { fullModel: track('501', 'Fresh', 'Fresh Artist') } },
            { type: 'track', data: { itemId: { trackId: 'old-1' } } },
          ] }] }] } });
        }
        if (url.pathname === '/music-history/items') {
          if (init.method !== 'POST') return Response.json({ error: 'method' }, { status: 405 });
          return Response.json({ result: { items: [{ type: 'track', data: { fullModel: track('old-1', 'Old', 'Old Artist') } }] } });
        }
        if (url.pathname === '/users/777/likes/artists/page') {
          return Response.json({ result: { artists: [{ id: '1', name: 'ShadowReiker', genres: ['electronic'] }], pager: { total: 1 } } });
        }
        if (url.pathname === '/users/777/likes/albums/page') {
          return Response.json({ result: { albums: [{ id: 'al1', timestamp: 1700000000 }], pager: { total: 1 } } });
        }
        if (url.pathname === '/albums/al1/with-tracks') {
          return Response.json({ result: { id: 'al1', title: 'BOLOTO', artists: [{ name: 'Skurt' }, { name: 'bratishkin' }], volumes: [[
            { id: 11, title: 'One', artists: [{ name: 'Skurt' }], durationMs: 120000 },
            { id: 12, title: 'Two', artists: [{ name: 'bratishkin' }], durationMs: 121000 },
          ]] } });
        }
        if (url.pathname === '/users/777/dislikes/artists') return Response.json({ result: { artists: [{ id: '9', name: 'Nope' }] } });
        throw Error('Unexpected Yandex fixture route: ' + url.pathname);
      }
      if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') return realFetch(input, init);
      throw Error('Unexpected external fetch in offline test: ' + raw);
    };
    globalThis.__ytBootWarm = 1;
    globalThis.__firstSeed = { done: true, error: 'тестовый режим' };
    globalThis.__mangoTestListen = Object.assign(async server => {
      server.listen(0, '127.0.0.1'); await once(server, 'listening');
      process.stdout.write('OFFLINE-PORT ' + server.address().port + '\\n');
      process.stdin.resume(); await once(process.stdin, 'end');
      server.closeAllConnections(); server.close(); process.exit(0);
    }, { realYandexTasteRoute: true });
  `
  const child = spawn(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(setup),
    fileURLToPath(new URL('./hub-server.mjs', import.meta.url)), '--test-mode'], {
    cwd: root, windowsHide: true,
    env: {
      ...process.env, MANGO_DATA_DIR: data, MANGO_YM_TOKEN: auth, MANGO_TEST_FAIL_FLAG: failFlag,
      MANGO_AUDIO_CACHE: path.join(root, 'audio'), MANGO_LIBRARY: path.join(root, 'library'),
      MANGO_STAGING: path.join(root, 'staging'), YT_WARM_MAX: '0', GROW_CAP: '1', YTDLP_TIMEOUT: '1',
      EMBEDDER_URL: 'http://127.0.0.1:9', MANGO_PLAYLIST_WARM: '',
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
    const base = 'http://127.0.0.1:' + port
    const call = async (route, method = 'GET') => {
      const res = await fetch(base + route, { method, signal: AbortSignal.timeout(15000) })
      return { status: res.status, body: await res.json() }
    }

    const empty = await call('/yandex-taste')
    assert.equal(empty.status, 200, JSON.stringify(empty.body) + ' / ' + stderr.slice(-500))
    assert.equal(empty.body.authed, true)
    assert.equal(empty.body.imported, false)
    assert.equal(empty.body.events, 0)
    assert.deepEqual(empty.body.counts, {
      fetchedAt: 0, historyEntries: 0, historyTracks: 0, likedArtists: 0, likedAlbums: 0, dislikedArtists: 0,
    })

    const imported = await call('/yandex-taste/import', 'POST')
    assert.equal(imported.status, 200, JSON.stringify(imported.body) + ' / ' + stderr.slice(-500))
    assert.equal(imported.body.ok, true)
    assert.equal(imported.body.imported, true)
    assert.equal(imported.body.state, 'ok')
    assert.equal(imported.body.fetchedAt > 0, true)
    assert.deepEqual({
      historyEntries: imported.body.counts.historyEntries,
      historyTracks: imported.body.counts.historyTracks,
      likedArtists: imported.body.counts.likedArtists,
      likedAlbums: imported.body.counts.likedAlbums,
      dislikedArtists: imported.body.counts.dislikedArtists,
    }, { historyEntries: 2, historyTracks: 2, likedArtists: 1, likedAlbums: 1, dislikedArtists: 1 })
    // 2 истории + 1 любимый артист + 2 артиста альбома + 1 дизлайк.
    assert.equal(imported.body.events, 6)

    const file = path.join(data, 'yandex-taste.json')
    assert.equal(fs.existsSync(file), true)
    const stored = fs.readFileSync(file, 'utf8')
    assert.equal(stored.includes('offline-fixture'), false, 'токен не должен попадать в файл импорта')
    const state = JSON.parse(stored)
    assert.equal(state.history.length, 2)
    assert.deepEqual(state.likedAlbums[0].artists, ['Skurt', 'bratishkin'])
    assert.deepEqual(state.likedAlbums[0].tracks.map((x) => x.title), ['One', 'Two'])
    assert.equal(state.dislikedArtists[0].name, 'Nope')

    const again = await call('/yandex-taste')
    assert.equal(again.body.imported, true)
    assert.equal(again.body.events, 6)
    assert.equal(again.body.fetchedAt, imported.body.fetchedAt)

    const cleared = await call('/yandex-taste/clear', 'POST')
    assert.equal(cleared.status, 200)
    assert.equal(cleared.body.ok, true)
    assert.equal(cleared.body.imported, false)
    assert.equal(cleared.body.events, 0)
    assert.equal(cleared.body.counts.historyEntries, 0)
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).fetchedAt, 0)

    fs.writeFileSync(failFlag, '1')
    const expired = await call('/yandex-taste/import', 'POST')
    assert.equal(expired.status, 400)
    assert.match(expired.body.error, /Сессия Яндекса истекла/)
    const afterExpired = await call('/yandex-taste')
    assert.equal(afterExpired.body.state, 'expired')
    assert.equal(afterExpired.body.imported, false)
  } finally {
    try { child.stdin.end() } catch { /* уже закрыт */ }
    await ended
  }
})
