import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTransfer, sameRecording, transferSuffix } from './ym-transfer.mjs'

const song = { artist: 'A', title: 'Песня', album: 'Альбом', duration: 180 }
const catalog = { id: 'pl', name: 'Плейлист', tracks: [
  { ...song, id: 'ym:123', url: 'untrusted' },
  { ...song, id: '123', title: 'Песня (Remix)' },
  { ...song, id: 'yt:ABCDEFGHIJK', title: 'Песня (Live)' },
  { ...song, id: 'dz:4', artist: 'B' },
] }
const request = { playlistId: 'pl', title: 'Плейлист', trackIds: ['123', 'ym:123', '123', 'yt:ABCDEFGHIJK', 'dz:4'] }
function setup(t, download) {
  const dir = mkdtempSync(join(tmpdir(), 'playlist-download-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return () => createTransfer({ dir, jobs: new Map(), download, scan: async () => {}, exists: async tr => tr.id === 'dz:4',
    getCatalogPlaylist: id => id === catalog.id ? catalog : null })
}

test('playlist queue uses only catalog metadata, ordered IDs and skips local files', async t => {
  const calls = []
  const q = setup(t, async track => calls.push(track))()
  assert.deepEqual(q.startPlaylist({ ...request, tracks: [{ url: 'ignored' }] }, 'j'), { jobId: 'j', count: 4 })
  await q.wait()
  assert.deepEqual(calls.map(tr => tr.id), ['123', 'ym:123', 'yt:ABCDEFGHIJK'])
  assert.equal(calls[0].title, 'Песня (Remix)')
  assert.equal(calls[1].url, undefined)
  assert.equal(calls[2].album, 'Альбом')
  assert.equal(q.status().skipped, 1)
  assert.equal(q.status().done, 4)
  assert.equal(q.status().playlistId, 'pl')
  assert.equal(transferSuffix(calls[1]), ' [ym-123]')
  assert.equal(transferSuffix({ id: '123' }), ' [ym-123]')
  assert.match(transferSuffix(calls[0]), /^ \[cat-[a-f0-9]{20}\]$/)
  assert.equal(transferSuffix(calls[2]), ' [yt-4142434445464748494a4b]')
  assert.ok(sameRecording(calls[1], { path: 'name [ym-123].mp3' }))
  assert.ok(!sameRecording(calls[0], { ...calls[0], path: 'name [ym-123].mp3' }))
  assert.ok(!sameRecording(calls[2], { ...calls[2], path: 'name [yt-6162636465666768696a6b].mp3' }))
})

test('invalid selection cannot launch a batch, active and paused imports are preserved', async t => {
  const q = setup(t, async () => {})()
  for (const patch of [{ playlistId: 'other' }, { trackIds: ['cat:ym:123'] }, { trackIds: [] }, { trackIds: ['123', 'missing'] }, { trackIds: [123] }, { trackIds: null }]) {
    assert.throws(() => q.startPlaylist({ ...request, ...patch }, 'invalid'))
    assert.equal(q.status().status, 'idle')
  }
  q.start({ title: 'YM', sourceId: 'ym:1:1', tracks: [{ ...song, id: '123' }] }, 'active', 'old')
  assert.throws(() => q.startPlaylist(request, 'second'), /импорт/)
  q.control('pause')
  await q.wait()
  assert.throws(() => q.startPlaylist(request, 'third'), /импорт/)
  assert.equal(q.status().playlistId, 'old')
})

test('mixed catalog IDs survive restart and retry without redownloading successes', async t => {
  const calls = []
  const open = setup(t, async track => {
    calls.push(track.id)
    if (calls.length === 1) q.control('pause')
    if (calls.length === 2) throw new Error('network')
  })
  let q = open()
  q.startPlaylist(request, 'first')
  await q.wait()
  q = open()
  q.control('resume')
  await q.wait()
  assert.equal(q.status().failed, 1)
  q.control('retry')
  await q.wait()
  assert.deepEqual(calls, ['123', 'ym:123', 'yt:ABCDEFGHIJK', 'ym:123'])
  assert.equal(q.status().failed, 0)
})

test('отмена убирает задачу из общего списка jobs и не оставляет ложный status:error', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'playlist-cancel-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const jobs = new Map()
  let release
  const gate = new Promise(r => { release = r })
  const q = createTransfer({ dir, jobs, download: async () => { await gate }, scan: async () => {}, exists: async () => false,
    getCatalogPlaylist: id => id === catalog.id ? catalog : null })
  q.startPlaylist(request, 'cancel-me')
  await new Promise(r => setTimeout(r, 10))
  assert.ok(jobs.has('cancel-me'))
  q.control('cancel')
  release()
  await q.wait()
  assert.equal(q.status().status, 'idle')
  assert.ok(![...jobs.values()].some(j => j.log === 'Импорт отменён' || j.status === 'error' && j.title === 'Плейлист'),
    'в jobs осталась отменённая задача с ошибкой: ' + JSON.stringify([...jobs.values()]))
})

test('ошибки скачивания содержат причину сбоя, а retry сбрасывает текст исправленных ошибок', async t => {
  let failNext = true
  const q = setup(t, async track => {
    if (track.id === 'ym:123' && failNext) throw new Error('HTTP 403 при загрузке с Яндекса')
  })()
  q.startPlaylist(request, 'errs')
  await q.wait()
  const s = q.status()
  assert.equal(s.failed, 1)
  assert.ok(s.errors.some(e => e.includes('HTTP 403 при загрузке с Яндекса') && e.includes('Песня')), JSON.stringify(s.errors))
  failNext = false
  q.control('retry')
  await q.wait()
  assert.equal(q.status().failed, 0)
  assert.deepEqual(q.status().errors, [])
})
