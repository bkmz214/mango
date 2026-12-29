import test from 'node:test'
import assert from 'node:assert/strict'
import { matchWaveRecording, waveRecordingKey } from './wave-recording-identity.mjs'

const row = { id: 'cat:17', artist: 'Fixture, Guest', title: 'Écho (Studio)', duration: 180 }
const local = { id: 'exact-local', artist: '  fixture,   guest ', title: 'E\u0301cho (Studio)', duration: 183 }

const cases = [
  ['preserves the explicit local ID despite conflicting metadata', { ...row, songId: 'explicit-id' }, [], { status: 'explicit', songId: 'explicit-id' }],
  ['verifies a unique duration match rather than the first same-name file', row, [{ ...local, id: 'longer', duration: 240 }, local], { status: 'verified', songId: local.id }],
  ['does not match the first artist alone', row, [{ ...local, artist: 'Fixture' }], { status: 'none' }],
  ['does not conflate edition names', row, [{ ...local, title: 'Écho (Live)' }], { status: 'none' }],
  ['skips empty files', row, [{ ...local, size: 0 }], { status: 'none' }],
  ['rejects an incompatible duration', row, [{ ...local, duration: 184 }], { status: 'incompatible' }],
  ['requires a known catalog duration', { ...row, duration: 0 }, [local], { status: 'incompatible' }],
  ['requires a known local duration', row, [{ ...local, duration: undefined }], { status: 'incompatible' }],
  ['does not choose between compatible recordings with different IDs', row, [local, { ...local, id: 'second', duration: 180 }], { status: 'ambiguous' }],
  ['does not rule out a second same-name recording with unknown duration', row, [local, { ...local, id: 'second', duration: null }], { status: 'ambiguous' }],
  ['does not count duplicate rows of the same ID as multiple recordings', row, [local, { ...local }], { status: 'verified', songId: local.id }],
]

for (const [name, track, candidates, expected] of cases) {
  test(name, () => assert.deepEqual(matchWaveRecording(track, candidates), expected))
}

test('keeps complete Unicode artist/title pairs distinct when constructing candidate buckets', () => {
  assert.equal(waveRecordingKey(row), waveRecordingKey(local))
  assert.notEqual(waveRecordingKey({ artist: 'A|B', title: 'C' }), waveRecordingKey({ artist: 'A', title: 'B|C' }))
  assert.notEqual(waveRecordingKey({ artist: '山', title: '月' }), waveRecordingKey({ artist: '水', title: '月' }))
  assert.equal(waveRecordingKey({ artist: ' ', title: 'Track' }), '')
})
