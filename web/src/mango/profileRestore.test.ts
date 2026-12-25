import { expect, it, vi } from 'vitest'
import { restoreProfile } from './profileRestore'

const id = '50e4db22-6c67-4c28-a373-fbeba43311dc'
function fixture() {
  const data = new Map([['mango.theme', 'black']])
  const store = { getItem: (k: string) => data.get(k) ?? null, removeItem: (k: string) => data.delete(k),
    setItem: (k: string, v: string) => { data.set(k, v) } }
  const hub = { events: [], history: [], searches: [], dislikes: [], playlists: [], localSongs: [], localLikes: [] }
  const web = { history: [], onlineLikes: [], settings: { 'mango.theme': 'black' } }
  const next = { ...web, settings: { 'mango.theme': 'graphite' } }
  const call = vi.fn(async (path: string, _body: string) => {
    if (path === '/profile/begin') return JSON.stringify({ id, localLikes: [], localPlaylists: [] })
    return JSON.stringify({ id, decision: path === '/profile/rollback' ? 'rollback' : 'committed' })
  })
  const current = { web, hub, expectedHub: JSON.stringify(hub) }
  const run = () => restoreProfile(store, current, next, hub, 'grant', call)
  return { run, call, data, store, next, hub, current }
}

it('applies WebView only after Hub begins and resolves a lost commit response', async () => {
  const { run, call, data } = fixture()
  call.mockImplementationOnce(async () => {
    expect(data.get('mango.theme')).toBe('black')
    return JSON.stringify({ id, localLikes: [], localPlaylists: [] })
  }).mockRejectedValueOnce(Error('offline'))
  await run()
  expect(call.mock.calls.map(([path]) => path)).toEqual(['/profile/begin', '/profile/commit', '/profile/decision'])
  expect(Object.fromEntries(data)).toEqual({
    'mango.theme': 'graphite',
    'mango.hist': '[]',
    'mango.onlineLikes.v1': '[]',
  })
})

it('restores an offline update snapshot without changing current Navidrome likes or lists', async () => {
  const { store, current, next, hub, call, data } = fixture()
  const live = { ...current, hub: { ...hub, localLikes: ['s1'], localSongs: [{ id: 's1', title: 'A', artist: 'B',
    album: undefined, duration: undefined, musicBrainzId: undefined }],
    playlists: [{ id: 'p1', name: 'Mix', localIds: ['s1'] }] } }
  const partial = { events: [], history: [], searches: [], dislikes: [], libraryUnavailable: true as const,
    playlists: [{ id: 'p1', name: 'Mix', tracks: [], order: ['s:s1'] }] }
  await expect(restoreProfile(store, current, next, partial, 'grant', call)).rejects.toThrow(/плейлист/)
  expect(call).not.toHaveBeenCalled()
  await restoreProfile(store, live, next, partial, 'grant', call)
  expect(JSON.parse(call.mock.calls[0][1])).toEqual({ grant: 'grant', songs: [['s1', 's1']], lists: [['p1', 'p1']] })
  expect(data.get('mango.theme')).toBe('graphite')
})

it('rolls back Hub on WebView quota failure', async () => {
  const { run, call, store, data } = fixture()
  store.setItem = (k, v) => { if (v === 'graphite') throw Error('quota'); data.set(k, v) }
  await expect(run()).rejects.toThrow()
  expect(call.mock.calls.map(([path]) => path)).toEqual(['/profile/begin', '/profile/rollback'])
  expect([...data]).toEqual([['mango.theme', 'black']])
})

it('rejects changed client state before writing Hub', async () => {
  const { run, call, data } = fixture()
  data.set('mango.pre', '1.2')
  await expect(run()).rejects.toThrow()
  expect(call).not.toHaveBeenCalled()
})

