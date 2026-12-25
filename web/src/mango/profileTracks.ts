// Read only the two track stores; never enumerate the WebView profile.
function readRows(storage: Pick<Storage, 'getItem'>, key: string, likes: boolean) {
  const raw = storage.getItem(key)
  if (raw === null) return []
  const invalid = () => new Error(`Повреждены данные ${key}`)
  const rows: unknown = JSON.parse(raw)
  if (!Array.isArray(rows)) throw invalid()
  return rows.map(row => {
    if (!row || typeof row.title !== 'string' || !row.title.trim()) throw invalid()
    const result: Record<string, string | number> = { title: row.title }
    if (likes) {
      if (typeof row.id !== 'string' || !row.id.startsWith('online:')) throw invalid()
      const pair: unknown = JSON.parse(row.id.slice(7))
      if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(x => typeof x === 'string')) throw invalid()
      result.id = row.id
    }
    if (row.artist != null) {
      if (typeof row.artist !== 'string') throw invalid()
      result.artist = row.artist
    }
    if (row.duration != null) {
      if (!Number.isFinite(row.duration) || row.duration < 0) throw invalid()
      result.duration = row.duration
    }
    for (const field of ['ytId', 'songId', 'ymId', 'source']) {
      const value = row[field]
      if (value == null || value === '') continue
      if (field === 'ymId' && Number.isSafeInteger(value) && value > 0) result[field] = value
      else if (typeof value === 'string' && /^[\w-]{1,128}$/.test(value)) result[field] = value
      else throw invalid()
    }
    if (row.scUrl) {
      if (typeof row.scUrl !== 'string') throw invalid()
      const url = new URL(row.scUrl)
      if (url.protocol !== 'https:' || !['soundcloud.com', 'www.soundcloud.com'].includes(url.host)
        || !/^\/[\w-]+\/[\w-]+\/?$/.test(url.pathname)) throw invalid()
      result.scUrl = `https://soundcloud.com${url.pathname}`
    }
    return result
  })
}

export function snapshotTracks(storage: Pick<Storage, 'getItem'>) {
  return {
    history: readRows(storage, 'mango.hist', false),
    onlineLikes: readRows(storage, 'mango.onlineLikes.v1', true),
  }
}
