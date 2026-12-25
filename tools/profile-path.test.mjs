import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

test('playlist storage follows the selected profile; migration preserves newer files and original', async t => {
  const root = mkdtempSync(fileURLToPath(new URL('./profile-path-', import.meta.url)))
  t.after(() => rmSync(root, { recursive: true }))
  const profile = join(root, 'profile')
  const legacy = join(root, 'legacy')
  mkdirSync(legacy)
  process.env.MANGO_DATA_DIR = profile
  delete process.env.CATALOG_PLAYLISTS
  const { migrateLegacyDataDir } = await import('./config.mjs')
  const { storePath, registerPlaylist, listPlaylists } = await import('./catalog-playlists.mjs')
  const name = 'catalog-playlists.json'
  const original = join(legacy, name)
  const current = join(profile, name)
  assert.equal(storePath(), current)
  registerPlaylist('one', 'Старый', original)
  const bytes = readFileSync(original)
  assert.equal(migrateLegacyDataDir(legacy, profile), 1)
  assert.deepEqual(readFileSync(current), bytes)
  registerPlaylist('two', 'Новый')
  assert.equal(migrateLegacyDataDir(legacy, profile), 0)
  assert.deepEqual(listPlaylists().map(row => row.id), ['one', 'two'])
  assert.deepEqual(readFileSync(original), bytes)
  process.env.CATALOG_PLAYLISTS = join(root, 'explicit.json')
  assert.equal(storePath(), process.env.CATALOG_PLAYLISTS)
  assert.equal(storePath(original), original)
  assert.equal(existsSync(storePath()), false)
})
