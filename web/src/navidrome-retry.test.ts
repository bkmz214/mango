import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules() })

it('reports a rejected login and reloads Hub settings on the next library check', async () => {
  let user = 'old'
  vi.stubGlobal('fetch', async (input: string) => {
    if (input.endsWith('/config')) return Response.json({ navidrome: { user, password: 'fixture' } })
    const ok = new URL(input, 'http://localhost').searchParams.get('u') === 'current'
    return Response.json({ 'subsonic-response': ok ? { status: 'ok' } : { status: 'failed', error: { code: 40 } } })
  })
  const { ping } = await import('./api')
  expect(await ping(1)).toBe('auth')
  user = 'current'
  expect(await ping(1)).toBe(true)
})

it('keeps a network failure distinct from a rejected login', async () => {
  vi.stubGlobal('fetch', async () => { throw new Error('unreachable') })
  const { ping } = await import('./api')
  expect(await ping(1)).toBe(false)
})

it('saves only a verified local login and uses it on the next request', async () => {
  let stored = 'old'
  vi.stubGlobal('fetch', async (_url: string, options?: RequestInit) => {
    if (options?.method === 'POST') {
      stored = JSON.parse(String(options.body)).navidrome.password
      return Response.json({ ok: true, navidrome: { ok: true } })
    }
    return Response.json({ navidrome: { user: 'demo', password: stored } })
  })
  vi.stubGlobal('__TAURI__', { core: { invoke: async (cmd: string, args: { url: string; body: string }) => {
    if (cmd === 'hub_post') {
      stored = JSON.parse(args.body).navidrome.password
      return JSON.stringify({ ok: true, navidrome: { ok: true } })
    }
    const ok = new URL(args.url).searchParams.get('p') === 'fixture&new'
    return JSON.stringify({ 'subsonic-response': ok ? { status: 'ok' } : { status: 'failed', error: { code: 40 } } })
  } } })
  const { reconnectLibrary, ping } = await import('./api')
  expect(await reconnectLibrary('invalid')).toBe(false)
  expect(stored).toBe('old')
  expect(await reconnectLibrary('fixture&new')).toBe(true)
  expect(await ping(1)).toBe(true)
})


it('refreshes before the first explicit ping and preserves a fresh rejection', async () => {
  const calls: string[] = []
  let user = 'old'
  vi.stubGlobal('fetch', async (input: string) => {
    if (input.endsWith('/config')) {
      calls.push('config')
      return Response.json({ navidrome: { user, password: 'fixture' } })
    }
    const login = new URL(input, 'http://localhost').searchParams.get('u')
    calls.push(`ping:${login}`)
    return Response.json({ 'subsonic-response': login === 'current' ? { status: 'ok' } : { status: 'failed', error: { code: 40 } } })
  })
  const { loadConfig, refreshLibraryConnection } = await import('./api')
  await loadConfig()
  user = 'current'
  expect(await refreshLibraryConnection()).toBe(true)
  user = 'rejected'
  expect(await refreshLibraryConnection()).toBe('auth')
  expect(calls).toEqual(['config', 'config', 'ping:current', 'config', 'ping:rejected'])
})

it('does not ping with stale settings when Hub is unavailable and retries after recovery', async () => {
  let available = true
  const request = vi.fn(async (input: string) => {
    if (!input.endsWith('/config')) return Response.json({ status: 'ok' })
    if (!available) throw Error('offline')
    return Response.json({ navidrome: { user: 'demo', password: 'fixture' } })
  })
  vi.stubGlobal('fetch', request)
  const { loadConfig, refreshLibraryConnection, ping, streamUrl } = await import('./api')
  await loadConfig()
  available = false
  expect(await refreshLibraryConnection()).toBe(false)
  expect(await ping(1)).toBe(false)
  expect(streamUrl('id')).not.toContain('fixture')
  expect(request.mock.calls.every(([url]) => url.endsWith('/config'))).toBe(true)
  available = true
  expect(await refreshLibraryConnection()).toBe(true)
})

it('ignores a late startup response after a newer explicit refresh', async () => {
  let finish!: (response: Response) => void
  const pending = new Promise<Response>(resolve => { finish = resolve })
  const request = vi.fn().mockReturnValueOnce(pending).mockImplementation(async (url: string) =>
    url.endsWith('/config') ? Response.json({ navidrome: { user: 'current', password: 'fixture' } }) : Response.json({ status: 'ok' }))
  vi.stubGlobal('fetch', request)
  const { loadConfig, refreshLibraryConnection, streamUrl } = await import('./api')
  const startup = loadConfig()
  expect(await refreshLibraryConnection()).toBe(true)
  finish(Response.json({ navidrome: { user: 'old', password: 'fixture' } }))
  await startup
  expect(new URL(streamUrl('id')).searchParams.get('u')).toBe('current')
})
