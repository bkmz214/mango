import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addToPlaylist, removeFromPlaylist, removeSongFromPlaylist, renamePlaylist } from './api'

let ndStatus: Record<string, unknown> = { status: 'ok' }
let entries: { id: string }[] = []
let ndCalls: { endpoint: string; params: URLSearchParams }[] = []
let hubCalls: { url: string; body?: string }[] = []

beforeEach(() => {
  ndStatus = { status: 'ok' }
  entries = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
  ndCalls = []
  hubCalls = []
  vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: RequestInit): Promise<any> => {
    const url = String(input)
    if (url.includes('/config')) {
      return { ok: true, status: 200, text: async () => '', json: async () => ({ navidrome: { base: 'http://nd.test/rest', user: 'u', password: 'p' } }) }
    }
    if (url.startsWith('/nd/')) {
      const endpoint = url.slice(4).split('?')[0]
      const params = new URLSearchParams(url.split('?')[1] || '')
      ndCalls.push({ endpoint, params })
      if (endpoint === 'updatePlaylist' && params.get('songIdToAdd') && ndStatus.status !== 'failed') {
        entries.push({ id: String(params.get('songIdToAdd')) })
      }
      const payload = endpoint === 'getPlaylist'
        ? { status: 'ok', playlist: { id: params.get('id'), name: 'P', entry: entries } }
        : ndStatus
      return { ok: true, status: 200, text: async () => JSON.stringify({ 'subsonic-response': payload }) }
    }
    if (url.startsWith('http://127.0.0.1:4540/')) {
      hubCalls.push({ url, body: init?.body as string | undefined })
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) }
    }
    throw new Error('unexpected fetch: ' + url)
  }))
})

afterEach(() => { vi.unstubAllGlobals() })

describe('плейлистовые мутации API проверяют subsonic status', () => {
  it('addToPlaylist бросает ошибку при status:failed и проходит при ok', async () => {
    await expect(addToPlaylist('pl1', '42')).resolves.toBeTruthy()
    ndStatus = { status: 'failed', error: { message: 'Нет доступа' } }
    await expect(addToPlaylist('pl1', '43')).rejects.toThrow()
  })

  it('addToPlaylist не добавляет трек, который уже есть в плейлисте, и возвращает duplicate: true', async () => {
    await expect(addToPlaylist('pl1', 'b')).resolves.toMatchObject({ status: 'ok', duplicate: true })
    expect(ndCalls.some(c => c.endpoint === 'updatePlaylist')).toBe(false)
  })

  it('addToPlaylist при параллельном повторном клике делает только один updatePlaylist', async () => {
    const [r1, r2] = await Promise.all([addToPlaylist('pl1', 'zz'), addToPlaylist('pl1', 'zz')])
    expect([r1, r2].filter(x => (x as any)?.duplicate)).toHaveLength(1)
    expect(ndCalls.filter(c => c.endpoint === 'updatePlaylist')).toHaveLength(1)
    expect(entries.filter(e => e.id === 'zz')).toHaveLength(1)
  })

  it('removeFromPlaylist бросает ошибку при status:failed', async () => {
    ndStatus = { status: 'failed', error: { message: 'Bad index' } }
    await expect(removeFromPlaylist('pl1', 0)).rejects.toThrow()
  })

  it('removeSongFromPlaylist перечитывает плейлист и удаляет именно индекс нужного songId, а не позицию в отфильтрованном списке', async () => {
    await removeSongFromPlaylist('pl1', 'b')
    const upd = ndCalls.filter(c => c.endpoint === 'updatePlaylist')
    expect(upd).toHaveLength(1)
    expect(upd[0].params.get('songIndexToRemove')).toBe('1')
    expect(ndCalls.some(c => c.endpoint === 'getPlaylist')).toBe(true)

    ndCalls = []
    await expect(removeSongFromPlaylist('pl1', 'missing')).rejects.toThrow()
    expect(ndCalls.filter(c => c.endpoint === 'updatePlaylist')).toHaveLength(0)
  })

  it('renamePlaylist синхронизирует имя с каталожным хранилищем хаба', async () => {
    await renamePlaylist('pl1', 'Новое имя')
    const hit = hubCalls.find(c => c.url.includes('/catalog-playlists/rename'))
    expect(hit).toBeTruthy()
    expect(JSON.parse(hit!.body || '{}')).toEqual({ id: 'pl1', name: 'Новое имя' })
  })

  it('renamePlaylist для чисто каталожного плейлиста не падает, если Navidrome его не знает, но хаб переименовал', async () => {
    ndStatus = { status: 'failed', error: { message: 'Playlist not found' } }
    await expect(renamePlaylist('cat-only', 'Каталожный')).resolves.toBeTruthy()
    expect(hubCalls.some(c => c.url.includes('/catalog-playlists/rename'))).toBe(true)
  })
})
