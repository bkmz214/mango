type Recording = { id: string; musicBrainzId?: string; duration?: number }

function uniqueRecordings(rows: readonly Recording[]) {
  const index = new Map<string, Recording | null>()
  const ids = new Set<string>()
  for (const row of rows) {
    if (typeof row.id !== 'string' || !/^[\w-]{1,128}$/.test(row.id) || ids.has(row.id)) {
      throw new Error('Некорректные номера записей библиотеки')
    }
    ids.add(row.id)
    const key = row.musicBrainzId?.toLowerCase()
    if (!key || !/^[a-f\d]{8}-[a-f\d]{4}-[1-5][a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/.test(key)) continue
    index.set(key, index.has(key) ? null : row)
  }
  return index
}

export function matchLocalSongs(source: readonly Recording[], destination: readonly Recording[]) {
  const matches = new Map<string, string>()
  const targets = uniqueRecordings(destination)
  for (const [key, song] of uniqueRecordings(source)) {
    const target = targets.get(key)
    if (!song || !target) continue
    if (song.duration != null && target.duration != null && song.duration !== target.duration) continue
    matches.set(song.id, target.id)
  }
  return matches
}
