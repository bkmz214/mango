import test from 'node:test'
import assert from 'node:assert/strict'
import { sleepCandidate } from './stations-spec.mjs'

test('instrumental sleep requires positive evidence and rejects contradictory metadata', () => {
  const track = { artist: 'Artist', title: 'Ambient', album: 'Relaxation Music' }
  const accepts = (patch, genres = ['Instrumental']) => sleepCandidate({ ...track, ...patch }, genres)
  assert.equal(accepts({}), true)
  for (const patch of [{ artist: 'Unknown' }, { album: 'Metal' }, { title: 'Trance' },
    { genre: 'Rock' }, { bpm: 130 }, { title: 'Track', album: 'Study' }]) assert.equal(accepts(patch), false)
  assert.equal(accepts({}, ['Instrumental', 'Punk']), false)
})
