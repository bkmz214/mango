import test from 'node:test'
import assert from 'node:assert/strict'
import { playlistTasteProfile } from './onboarding.mjs'

test('playlistTasteProfile даёт умеренный стартовый профиль только при достаточном покрытии', () => {
  assert.equal(playlistTasteProfile(null), null)
  assert.equal(playlistTasteProfile({ axis: [1, 0], matched: 7 }), null)
  assert.equal(playlistTasteProfile({ axis: [0, 0], matched: 40 }), null)
  const profile = playlistTasteProfile({ axis: [0.6, 0.8], matched: 500, lists: 3 })
  assert.deepEqual(profile.vec, [0.6, 0.8])
  assert.equal(profile.evidence, 12)
  assert.equal(profile.clusters, 0)
  assert.equal(profile.artists, 0)
  assert.equal(profile.playlists, 3)
})
