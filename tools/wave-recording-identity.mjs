const normalize = text => typeof text === 'string' ? text.trim().replace(/\s+/g, ' ').toLowerCase().normalize('NFC') : ''
const hasDuration = duration => Number.isFinite(duration) && duration > 0

export function waveRecordingKey(row) {
  const artist = normalize(row?.artist)
  const title = normalize(row?.title)
  return artist && title ? JSON.stringify([artist, title]) : ''
}

// An inferred match is metadata evidence, not proof of identical audio.
export function matchWaveRecording(row, candidates = []) {
  if (row?.songId) return { status: 'explicit', songId: row.songId }
  const key = waveRecordingKey(row)
  if (!key) return { status: 'none' }
  let sameName = false
  const compatible = new Set()
  const unknown = new Set()
  for (const candidate of candidates) {
    if (!candidate?.id || candidate.size === 0 || waveRecordingKey(candidate) !== key) continue
    sameName = true
    if (!hasDuration(candidate.duration)) unknown.add(candidate.id)
    else if (hasDuration(row.duration) && Math.abs(row.duration - candidate.duration) <= 3) compatible.add(candidate.id)
  }
  if (!sameName) return { status: 'none' }
  if (!compatible.size) return { status: 'incompatible' }
  const [songId] = compatible
  for (const id of unknown) if (id !== songId) return { status: 'ambiguous' }
  return compatible.size === 1 ? { status: 'verified', songId } : { status: 'ambiguous' }
}
