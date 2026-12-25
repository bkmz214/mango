type Request = (method: string, args: Record<string, string | number>) => Promise<unknown>

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Неполный ответ Navidrome')
  return value as Record<string, unknown>
}

// A skipped album can turn two copies of a recording into a false unique match.
export async function readProfileLibrary(nd: Request, visit?: (id: string, path: unknown) => void) {
  const seen = new Set<string>()
  const songs: { id: string, musicBrainzId?: string, duration?: number }[] = []
  async function request(method: string, args: Record<string, string | number>, field: string) {
    const response = record(await nd(method, args))
    if (response.status !== 'ok') throw Error('Не удалось прочитать каталог Navidrome')
    return record(response[field])
  }
  for (let offset = 0; ; offset += 500) {
    const { album = [] } = await request('getAlbumList2', { type: 'alphabeticalByName', size: 500, offset }, 'albumList2')
    if (!Array.isArray(album) || album.length > 500) throw Error('Ошибка списка альбомов')
    for (let i = 0; i < album.length; i += 8) {
      const batch = await Promise.all(album.slice(i, i + 8).map(async item => {
        const { id, songCount } = record(item)
        if (typeof id !== 'string' || !id || seen.has(id)) throw Error('Ошибка номера альбома')
        seen.add(id)
        const detail = await request('getAlbum', { id }, 'album')
        const { song = [] } = detail
        if (detail.id !== id || !Array.isArray(song) || song.length !== songCount || detail.songCount !== songCount) {
          throw Error('Состав альбома изменился')
        }
        return song.map(row => {
          const { id, musicBrainzId, duration } = record(row)
          if (typeof id !== 'string' || !id || (musicBrainzId != null && typeof musicBrainzId !== 'string') ||
            (duration != null && (typeof duration !== 'number' || !Number.isFinite(duration) || duration < 0))) {
            throw Error('Ошибка записи каталога')
          }
          visit?.(id, row.path)
          return { id, musicBrainzId: musicBrainzId ?? undefined, duration: duration ?? undefined }
        })
      }))
      for (const tracks of batch) for (const track of tracks) songs.push(track)
    }
    if (album.length < 500) return songs
  }
}

// Candidates only: native code must verify file type, location, links and size before opening.
export async function listProfileDownloads(nd: Request) {
  const downloads = new Map<string, string>()
  const names = new Set<string>()
  await readProfileLibrary(nd, (id, path) => {
    if (typeof path !== 'string' || !path) throw Error('Navidrome не сообщил путь к записи')
    const name = /^Import[\\/]([^\\/:*?"<>|\x00-\x1f]+\.(?:mp3|m4a))$/i.exec(path)?.[1]
    if (!name || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9]) *\./i.test(name)) return
    if (!/^[\w-]{1,128}$/.test(id) || downloads.has(id) || names.has(name.toLowerCase())) {
      throw Error('Неоднозначная запись в списке загрузок')
    }
    names.add(name.toLowerCase())
    downloads.set(id, name)
  })
  return Array.from(downloads, ([id, name]) => ({ id, name }))
}

export async function scanProfileDownloads(nd: Request, files: { id: string, name: string }[],
  wait = () => new Promise<void>(resolve => setTimeout(resolve, 1000))) {
  if (!files.length || new Set(files.map(file => file.id)).size !== files.length ||
      new Set(files.map(file => file.name.toLowerCase())).size !== files.length) {
    throw Error('Ошибка списка импортированных песен')
  }
  // startScan can join a scan that started before publication. Retry once if it missed files.
  for (let attempt = 0; attempt < 2; attempt++) {
    if (record(await nd('startScan', {})).status !== 'ok') throw Error('Navidrome не начал сканирование')
    for (let poll = 0; poll < 300; poll++) {
      await wait()
      const response = record(await nd('getScanStatus', {}))
      const { scanning } = record(response.scanStatus)
      if (response.status !== 'ok' || typeof scanning !== 'boolean') throw Error('Не удалось проверить сканирование')
      if (scanning) {
        if (poll === 299) throw Error('Сканирование библиотеки не завершено')
        continue
      }
      const indexed = await listProfileDownloads(nd)
      const ids = new Map(indexed.map(item => [item.name.toLowerCase(), item.id]))
      const found = new Map<string, string>()
      for (const file of files) {
        const id = ids.get(file.name.toLowerCase())
        if (id) found.set(file.id, id)
      }
      if (found.size === files.length) return found
      break
    }
  }
  throw Error('После сканирования не найдены все импортированные песни')
}
