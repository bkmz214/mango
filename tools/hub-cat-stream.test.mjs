import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { createServer as netServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { openCatalog, normalizeKey } from './catalog.mjs'

async function freePort() {
  const s = netServer()
  s.listen(0, '127.0.0.1')
  await once(s, 'listening')
  const p = s.address().port
  await new Promise(r => s.close(r))
  return p
}

async function waitHub(base, timeoutMs = 20000) {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    try {
      const r = await fetch(base + '/health')
      if (r.status === 200) return
    } catch {}
    await new Promise(r => setTimeout(r, 150))
  }
  throw new Error('тестовый хаб не поднялся на ' + base)
}

test('hub: cat:NNN отдаёт превью через /audio вместо YM_HTTP_400, история хранит preview, /delete-file принимает относительный путь', { timeout: 60000 }, async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'mango-cat-hub-'))
  const dirs = ['data', 'audio', 'library', 'staging'].map(n => join(tmp, n))
  dirs.forEach(d => mkdirSync(d, { recursive: true }))
  const port = await freePort()
  const base = `http://127.0.0.1:${port}`
  const script = fileURLToPath(new URL('./hub-server.mjs', import.meta.url))

  // Локальный «iTunes» для превью: отвечает 200/206 с сигнатурой m4a (ftyp).
  const m4a = Buffer.concat([Buffer.from([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20]), Buffer.alloc(4096, 7)])
  const stub = createServer((req, res) => {
    const range = req.headers.range
    if (range) {
      const m = /bytes=(\d+)-(\d*)/.exec(range)
      const start = Number(m?.[1] || 0)
      const end = m?.[2] ? Number(m[2]) : m4a.length - 1
      res.writeHead(206, { 'content-type': 'audio/mp4', 'content-range': `bytes ${start}-${end}/${m4a.length}`, 'content-length': end - start + 1 })
      res.end(m4a.subarray(start, end + 1))
      return
    }
    res.writeHead(200, { 'content-type': 'audio/mp4', 'content-length': m4a.length })
    res.end(m4a)
  })
  stub.listen(0, '127.0.0.1')
  await once(stub, 'listening')
  const previewUrl = `http://127.0.0.1:${stub.address().port}/preview66.m4a`

  const child = spawn(process.execPath, [script], {
    cwd: tmp, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      MANGO_HUB_PORT: String(port),
      MANGO_DATA_DIR: join(tmp, 'data'),
      MANGO_AUDIO_CACHE: join(tmp, 'audio'),
      MANGO_LIBRARY: join(tmp, 'library'),
      MANGO_STAGING: join(tmp, 'staging'),
    },
  })
  child.stdout.resume()
  child.stderr.resume()
  const done = once(child, 'exit')

  try {
    await waitHub(base)
    const db = openCatalog(join(tmp, 'data', 'catalog.db'))
    const ins = db.prepare('INSERT OR REPLACE INTO tracks (id, deezer_id, artist, title, preview_url, cover_url, key, added_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    ins.run(66, 'it:6806867849', 'Axeldbp', 'Hardstyle', previewUrl, 'https://example.com/c66.jpg', normalizeKey('Axeldbp', 'Hardstyle'), Date.now())
    ins.run(77, 'it:77', 'NoPreviewBand', 'NoPreviewSong', null, null, normalizeKey('NoPreviewBand', 'NoPreviewSong'), Date.now())
    db.close()

    // 1) /stream-url?id=cat:66 — 200 с превью и прокси /audio, а не YM_HTTP_400.
    const r66 = await fetch(base + '/stream-url?id=cat:66')
    assert.equal(r66.status, 200)
    assert.match(r66.headers.get('content-type') || '', /application\/json/)
    const j66 = await r66.json()
    assert.equal(j66.preview, true)
    assert.equal(j66.source, 'preview')
    assert.ok(String(j66.url).includes('/audio?u='), 'url ведёт через /audio прокси хаба: ' + JSON.stringify(j66))
    const audioRes = await fetch(j66.url, { headers: { Range: 'bytes=0-15' } })
    assert.equal(audioRes.status, 206)
    assert.match(audioRes.headers.get('content-type') || '', /audio\/mp4/)
    const buf = Buffer.from(await audioRes.arrayBuffer())
    assert.equal(buf.subarray(4, 8).toString('ascii'), 'ftyp')

    // 2) Строка каталога без превью и без точного Яндекса — понятный код, не YM_HTTP_400.
    const r77 = await fetch(base + '/stream-url?id=cat:77')
    assert.equal(r77.status, 200)
    const j77 = await r77.json()
    assert.equal(j77.code, 'CAT_NO_SOURCE')
    assert.equal(j77.unavailable, true)

    // 3) /history: preview подмешивается из каталога для старой записи и сохраняется из POST.
    const postH = await fetch(base + '/history', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ artist: 'Axeldbp', title: 'Hardstyle', source: 'catalog' }) })
    assert.equal(postH.status, 200)
    const hist = await (await fetch(base + '/history')).json()
    assert.equal(hist.results[0].preview, previewUrl)

    const customPrev = 'https://example.com/custom.m4a'
    await fetch(base + '/history', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ artist: 'Other', title: 'CustomPrev', preview: customPrev }) })
    const hist2 = await (await fetch(base + '/history')).json()
    assert.equal(hist2.results[0].preview, customPrev)

    // 4) /delete-file: относительный путь удаляет файл из библиотеки, ../ и абсолютный путь вне неё блокируются.
    const libDir = join(tmp, 'library')
    const relFile = join(libDir, 'test - track.mp3')
    writeFileSync(relFile, 'dummy-audio')
    const outside = join(tmp, 'outside.mp3')
    writeFileSync(outside, 'keep-me')

    const delOk = await fetch(base + '/delete-file?path=' + encodeURIComponent('test - track.mp3'), { method: 'POST', body: '{}' })
    assert.equal(delOk.status, 200)
    assert.equal((await delOk.json()).ok, true)
    assert.equal(existsSync(relFile), false)

    const delOut = await fetch(base + '/delete-file?path=' + encodeURIComponent('../outside.mp3'), { method: 'POST', body: '{}' })
    assert.equal(delOut.status, 400)
    const delAbs = await fetch(base + '/delete-file?path=' + encodeURIComponent(outside), { method: 'POST', body: '{}' })
    assert.equal(delAbs.status, 400)
    assert.equal(existsSync(outside), true)
  } finally {
    try { stub.closeAllConnections(); stub.close() } catch {}
    if (child.exitCode === null && child.signalCode === null) {
      try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }) } catch {}
    }
    await Promise.race([done, new Promise(r => setTimeout(r, 5000))])
    rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
})
