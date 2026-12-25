import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createListenStore } from './listen-store.mjs'
import { snapshotTasteEvents } from './profile-taste.mjs'

const start = { type: 'start', artist: 'Тест', title: 'Весна', ts: 1800000000000 }

test('keeps station, playback flags and version identity without copying local IDs', () => {
  const rows = [
    { ...start, ytId: 'abcdefghij1', pos: 0, dur: 180, selected: true },
    { ...start, ytId: 'abcdefghij2', station: 'artist:Тест', preview: true, ratio: 1 },
    { ...start, personalWave: true },
  ]
  assert.deepEqual(snapshotTasteEvents(rows.map(row => ({ ...row, key: 'cat:7', catalogId: 7, songId: 'local' }))), rows)
  assert.throws(() => snapshotTasteEvents([{ ...start, ytId: '../bad' }]))
  assert.throws(() => snapshotTasteEvents([{ ...start, preview: 'false' }]))
})

test('strict backup reads v2 and legacy journals and never renames broken input', t => {
  const dir = mkdtempSync(fileURLToPath(new URL('./profile-test-', import.meta.url)))
  t.after(() => rmSync(dir, { recursive: true }))
  const file = join(dir, 'listen.json')
  const store = createListenStore(file)
  assert.deepEqual(store.snapshot(), [])
  const rows = [{ ...start, pos: null, dur: null, ratio: null, ymId: null, station: '' }]
  assert.equal(store.write({ events: rows }), 1)
  assert.deepEqual(snapshotTasteEvents(store.snapshot()), [start])
  writeFileSync(file, JSON.stringify(rows))
  assert.deepEqual(store.snapshot(), rows)
  for (const raw of ['{', '{}', '{"v":3,"events":[]}']) {
    writeFileSync(file, raw)
    assert.throws(() => store.snapshot())
    assert.equal(readFileSync(file, 'utf8'), raw)
  }
})
