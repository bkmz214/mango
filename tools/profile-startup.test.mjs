import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, readdirSync, rmSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

test('isolated Hub recovers interrupted profile before serving health', { timeout: 20000 }, async t => {
  const cwd = mkdtempSync(fileURLToPath(new URL('./startup-test-', import.meta.url)))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const prelude = new URL('./hub-test-mode.mjs', import.meta.url).href
  const journal = new URL('./profile-journal.mjs', import.meta.url).href
  const setup = `
    import '${prelude}'
    import { beginHubRestore } from '${journal}'
    import { writeFileSync } from 'node:fs'
    import { join } from 'node:path'
    const dir = process.env.MANGO_DATA_DIR
    if (!globalThis.__mangoTestListen || dir !== join(process.cwd(), 'data')) throw Error('not isolated')
    writeFileSync(join(dir, 'searches.json'), JSON.stringify(['Прежний запрос']))
    const id = beginHubRestore(dir, join(dir, 'catalog-playlists.json'), {
      searches: ['Замена'], events: [], history: [], dislikes: [], playlists: [],
    })
    writeFileSync(join(dir, 'test-id'), id)`
  const script = fileURLToPath(new URL('./hub-server.mjs', import.meta.url))
  const child = spawn(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(setup), script, '--test-mode', '--test-profile'], { cwd, windowsHide: true })
  const done = once(child, 'exit')
  child.stderr.resume()
  try {
    const line = await Promise.race([once(child.stdout, 'data').then(([data]) => String(data)), done.then(() => '')])
    assert.match(line, /^MANGO-TEST \d+\n$/)
    const dir = join(cwd, readdirSync(cwd)[0], 'data')
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'searches.json'), 'utf8')), ['Прежний запрос'])
    assert.equal(existsSync(join(dir, '.mango-profile-restore-v1.json')), false)
    assert.equal(existsSync(join(dir, 'listen.json')), false)
    const response = await fetch(`http://127.0.0.1:${Number(line.split(' ')[1])}/health`)
    assert.equal((await response.json()).ok, true)
    const id = readFileSync(join(dir, 'test-id'), 'utf8')
    const url = `http://127.0.0.1:${Number(line.split(' ')[1])}/profile/decision`
    const post = { method: 'POST', body: JSON.stringify({ id }) }
    const decision = await fetch(url, post)
    assert.equal(decision.status, 200)
    assert.deepEqual(await decision.json(), { id, decision: 'rollback' })
    assert.equal((await fetch(url, { ...post, headers: { Origin: 'http://localhost' } })).status, 403)
    assert.equal((await fetch(url, { ...post, body: '{}' })).status, 400)
    const call = (action, body) => fetch(new URL('/profile/' + action, url), { method: 'POST', body: JSON.stringify(body) })
    const snapshot = await call('snapshot', {})
    assert.equal(snapshot.status, 200)
    const current = await snapshot.json()
    assert.deepEqual(current.searches, ['Прежний запрос'])
    const grant = randomUUID()
    const request = { grant, songs: [], lists: [] }
    assert.notEqual((await call('begin', request)).status, 200)
    const stage = join(dir, `.mango-restore-${grant}.json`)
    const incoming = { ...current, searches: ['После'], localLikes: [], localSongs: [] }
    const prepare = expected => writeFileSync(stage, JSON.stringify({ expected, incoming }))
    prepare({ ...current, searches: [] })
    assert.notEqual((await call('begin', request)).status, 200)
    prepare(current)
    const started = await call('begin', request)
    assert.equal(started.status, 200)
    const op = await started.json()
    assert.equal(existsSync(stage), false)
    assert.equal((await call('snapshot', {})).status, 409)
    assert.equal((await call('commit', { id: randomUUID() })).status, 409)
    assert.equal((await call('rollback', { id: op.id })).status, 200)
    assert.deepEqual(await (await call('snapshot', {})).json(), current)
    prepare(current)
    const next = await (await call('begin', request)).json()
    assert.equal((await call('commit', { id: next.id })).status, 200)
    assert.deepEqual((await (await call('snapshot', {})).json()).searches, ['После'])
    assert.equal((await (await call('decision', { id: next.id })).json()).decision, 'committed')
  } finally {
    child.stdin.end()
    await done
  }
})
