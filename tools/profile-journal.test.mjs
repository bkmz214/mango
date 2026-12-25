import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beginHubRestore, finishHubRestore, recoverHubRestore, hubRestoreDecision } from './profile-journal.mjs'

function setup(t) {
  const dir = mkdtempSync(fileURLToPath(new URL('./journal-test-', import.meta.url)))
  t.after(() => rmSync(dir, { recursive: true }))
  const file = name => join(dir, name)
  const read = name => readFileSync(file(name), 'utf8')
  const original = '{ "v": 2, "events": [] }\n'
  writeFileSync(file('listen.json'), original)
  writeFileSync(file('catalog.db'), 'untouched')
  const profile = { events: [{ type: 'like' }], searches: ['Солнце'], history: [], dislikes: [], playlists: [] }
  const check = () => {
    assert.equal(read('listen.json'), original)
    for (const name of ['history.json', 'searches.json', 'catalog-playlists.json', 'dislikes.json']) assert.equal(existsSync(file(name)), false)
    assert.equal(read('catalog.db'), 'untouched')
  }
  return { dir, file, read, profile, check }
}

test('restart before commit restores exact previous bytes and removes only newly introduced profile files', t => {
  const { dir, file, read, profile, check } = setup(t)
  beginHubRestore(dir, file('catalog-playlists.json'), profile)
  assert.deepEqual(JSON.parse(read('listen.json')), { v: 2, events: profile.events })
  assert.throws(() => beginHubRestore(dir, file('catalog-playlists.json'), profile))
  assert.equal(recoverHubRestore(dir), true)
  check()
  assert.equal(recoverHubRestore(dir), false)
})

test('fresh launch leaves missing profile absent; conflicting changes stop recovery before writes', t => {
  const { dir, file, profile, read } = setup(t)
  assert.equal(recoverHubRestore(file('missing')), false)
  assert.equal(existsSync(file('missing')), false)
  beginHubRestore(dir, file('catalog-playlists.json'), profile)
  const pending = read('listen.json')
  writeFileSync(file('dislikes.json'), '[{"title":"external"}]')
  assert.throws(() => recoverHubRestore(dir), /изменён/)
  assert.equal(read('listen.json'), pending)
  assert.equal(read('dislikes.json'), '[{"title":"external"}]')
  assert.ok(existsSync(file('.mango-profile-restore-v1.json')))
})

test('a lost commit reply does not cause WebView to roll back a committed Hub profile', t => {
  const { dir, file, profile } = setup(t)
  const id = beginHubRestore(dir, file('catalog-playlists.json'), profile)
  assert.equal(hubRestoreDecision(dir, id), 'pending')
  finishHubRestore(dir, id)
  assert.equal(recoverHubRestore(dir), false)
  assert.equal(hubRestoreDecision(dir, id), 'committed')
  const next = beginHubRestore(dir, file('catalog-playlists.json'), profile)
  assert.equal(recoverHubRestore(dir), true)
  assert.equal(hubRestoreDecision(dir, next), 'rollback')
  assert.equal(hubRestoreDecision(dir, id), 'committed')
})

test('interrupt after second replacement rolls back all stores', t => {
  const { dir, file, profile, check } = setup(t)
  let writes = 0
  assert.throws(() => beginHubRestore(dir, file('catalog-playlists.json'), profile, () => {
    if (++writes === 2) throw new Error('disk full')
  }), /disk full/)
  assert.equal(writes, 2)
  check()
})

test('commit keeps new state across restart and a stale operation cannot commit the next one', t => {
  const { dir, file, profile, read } = setup(t)
  const id = beginHubRestore(dir, file('catalog-playlists.json'), profile)
  finishHubRestore(dir, id)
  assert.equal(recoverHubRestore(dir), false)
  assert.deepEqual(JSON.parse(read('searches.json')), profile.searches)
  assert.deepEqual(JSON.parse(read('catalog-playlists.json')), { playlists: [] })
  beginHubRestore(dir, file('catalog-playlists.json'), { ...profile, searches: [] })
  assert.throws(() => finishHubRestore(dir, id))
  recoverHubRestore(dir)
  assert.deepEqual(JSON.parse(read('searches.json')), profile.searches)
})

test('refuses non-file targets and unexpected playlist locations before writing', t => {
  const { dir, file, profile, check } = setup(t)
  assert.throws(() => beginHubRestore(dir, file('catalog.db'), profile))
  check()
  mkdirSync(file('dislikes.json'))
  assert.throws(() => beginHubRestore(dir, file('catalog-playlists.json'), profile))
  assert.equal(recoverHubRestore(dir), false)
})
