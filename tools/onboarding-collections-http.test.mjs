import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'

test('/onboarding/collections отдаёт списки Яндекса и не падает с TDZ при инициализации пула', { timeout: 20000 }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mango-collections-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const data = path.join(root, 'data')
  fs.mkdirSync(data)
  fs.writeFileSync(path.join(data, 'catalog-playlists.json'), JSON.stringify({ playlists: [] }))
  const auth = path.join(root, 'auth.json')
  fs.writeFileSync(auth, JSON.stringify({ token: 'offline-fixture' }))
  const setup = `
    import { once } from 'node:events';
    const realFetch = globalThis.fetch.bind(globalThis);
    globalThis.fetch = async (input, init) => {
      const raw = typeof input === 'string' ? input : (input && input.url) || String(input);
      const url = new URL(raw);
      if (url.origin === 'https://api.music.yandex.net') {
        if (url.pathname === '/account/status') return Response.json({ result: { account: { uid: 613741207 } } });
        if (url.pathname === '/users/613741207/playlists/list') return Response.json({ result: [{ kind: 1001, title: 'Мой плейлист' }] });
        throw Error('playlist fixture skip: ' + url.pathname);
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
    }, { realOnboardingRoute: true });
  `
  const child = spawn(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(setup),
    fileURLToPath(new URL('./hub-server.mjs', import.meta.url)), '--test-mode'], {
    cwd: root, windowsHide: true,
    env: {
      ...process.env, MANGO_DATA_DIR: data,
      MANGO_AUDIO_CACHE: path.join(root, 'audio'), MANGO_LIBRARY: path.join(root, 'library'),
      MANGO_STAGING: path.join(root, 'staging'), MANGO_YM_TOKEN: auth, YT_WARM_MAX: '0',
      GROW_CAP: '1', YTDLP_TIMEOUT: '1', EMBEDDER_URL: 'http://127.0.0.1:9', MANGO_PLAYLIST_WARM: '',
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
    const res = await fetch(`http://127.0.0.1:${port}/onboarding/collections`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
      signal: AbortSignal.timeout(12000),
    })
    const body = await res.json()
    assert.equal(res.status, 200)
    assert.equal(body.error, undefined, 'маршрут не должен возвращать ошибку коллекции: ' + JSON.stringify(body) + ' / ' + stderr.slice(-500))
    assert.deepEqual((body.lists || []).map((l) => l.title), ['Мне нравится', 'Мой плейлист'])
  } finally {
    try { child.stdin.end() } catch { /* уже закрыт */ }
    await ended
  }
})
