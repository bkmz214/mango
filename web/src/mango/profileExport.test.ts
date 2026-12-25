import { expect, it, vi } from 'vitest'
import { collectProfile, collectUpdateProfile } from './profileExport'

const song = { id: 's1', artist: 'A', title: 'Океан', path: 'private', comment: 'private' }
const list = { id: 'p1', name: 'Море', songCount: 2 }
const source = {
  getStarred2: { starred2: { song: [song] } },
  getPlaylists: { playlists: { playlist: [list, { id: 'p2', name: 'Пустой', songCount: 0 }] } },
  getPlaylist: { playlist: { ...list, entry: [song, song] } },
}
const nd = async (op: string, args?: { id: string }) => ({ status: 'ok', ...(args?.id === 'p2'
  ? { playlist: source.getPlaylists.playlists.playlist[1] } : source[op as keyof typeof source]) })
const hub = async () => JSON.stringify({ playlists: [{ id: 'p1', name: 'Old', tracks: [], order: ['s:s1'] }],
  searches: [], events: [], dislikes: [], history: [] })
const storage = { getItem: () => null }

it('backs up Hub and WebView without claiming Navidrome is empty when login or transport fails', async () => {
  for (const offline of [async () => ({ status: 'failed', error: { code: 40 } }), async () => { throw Error('offline') }]) {
    const result = await collectUpdateProfile(storage, offline, hub)
    expect(result.hub).toEqual({ ...JSON.parse(await hub()), libraryUnavailable: true })
    expect(result.web).toEqual((await collectProfile(storage, nd, hub)).web)
    await expect(collectProfile(storage, offline, hub)).rejects.toThrow()
    const changed = vi.fn(hub).mockResolvedValueOnce(JSON.stringify({ ...JSON.parse(await hub()), searches: ['a'] }))
    await expect(collectUpdateProfile(storage, offline, changed)).rejects.toThrow(/измен/)
  }
})

it('keeps complete update snapshots strict when Navidrome returns incomplete data', async () => {
  expect(await collectUpdateProfile(storage, nd, hub)).toEqual(await collectProfile(storage, nd, hub))
  await expect(collectUpdateProfile(storage, async () => ({ status: 'ok' }), hub)).rejects.toThrow()
})

it('joins local and catalog playlists without losing repeated entries or leaking paths', async () => {
  const result = await collectProfile(storage, nd, hub)
  expect(result.hub.playlists).toEqual([
    { id: 'p1', name: 'Море', tracks: [], order: ['s:s1'], localIds: ['s1', 's1'] },
    { id: 'p2', name: 'Пустой', tracks: [], localIds: [] },
  ])
  expect(result.hub.localLikes).toEqual(['s1'])
  expect(result.hub.localSongs).toEqual([{ id: 's1', artist: 'A', title: 'Океан' }])
  expect(JSON.stringify(result)).not.toContain('private')
})

it('rejects unavailable, truncated or changing stores instead of exporting an empty profile', async () => {
  await expect(collectProfile(storage, async () => ({ status: 'failed' }), hub)).rejects.toThrow()
  await expect(collectProfile(storage, async (op, args) => op === 'getPlaylist'
    ? { status: 'ok', playlist: list } : nd(op, args), hub)).rejects.toThrow()
  const changed = vi.fn(hub).mockResolvedValueOnce(JSON.stringify({ ...JSON.parse(await hub()), searches: ['a'] }))
  await expect(collectProfile(storage, nd, changed)).rejects.toThrow(/измен/)
})
