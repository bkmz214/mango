import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createTransfer, parsePlaylist, playlistPath, parseSong, songPath, sameRecording, selectTracks } from './ym-transfer.mjs'

const rows = Array.from({ length: 1500 }, (_, i) => ({ track: { id: i + 1, artists: [{ name: 'Исполнитель' }, { name: 'Гость' }], title: 'Трек ' + i, durationMs: 105300, version: i ? '' : 'Remix', albums: [{ title: 'Альбом' }] } }))
const playlist = () => parsePlaylist({ title: 'Микс', uid: 12, kind: 77, tracks: rows, trackCount: 1500 }, '/users/foo/playlists/77')

test('preview keeps 1500 entries in order, versions, artist credits and stable source', () => {
  const p = playlist()
  assert.equal(p.count, 1500)
  assert.equal(p.sourceId, 'ym:12:77')
  assert.deepEqual(p.tracks.map(t => t.id), rows.map(r => String(r.track.id)))
  assert.equal(p.tracks[0].title, 'Трек 0 (Remix)')
  assert.equal(p.tracks[0].artist, 'Исполнитель, Гость')
  assert.equal(p.tracks[0].duration, 105)
  assert.equal(p.tracks[0].album, 'Альбом')
  assert.equal(parsePlaylist({ trackCount: 1501, tracks: rows }, 'p').omitted, 1)
  assert.throws(() => parsePlaylist({ tracks: [] }, 'p'), /пуст/)
  assert.throws(() => selectTracks(selectTracks(p, { limit: 14 }), { mode: 'download', limit: 15 }), /14 треков/)
  assert.throws(() => parsePlaylist({ tracks: [{ id: 1 }] }, 'p'))
  assert.equal(playlistPath('https://music.yandex.ru/users/foo/playlists/77?utm=test'), '/users/foo/playlists/77')
  assert.throws(() => playlistPath('https://other.invalid/users/foo/playlists/77'))
})

test('missing #27 cannot abort the other 1499 or pull #28 into the first 27', () => {
  const tracks = rows.slice()
  tracks[26] = { id:27 }
  const p = parsePlaylist({tracks},'p')
  assert.deepEqual(p.missing,[27])
  assert.equal(p.count,1499)
  assert.equal(p.tracks[26].id,'28')
  const body={mode:'download',sourceId:p.sourceId,limit:27,trackIds:[...p.tracks.slice(0,26).map(t=>t.id),null]}
  assert.equal(selectTracks(p,body).count,26)
  assert.throws(()=>selectTracks(parsePlaylist({tracks:rows},'p'),body),/изменился/)
})

test('retry only incomplete numeric IDs, match by ID and report unavailable tracks', async () => {
  const { recoverPlaylist } = await import('./ym-transfer.mjs')
  const pl = {tracks:[{id:1},null,{id:3},rows[3]]}
  const p = await recoverPlaylist(pl,'p',async ids=>{
    assert.deepEqual(ids,['1','3'])
    return [{...rows[2].track,available:false},rows[1].track]
  })
  assert.deepEqual(p.missing,[1,2,3])
  assert.deepEqual(p.tracks.map(t=>t.id),['4'])
  const partial=await recoverPlaylist(pl,'p',async()=>{throw Error('offline')})
  assert.deepEqual(partial.missing,[1,2,3])
})

test('song preview validates host, path, exact ID and availability', () => {
  const path = songPath('https://music.yandex.ru/album/42/track/1?utm_source=test')
  assert.equal(path, '/tracks/1')
  assert.equal(parseSong([rows[0].track], path).count, 1)
  assert.throws(() => songPath('https://music.yandex.ru.invalid/track/1'))
  assert.throws(() => songPath('https://music.yandex.ru/users/foo/playlists/1'))
  assert.throws(() => parseSong([rows[1].track], path), /недоступна/)
  assert.throws(() => parseSong([{...rows[0].track, available:false}], path), /недоступна/)
  assert.throws(() => parseSong([], path), /недоступна/)
})

