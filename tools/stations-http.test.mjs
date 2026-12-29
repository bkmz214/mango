import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { openCatalog, upsertTrack } from './catalog.mjs'

test('station list follows an empty and then partially populated catalog before cache expiry', { timeout: 15000 }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mango-stations-'))
  const data = path.join(root, 'data')
  fs.mkdirSync(data)
  const db = openCatalog(path.join(data, 'catalog.db'))
  const setup = `
    import { once } from 'node:events';
    import net from 'node:net';
    net.Socket.prototype.connect = () => { throw Error('Unexpected outgoing socket'); };
    globalThis.fetch = async input => {
      if (new URL(input).pathname.endsWith('/getAlbumList2')) return Response.json({'subsonic-response':{albumList2:{album:[]}}});
      throw Error('Unexpected outgoing fetch');
    };
    globalThis.__ytBootWarm = 1;
    globalThis.__mangoTestListen = Object.assign(async server => {
      server.listen(0, '127.0.0.1'); await once(server, 'listening');
      process.stdout.write('OFFLINE-PORT ' + server.address().port + '\\n');
      process.stdin.resume(); await once(process.stdin, 'end');
      server.closeAllConnections(); server.close(); process.exit(0);
    }, { realStationsRoute: true });
  `
  const child = spawn(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(setup),
    fileURLToPath(new URL('./hub-server.mjs', import.meta.url)), '--test-mode'], {
    cwd: root, windowsHide: true, env: { ...process.env, MANGO_DATA_DIR: data,
      MANGO_AUDIO_CACHE: path.join(root, 'audio'), MANGO_LIBRARY: path.join(root, 'library'),
      MANGO_STAGING: path.join(root, 'staging'), MANGO_YM_TOKEN: path.join(root, 'fixture-auth.json') },
  })
  const ended = once(child, 'close')
  let stderr = ''
  child.stderr.on('data', chunk => { stderr += chunk })
  try {
    const port = await (async () => {
      let output = ''
      for await (const chunk of child.stdout) {
        output += chunk
        const match = /OFFLINE-PORT (\d+)/.exec(output)
        if (match) return match[1]
      }
      throw Error('Hub did not start: ' + stderr)
    })()
    const url = `http://127.0.0.1:${port}/stations`
    const ids = async () => {
      const reply = await fetch(url, { signal: AbortSignal.timeout(5000) })
      assert.equal(reply.status, 200)
      return (await reply.json()).results.map(row => row.id)
    }
    assert.deepEqual(await ids(), [])
    upsertTrack(db, { artist: 'Fixture artist', title: 'Workout fixture', genre: 'Dance' })
    const partial = await ids()
    assert.ok(partial.includes('activity:Для тренировки'))
    assert.ok(!partial.includes('activity:Для сна'))
    for (let i = 0; i < 20; i++) upsertTrack(db, { artist: 'Fixture artist', title: `Quiet fixture ${i}`, genre: 'Ambient' })
    const ready = await ids()
    for (const id of ['activity:Для тренировки', 'activity:Для сна', 'activity:Для работы', 'genre:Ambient']) {
      assert.ok(ready.includes(id), `expected ${id} after catalog changes`)
    }
  } finally {
    child.stdin.end()
    const timer = setTimeout(() => child.kill(), 1000)
    try { await ended } finally { clearTimeout(timer); db.close(); fs.rmSync(root, { recursive: true, force: true }) }
  }
})