it.each(['commit', 'refused', 'rollback'])('creates missing playlists and resolves Hub %s', async mode => {
  const { store, current, next, hub, call, data } = fixture()
  const source = { ...hub, playlists: [{ id: 'old', name: 'Mix', localIds: [], tracks: [] }] }
  let exists = false
  const nd = vi.fn(async (method: string) => {
    if (method === 'createPlaylist') exists = true
    else if (method === 'deletePlaylist') { exists = false; return { status: 'ok' } }
    else if (method !== 'getPlaylist') throw Error(method)
    return exists ? { status: 'ok', playlist: { id: 'new', name: 'Mix', songCount: 0 } }
      : { status: 'failed', error: { code: 70 } }
  })
  if (mode === 'refused') call.mockRejectedValueOnce(Error('refused'))
  if (mode === 'rollback') call.mockResolvedValueOnce(JSON.stringify({ id })).mockResolvedValueOnce(JSON.stringify({ id, decision: 'rollback' }))
  const run = restoreProfile(store, current, next, source, 'grant', call, undefined, nd)
  if (mode === 'commit') await run
  else await expect(run).rejects.toThrow()
  expect(JSON.parse(call.mock.calls[0][1]).lists).toEqual([['old', 'new']])
  expect(exists).toBe(mode === 'commit')
  expect(data.get('mango.theme')).toBe(mode === 'commit' ? 'graphite' : 'black')
  expect([...data.keys()].filter(key => key.startsWith('mango.restore'))).toEqual([])
})

it.each(['commit', 'disconnect', 'lostCommit'])('restores a repeated track and likes together: %s', async mode => {
  const { store, current, next, hub, call, data } = fixture()
  const song = (prefix: string, n: number) => ({ id: prefix + n, title: 'Mix', artist: 'Artist',
    album: undefined, duration: 180, musicBrainzId: `10000000-0000-4000-8000-00000000000${n}` })
  const source = { ...hub, localSongs: [song('old', 1), song('old', 2)], localLikes: ['old2'],
    playlists: [{ id: 'source', name: 'Mix', tracks: [], localIds: ['old2', 'old1', 'old2'] }] }
  const destination = { ...current, hub: { ...hub, localSongs: [song('new', 1)], localLikes: ['new1'] } }
  const likes = new Set(['new1'])
  const local = { read: async () => [...likes], set: async (key: string, value: boolean) => {
    if (value) likes.add(key)
    else likes.delete(key)
    if (mode === 'disconnect' && !value && key === 'new1') throw Error('disconnect')
  } }
  let entries: string[] | undefined
  const album = { id: 'album', songCount: 2 }
  const nd = vi.fn(async (method: string, args: Record<string, unknown> = {}) => {
    if (method === 'getAlbumList2') return { status: 'ok', albumList2: { album: [album] } }
    if (method === 'getAlbum') return { status: 'ok', album: { ...album, song: [song('new', 1), song('new', 2)] } }
    if (method === 'createPlaylist') entries = args.songId as string[]
    else if (method === 'deletePlaylist') { entries = undefined; return { status: 'ok' } }
    else if (method !== 'getPlaylist') throw Error(method)
    return entries ? { status: 'ok', playlist: { id: 'target', name: 'Mix', songCount: entries.length, entry: entries.map(id => ({ id })) } }
      : { status: 'failed', error: { code: 70 } }
  })
  if (mode === 'lostCommit') call.mockResolvedValueOnce(JSON.stringify({ id })).mockRejectedValueOnce(Error('offline'))
  const run = restoreProfile(store, destination, next, source, 'grant', call, local, nd)
  if (mode === 'disconnect') await expect(run).rejects.toThrow('disconnect')
  else await run
  expect(JSON.parse(call.mock.calls[0][1])).toMatchObject({ lists: [['source', 'target']], songs: [['old1', 'new1'], ['old2', 'new2']] })
  expect(entries).toEqual(mode === 'disconnect' ? undefined : ['new2', 'new1', 'new2'])
  expect([...likes]).toEqual(mode === 'disconnect' ? ['new1'] : ['new2'])
  expect(data.get('mango.theme')).toBe(mode === 'disconnect' ? 'black' : 'graphite')
  expect([...data.keys()].filter(key => key.startsWith('mango.restore'))).toEqual([])
})
