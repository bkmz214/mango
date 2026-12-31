import test from 'node:test'
import assert from 'node:assert/strict'
import { ymFindAll, referenceArtistMatches, verifyBySound } from './track-verify.mjs'

test('referenceArtistMatches: Face и Face Music — один артист, Андрей Губин — чужой', () => {
  assert.ok(referenceArtistMatches('Face', ['Face']))
  assert.ok(referenceArtistMatches('Face Music', ['Face']))
  assert.ok(referenceArtistMatches('Face', ['Face Music']))
  assert.ok(referenceArtistMatches('NOIZE MC', ['Noize MC']))
  assert.ok(referenceArtistMatches('Дора', ['Dora']))
  assert.ok(referenceArtistMatches('Face & Book', ['Face', 'Book']))
  assert.ok(!referenceArtistMatches('Face', ['Андрей Губин']))
  assert.ok(!referenceArtistMatches('Face', ['Face & Book']))
  assert.ok(!referenceArtistMatches('Face', []))
  assert.ok(!referenceArtistMatches('', ['Face']))
})

test('ymFindAll сохраняет исполнителей, чтобы эталоны можно было отфильтровать', async () => {
  const old = globalThis.fetch
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({
      result: {
        tracks: {
          results: [{
            id: '1', title: 'Лиза', durationMs: 215000,
            albums: [{ id: 'a1' }],
            artists: [{ name: 'Андрей Губин' }, { name: 'Face' }],
          }],
        },
      },
    }),
  })
  try {
    const rows = await ymFindAll('token', 'Face', 'Лиза', 5)
    assert.equal(rows.length, 1)
    assert.deepEqual(rows[0].artists, ['Андрей Губин', 'Face'])
  } finally {
    globalThis.fetch = old
  }
})

test('verifyBySound: если в Яндексе только чужие «Лиза», это unchecked, а не подмена', async () => {
  const old = globalThis.fetch
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({
      result: {
        tracks: {
          results: [
            { id: '1', title: 'Лиза', durationMs: 215000, albums: [{ id: 'a1' }], artists: [{ name: 'Андрей Губин' }] },
            { id: '2', title: 'Лиза', durationMs: 210000, albums: [{ id: 'a2' }], artists: [{ name: 'b1nk' }] },
          ],
        },
      },
    }),
  })
  try {
    const r = await verifyBySound({
      file: 'unused.mp3', artist: 'Face', title: 'Лиза',
      token: 'token', ffmpeg: 'ffmpeg', workDir: 'unused-dir',
    })
    assert.equal(r.verdict, 'unchecked')
    assert.match(r.reason, /нет трека этого исполнителя/)
  } finally {
    globalThis.fetch = old
  }
})
