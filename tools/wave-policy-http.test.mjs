import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { openCatalog, setVector, upsertTrack } from './catalog.mjs'

test('Wave 2.0: /wave отдаёт waveId/arm/policy, /listen обновляет качество по рукам', { timeout: 30000 }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mango-wave-policy-http-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const data = path.join(root, 'data')
  fs.mkdirSync(data)
  const db = openCatalog(path.join(data, 'catalog.db'))
  const A = []
  const B = []
  const add = (artist, title, vec, out) => {
    const { id } = upsertTrack(db, { artist, title, duration: 180 })
    setVector(db, id, vec)
    out.push({ id, artist, title })
    return id
  }
  for (let i = 0; i < 20; i += 1) add(`Alpha ${i}`, `A song ${i}`, [1, 0, 0, 0], A)
  for (let i = 0; i < 20; i += 1) add(`Beta ${i}`, `B song ${i}`, [0, 1, 0, 0], B)
  db.close()
  const now = Date.now()
  const events = []
  // Два направления с подтверждённым вкусом и активной сессией.
  for (let i = 0; i < 5; i += 1) {
    events.push({ ts: now - 3600e3 + i * 1000, type: 'finish', key: `cat:${A[i].id}`, catalogId: A[i].id, artist: A[i].artist, title: A[i].title, dur: 180, pos: 180, ratio: 1 })
  }
  for (let i = 0; i < 3; i += 1) {
    events.push({ ts: now - 3000e3 + i * 1000, type: 'finish', key: `cat:${B[i].id}`, catalogId: B[i].id, artist: B[i].artist, title: B[i].title, dur: 180, pos: 180, ratio: 1 })
  }
  fs.writeFileSync(path.join(data, 'listen.json'), JSON.stringify({ v: 2, events }))
  fs.writeFileSync(path.join(data, 'history.json'), '[]')
  fs.writeFileSync(path.join(data, 'taste-onboarding.json'), 'null')
  const setup = `
    import { once } from 'node:events';
    const realFetch = globalThis.fetch.bind(globalThis);
    globalThis.fetch = async (input, init = {}) => {
      const raw = typeof input === 'string' ? input : (input && input.url) || String(input);
      const url = new URL(raw);
      if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') return realFetch(input, init);
      throw Error('Offline test: ' + raw);
    };
    globalThis.__ytBootWarm = 1;
    globalThis.__firstSeed = { done: true, error: 'векторы: тестовый отказ анализа' };
    globalThis.__mangoTestListen = Object.assign(async server => {
      server.listen(0, '127.0.0.1'); await once(server, 'listening');
      process.stdout.write('OFFLINE-PORT ' + server.address().port + '\\n');
      process.stdin.resume(); await once(process.stdin, 'end');
      server.closeAllConnections(); server.close(); process.exit(0);
    }, { realWaveRoute: true, realAudioRoute: true, realPlaylistRoute: true });
  `
  const child = spawn(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(setup),
    fileURLToPath(new URL('./hub-server.mjs', import.meta.url)), '--test-mode'], {
    cwd: root, windowsHide: true,
    env: {
      ...process.env, MANGO_DATA_DIR: data,
      MANGO_AUDIO_CACHE: path.join(root, 'audio'), MANGO_LIBRARY: path.join(root, 'library'),
      MANGO_STAGING: path.join(root, 'staging'), YT_WARM_MAX: '0', GROW_CAP: '1', YTDLP_TIMEOUT: '1',
      WAVE_CATALOG_MIN: '10', EMBEDDER_URL: 'http://127.0.0.1:9',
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
    const waveRes = await fetch(base + '/wave?limit=12&novelty=0.3&salt=42&online=0&local=0', { signal: AbortSignal.timeout(12000) })
    const wave = await waveRes.json()
    assert.equal(waveRes.status, 200, JSON.stringify(wave).slice(0, 300))
    assert.equal(typeof wave.waveId, 'string')
    assert.ok(wave.results.length > 0, 'волна не должна быть пустой: ' + JSON.stringify(wave).slice(0, 300))
    assert.ok(wave.policy && wave.policy.v === 2, 'в ответе должен быть план Wave 2.0')
    const shareSum = wave.policy.clusters.reduce((sum, c) => sum + c.share, 0)
    assert.ok(Math.abs(shareSum - 1) < 1e-9, 'доли направлений в /wave нормализованы: ' + shareSum)
    for (const item of wave.results) {
      assert.equal(item.waveId, wave.waveId)
      assert.ok(Number.isInteger(item.slot))
      assert.ok(item.arm && item.arm.armKey && item.arm.bucket && item.arm.source, 'у каждого слота есть рука: ' + JSON.stringify(item.arm))
      assert.ok(['твоё направление', 'новое направление', 'под текущий настрой'].includes(item.reason), 'причина слота видна в выдаче: ' + item.reason)
      if (item.why) assert.equal(item.why.mode, item.arm.bucket === 'core' ? 'core' : item.arm.bucket)
    }
    assert.ok(wave.results.every((r) => r.source === 'catalog'))
    const target = wave.results[0]
    assert.ok(target.arm.armKey.startsWith('catalog:'))
    const policyFile = path.join(data, 'wave-policy.json')
    const stored = JSON.parse(fs.readFileSync(policyFile, 'utf8'))
    assert.ok(stored.pending.some((p) => p.waveId === wave.waveId && p.key && p.armKey === target.arm.armKey))
    assert.ok(Math.abs(stored.clusters.reduce((sum, c) => sum + c.share, 0) - 1) < 1e-9, 'состояние хранит нормализованные доли')
    const post = async (body) => {
      const r = await fetch(base + '/listen', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      assert.equal(r.status, 200)
      return r.json()
    }
    await post({ type: 'start', key: target.id, artist: target.artist, title: target.title, pos: 0, dur: 180, personalWave: true })
    await post({ type: 'like', key: target.id, artist: target.artist, title: target.title, pos: 0, dur: 0 })
    // Скип после лайка не должен штрафовать руку.
    await post({ type: 'skip', key: target.id, artist: target.artist, title: target.title, pos: 2, dur: 180 })
    const qRes = await fetch(base + '/wave/quality', { signal: AbortSignal.timeout(4000) })
    const quality = await qRes.json()
    assert.equal(qRes.status, 200)
    assert.ok(quality.policy && quality.policy.byArm, 'quality должен содержать разрез по рукам')
    const arm = quality.policy.byArm[target.arm.armKey]
    assert.ok(arm, 'рука цели есть в качестве: ' + Object.keys(quality.policy.byArm).join(','))
    assert.ok(arm.liked >= 1, 'лайк засчитан руке')
    assert.equal(arm.quickSkips, 0, 'скип после лайка не штрафует')
    assert.ok(quality.policy.totals.liked >= 1)
    assert.ok(Object.keys(quality.byArm).length >= 1)
  } finally {
    try { child.stdin.end() } catch { /* уже закрыт */ }
    const timer = setTimeout(() => child.kill(), 1000)
    try { await ended } finally { clearTimeout(timer) }
  }
})
