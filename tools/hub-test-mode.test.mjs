import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

test('isolated Hub: loopback, cached audio and gain only, EOF shutdown', { timeout: 12000 }, async () => {
  const tmp = fileURLToPath(new URL('../.tmp/', import.meta.url))
  mkdirSync(tmp, { recursive: true })
  const cwd = mkdtempSync(resolve(tmp, 'test-mode-'))
  const script = fileURLToPath(new URL('./hub-server.mjs', import.meta.url))
  const prelude = new URL('./hub-test-mode.mjs', import.meta.url).href
  const child = spawn(process.execPath, ['--import', prelude, script, '--test-mode'], {
    cwd, windowsHide: true, env: { ...process.env, MANGO_HUB_PORT: '4540' },
  })
  const done = once(child, 'exit')
  try {
    const [line] = await once(child.stdout, 'data')
    const port = Number(/^MANGO-TEST (\d+)\n$/.exec(String(line))?.[1])
    assert.ok(port > 0 && ![4540,4533,8090,46731].includes(port))
    const base = `http://127.0.0.1:${port}`
    const health = await fetch(base + '/health')
    assert.equal(health.status, 200)
    const state = await health.json()
    assert.equal(state.ok, true)
    assert.ok(Number.isInteger(state.schemaSupported))
    assert.equal(state.schemaVersion, state.schemaSupported)
    assert.deepEqual(state.services, {})
    assert.equal((await fetch(base + '/wave')).status, 404)
    assert.equal((await fetch(base + '/health', { method: 'POST' })).status, 404)
    assert.equal(readdirSync(cwd).length, 1)
    assert.deepEqual(readdirSync(resolve(cwd, readdirSync(cwd)[0])).sort(), ['audio','data','library','staging'])
    const audio = resolve(cwd, readdirSync(cwd)[0], 'audio', 'yt')
    mkdirSync(audio,{ recursive:true })
    const id = 'JZ57ETBzXo8'
    const url = base + '/yt-audio?ytId=' + id
    assert.equal((await fetch(url)).status, 404)
    writeFileSync(resolve(audio, `video.${Buffer.from(id).toString('hex')}.webm`), 'abcdef')
    const r = await fetch(url, {headers:{Range:'bytes=2-4'}})
    assert.equal(r.status, 206)
    assert.equal(r.headers.get('content-type'), 'audio/webm')
    assert.equal(await r.text(), 'cde')
    const gain = base + '/yt-gain?title=test&ytId=' + id
    assert.equal((await fetch(base + '/yt-gain?title=test')).status, 404)
    const file = resolve(audio, `video.${Buffer.from(id).toString('hex')}.webm`)
    writeFileSync(file, Buffer.alloc(150000))
    const neutral = await fetch(gain)
    assert.equal(neutral.status, 200)
    assert.equal((await neutral.json()).factor, 1)
    writeFileSync(file + '.json', JSON.stringify({lufs:-10,tp:-2}))
    const measured = await (await fetch(gain)).json()
    assert.equal(measured.lufs, -10)
    assert.ok(measured.factor < 1)
  } finally {
    child.stdin.end()
    assert.deepEqual(await done, [0, null])
  }
})
