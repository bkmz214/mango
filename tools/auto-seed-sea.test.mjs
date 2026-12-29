import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { bundle, sea } from './build-hub-exe.mjs'

test('packed Hub automatically seeds an empty catalog before asking for embeddings', { skip: process.platform !== 'win32', timeout: 30000 }, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mango-auto-seed-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const data = path.join(root, 'data')
  fs.writeFileSync(path.join(root, 'seeds.txt'), '# EDM\nsynthetic seed query\n')
  const file = await bundle({ tmp: root })
  const prelude = `
    const offlineNet = await import('node:net');
    offlineNet.Socket.prototype.connect = () => { throw Error('Network disabled in regression test'); };
    const realListen = offlineNet.Server.prototype.listen;
    offlineNet.Server.prototype.listen = function (port, host, callback) {
      return realListen.call(this, 0, host, callback);
    };
    const realTimeout = globalThis.setTimeout;
    globalThis.setTimeout = (callback, ms, ...args) => realTimeout(callback, callback.name === 'autoSeedTick' ? 1 : ms, ...args);
    globalThis.fetch = async input => {
      const url = new URL(input);
      if (url.origin === 'https://itunes.apple.com' && url.searchParams.get('term') === 'synthetic seed query') {
        return Response.json({results: [{trackId: 11, trackName: 'Synthetic Track', artistName: 'Fixture Artist', trackTimeMillis: 60000, previewUrl: 'https://fixture.invalid/silent'}]});
      }
      if (url.origin === 'http://127.0.0.1:1' && url.pathname === '/resume') process.exit(0);
      throw Error('Unexpected fetch in offline test');
    };
    realTimeout(() => process.exit(17), 10000).unref();
  `
  fs.writeFileSync(file, prelude + fs.readFileSync(file, 'utf8').replace(/^#![^\n]*\n/, ''))
  const exe = sea(file, path.join(root, 'mango-hub.exe'), { tmp: root })
  const run = spawnSync(exe, [], { cwd: root, windowsHide: true, encoding: 'utf8', timeout: 16000,
    env: { ...process.env, MANGO_DATA_DIR: data, MANGO_AUDIO_CACHE: path.join(root, 'audio'),
      MANGO_LIBRARY: path.join(root, 'library'), MANGO_STAGING: path.join(root, 'staging'),
      EMBEDDER_URL: 'http://127.0.0.1:1' },
  })
  assert.equal(run.status, 0, `${run.error || ''}\n${run.stdout}\n${run.stderr}`)
  const db = new DatabaseSync(path.join(data, 'catalog.db'), { readOnly: true })
  try {
    assert.equal(db.prepare('SELECT title FROM tracks').get()?.title, 'Synthetic Track')
  } finally { db.close() }
})
