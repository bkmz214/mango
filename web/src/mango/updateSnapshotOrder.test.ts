import { expect, it, vi } from 'vitest'
import { collectUpdateProfile } from './profileExport'
import { prepareUpdate } from './Updates'

const store = { getItem: () => null }
const snapshot = { events: [], history: [], searches: ['one', 'two'], dislikes: [], playlists: [] }
const nd = async (method: string) => method === 'getStarred2' ? { status: 'ok', starred2: {} } : { status: 'ok', playlists: {} }

it('installs after verified download when only JSON object field order changes', async () => {
  const invoke = vi.fn(async (_name: string, _args?: unknown) => {})
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  let n = 0
  const read = async () => ++n % 2 ? JSON.stringify(snapshot) : JSON.stringify(Object.fromEntries(Object.entries(snapshot).reverse()))
  try {
    await prepareUpdate('test', '2.0.8', () => collectUpdateProfile(store, nd, read))
    expect(invoke.mock.calls.map(([name]) => name)).toEqual(['prepare_mango_update', 'snapshot_mango_update', 'install_mango_update'])
    expect(n).toBe(2)
  } finally { vi.unstubAllGlobals() }
})

it('rejects actual changes to ordered history and releases the package', async () => {
  const invoke = vi.fn(async (_name: string, _args?: unknown) => {})
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  let n = 0
  const read = async () => JSON.stringify(++n % 2 ? snapshot : { ...snapshot, searches: ['two', 'one'] })
  try {
    await expect(prepareUpdate('test', '2.0.8', () => collectUpdateProfile(store, nd, read))).rejects.toThrow(/изменился/)
    expect(invoke.mock.calls.map(([name]) => name)).toEqual(['prepare_mango_update', 'discard_mango_update'])
  } finally { vi.unstubAllGlobals() }
})
