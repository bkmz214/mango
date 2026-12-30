import { expect, it, vi } from 'vitest'
import { HUB_BASE, hubListen } from '../api'

it('передаёт personalWave в Hub вместе со стартом волны', async () => {
  const fetchMock = vi.fn().mockResolvedValue(new Response('{"ok":true}', { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)
  await hubListen({ type: 'start', key: 'cat:1', artist: 'A', title: 'B', personalWave: true } as any)
  expect(fetchMock).toHaveBeenCalledWith(HUB_BASE + '/listen', expect.objectContaining({ method: 'POST' }))
  const body = JSON.parse(fetchMock.mock.calls[0][1].body)
  expect(body.personalWave).toBe(true)
})
