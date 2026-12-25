import { expect, it } from 'vitest'
import { readProfileLibrary, listProfileDownloads, scanProfileDownloads } from './profileLibrary'
import { matchLocalSongs } from './profileMatch'

const recording = { id: 'old', musicBrainzId: '10000000-0000-4000-8000-000000000001', duration: 180 }
const album = { id: 'one', songCount: 1 }
const page = { status: 'ok', albumList2: { album: [album] } }
const detail = { ...album, song: [{ ...recording, id: 'new' }] }

it('finds an unstarred recording and rejects ambiguous copies across albums', async () => {
  for (const duplicate of [false, true]) {
    const rows = await readProfileLibrary(async (method, args) => {
      if (method === 'getAlbumList2') return duplicate
        ? { status: 'ok', albumList2: { album: [album, { ...album, id: 'two' }] } } : page
      expect(method).toBe('getAlbum')
      return { status: 'ok', album: args.id === 'one' ? detail
        : { ...album, id: 'two', song: [{ ...recording, id: 'other' }] } }
    })
    expect(matchLocalSongs([recording], rows).get('old')).toBe(duplicate ? undefined : 'new')
  }
})

it.each([{ status: 'failed' }, { status: 'ok' }, { status: 'ok', album: { ...detail, song: [] } },
  { status: 'ok', album: { ...detail, id: 'wrong' } }])('rejects incomplete album data: %j', async reply => {
  await expect(readProfileLibrary(async method => method === 'getAlbumList2' ? page : reply)).rejects.toThrow()
})

it('selects only indexed direct Import downloads without exporting machine paths', async () => {
  const paths = ['Import/Песня.mp3', 'Import\\Mix.m4a', 'Elsewhere/other.mp3', 'Import/sub/a.mp3',
    'C:/Import/a.mp3', 'Import/../a.mp3', 'Import/a.mp3.bad-12', 'Import/x:alternate.mp3', 'Import/CON.mp3']
  const song = paths.map((path, i) => ({ id: `track-${i}`, path }))
  const info = { ...album, songCount: song.length }
  const rows = await listProfileDownloads(async method => method === 'getAlbumList2'
    ? { status: 'ok', albumList2: { album: [info] } } : { status: 'ok', album: { ...info, song } })
  expect(rows).toEqual([{ id: 'track-0', name: 'Песня.mp3' }, { id: 'track-1', name: 'Mix.m4a' }])
})

it('waits for the imported rows even when a previous scan already finished', async () => {
  const methods: string[] = []
  let scans = 0
  const imported = [{ id: 'old', name: 'Песня.mp3' }]
  const result = await scanProfileDownloads(async method => {
    methods.push(method)
    if (method === 'startScan') return { status: 'ok', scanStatus: { scanning: true } }
    if (method === 'getScanStatus') return { status: 'ok', scanStatus: { scanning: ++scans === 1 } }
    if (method === 'getAlbumList2') return scans === 2 ? { status: 'ok', albumList2: {} } : page
    if (method === 'getAlbum') return { status: 'ok', album: { ...album, song: [{ id: 'new', path: 'Import/Песня.mp3' }] } }
    throw Error(method)
  }, imported, async () => {})
  expect([...result]).toEqual([['old', 'new']])
  expect(methods).toEqual(['startScan', 'getScanStatus', 'getScanStatus', 'getAlbumList2', 'startScan', 'getScanStatus', 'getAlbumList2', 'getAlbum'])
})

it('does not report success on a missing track or incomplete scan status', async () => {
  const files = [{ id: 'old', name: 'Mix.m4a' }]
  await expect(scanProfileDownloads(async () => ({ status: 'ok' }), files, async () => {})).rejects.toThrow()
  await expect(scanProfileDownloads(async () => ({ status: 'ok', scanStatus: { scanning: false }, albumList2: {} }),
    files, async () => {})).rejects.toThrow(/не найдены/)
})