test('full transfer preserves playlist order beyond 1500', () => {
  const tracks = [...rows, { track: { id: 1501, title: 'Last', artists: [{ name: 'Artist' }] } }]
  const p = parsePlaylist({ tracks, trackCount: tracks.length }, '/users/foo/playlists/77')
  const result = selectTracks(p, { mode: 'download', limit: p.count, sourceId: p.sourceId, trackIds: p.tracks.map(t => t.id) })
  assert.equal(result.count, 1501)
  assert.equal(result.tracks.at(-1).id, '1501')
})

test('strict count, source and order; skipped positions do not extend selection', async t => {
  const p = playlist()
  const body = { mode: 'download', sourceId: p.sourceId, limit: 2, trackIds: ['1', '2'] }
  for (const limit of [0, -1, 1.5, 1501, '2', null, undefined]) assert.throws(() => selectTracks(p, { ...body, limit }))
  for (const trackIds of [null, ['2','1'], ['1'], [1,2]]) assert.throws(() => selectTracks(p, { ...body, trackIds }))
  assert.throws(() => selectTracks(p, { ...body, sourceId: 'wrong' }))
  assert.equal(selectTracks(p, { ...body, limit: 1500, trackIds: p.tracks.map(t => t.id) }).count, 1500)
  assert.equal(selectTracks(p, { limit: 0 }).count, 1500)
  const saved = []
  const q = harness(t, async track => saved.push(track.id))()
  q.start(selectTracks(p, { limit: 1 }), 'one')
  await q.wait()
  q.start(selectTracks(p, body), 'two')
  await q.wait()
  assert.deepEqual(saved, ['1', '2'])
  assert.equal(q.status().skipped, 1)
})

test('same title is not sufficient for duplicate detection', () => {
  const t = playlist().tracks[0]
  assert.equal(sameRecording(t, { ...t, duration: 106 }), true)
  for (const change of [{ artist: 'Чужой' }, { title: 'Трек 0' }, { duration: 125 }, { path: 'song [ym-223].mp3' }]) assert.equal(sameRecording(t, { ...t, ...change }), false)
})

function harness(t, download) {
  const dir = mkdtempSync(join(tmpdir(), 'ym-transfer-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const saved = new Set(), jobs = new Map()
  return () => createTransfer({ dir, jobs, exists: async track => saved.has(track.id), download: async track => { await download(track); saved.add(track.id) }, scan: async () => {} })
}

test('1500 entries: restart, retry only failures, repeat import skips saved files', async t => {
  let attempts = 0, broken = true
  const open = harness(t, async track => {
    attempts++
    if (track.id === '52') q.control('pause')
    if (track.id === '74' && broken) throw new Error('private error text')
  })
  let q = open()
  q.start(playlist(), 'job1', 'target')
  assert.throws(() => q.start(playlist(), 'job2'))
  await q.wait()
  q = open()
  assert.equal(q.status().status, 'paused')
  assert.equal(q.status().done, 52)
  q.control('resume')
  await q.wait()
  assert.equal(q.status().done, 1500)
  assert.equal(q.status().failed, 1)
  assert.equal(q.status().errors.length, 1)
  assert.doesNotMatch(JSON.stringify(q.status()), /private error/)
  assert.equal(attempts, 1500)
  broken = false
  q.control('retry')
  await q.wait()
  assert.equal(q.status().failed, 0)
  assert.equal(attempts, 1501)
  q.start(playlist(), 'job3')
  await q.wait()
  assert.equal(q.status().skipped, 1500)
  assert.equal(attempts, 1501)
})

test('cancel during a download finishes only that file and cannot revive the queue', async t => {
  let n = 0
  const open = harness(t, async () => { n++; q.control('cancel') })
  const q = open()
  q.start(playlist(), 'job')
  await q.wait()
  assert.equal(n, 1)
  assert.equal(open().status().status, 'idle')
  assert.throws(() => q.control('resume'))
})
