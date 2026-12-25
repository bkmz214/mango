import { expect, it, vi } from 'vitest'
import { rollbackStagedLists, stageList, stagedLists } from './profilePlaylistStage'
import { beginWebRestore, pendingWebRestore, resumeWebRestore } from './profileRecovery'
import { snapshotWebProfile } from './webProfile'

function setup() {
  const data = new Map<string, string>()
  const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v) }, removeItem: (k: string) => { data.delete(k) } }
  const list = { id: 'new', name: 'Mix', localIds: ['a', 'b', 'a'] }
  const rows = new Map([['old', { ...list, id: 'old' }], ['new', list]])
  const remove = vi.fn(async (id: string) => { rows.delete(id) })
  const api = { read: async (id: string) => rows.get(id), remove }
  return { store, rows, list, api }
}

it('retries after loss of delete response and leaves the identical pre-existing list alone', async () => {
  const { store, list, rows, api } = setup()
  stageList(store, list)
  api.remove.mockImplementationOnce(async id => { rows.delete(id); throw Error('offline') })
  await expect(rollbackStagedLists(store, api)).rejects.toThrow('offline')
  expect(stagedLists(store)).toEqual([list])
  await rollbackStagedLists(store, api)
  expect(stagedLists(store)).toEqual([])
  expect([...rows.keys()]).toEqual(['old'])
  expect(api.remove).toHaveBeenCalledTimes(1)
})

it('keeps journal and refuses deletion after a user edit', async () => {
  const { store, list, api } = setup()
  stageList(store, list)
  list.localIds.pop()
  await expect(rollbackStagedLists(store, api)).rejects.toThrow()
  expect(api.remove).not.toHaveBeenCalled()
  expect(stagedLists(store)).toHaveLength(1)
})

it('requires confirmation that the playlist disappeared', async () => {
  const { store, list, api } = setup()
  stageList(store, list)
  api.remove.mockResolvedValueOnce(undefined)
  await expect(rollbackStagedLists(store, api)).rejects.toThrow()
  expect(stagedLists(store)).toEqual([list])
})

it.each(['beforeHub', 'rollback', 'committed'])('resumes staged playlists: %s', async decision => {
  const { store, list, rows, api } = setup()
  const id = crypto.randomUUID()
  stageList(store, list)
  if (decision !== 'beforeHub') beginWebRestore(store, id, snapshotWebProfile(store))
  const call = vi.fn(async () => JSON.stringify({ id, decision }))
  await resumeWebRestore(store, call, undefined, api)
  expect(call).toHaveBeenCalledTimes(decision === 'beforeHub' ? 0 : 1)
  expect(rows.has('new')).toBe(decision === 'committed')
  expect(rows.has('old')).toBe(true)
  expect(stagedLists(store)).toEqual([])
  expect(pendingWebRestore(store)).toBeNull()
})
