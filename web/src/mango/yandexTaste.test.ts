import { beforeEach, expect, it, vi } from 'vitest'
import { hubCall } from '../api'
import { clearYandexTaste, importYandexTaste, parseYandexTasteStatus, yandexTasteStatus } from './yandexTaste'

vi.mock('../api', () => ({ hubCall: vi.fn() }))

const payload = {
  ok: true, authed: true, state: 'ok', imported: true, fetchedAt: 1700000000000, events: 6,
  counts: { fetchedAt: 1700000000000, historyEntries: 2, historyTracks: 2, likedArtists: 1, likedAlbums: 1, dislikedArtists: 1, extra: 'ignored' },
}
beforeEach(() => { vi.mocked(hubCall).mockReset() })

it('читает статус GET-запросом и нормализует счётчики', async () => {
  vi.mocked(hubCall).mockResolvedValueOnce(JSON.stringify(payload))
  const status = await yandexTasteStatus()
  expect(hubCall).toHaveBeenCalledWith('/yandex-taste', undefined)
  expect(status).toEqual({
    authed: true, state: 'ok', imported: true, fetchedAt: 1700000000000, events: 6,
    counts: { fetchedAt: 1700000000000, historyEntries: 2, historyTracks: 2, likedArtists: 1, likedAlbums: 1, dislikedArtists: 1 },
  })
})

it('импорт и очистка — POST с JSON-телом; ошибки хаба достаются из текста исключения', async () => {
  vi.mocked(hubCall).mockResolvedValueOnce(JSON.stringify(payload))
  await importYandexTaste()
  expect(hubCall).toHaveBeenLastCalledWith('/yandex-taste/import', '{}')
  vi.mocked(hubCall).mockResolvedValueOnce(JSON.stringify({ ...payload, imported: false, events: 0 }))
  await clearYandexTaste()
  expect(hubCall).toHaveBeenLastCalledWith('/yandex-taste/clear', '{}')
  vi.mocked(hubCall).mockRejectedValueOnce(new Error('Запрос отклонён (400): {"error":"Сессия Яндекса истекла — войди заново"}'))
  await expect(importYandexTaste()).rejects.toThrow('Сессия Яндекса истекла — войди заново')
  vi.mocked(hubCall).mockResolvedValueOnce(JSON.stringify({ error: 'Яндекс временно недоступен (503)' }))
  await expect(importYandexTaste()).rejects.toThrow('Яндекс временно недоступен (503)')
})

it('неполный или чужой ответ не выдаётся за статус импорта', () => {
  expect(parseYandexTasteStatus(null)).toBeNull()
  expect(parseYandexTasteStatus({ ok: true, status: 'idle' })).toBeNull()
  expect(parseYandexTasteStatus({ imported: true })).toBeNull()
  expect(parseYandexTasteStatus({ imported: false, counts: null })).toBeNull()
  const status = parseYandexTasteStatus({ imported: false, authed: false, counts: { historyEntries: -5, likedArtists: 'x' } })
  expect(status?.counts.historyEntries).toBe(0)
  expect(status?.counts.likedArtists).toBe(0)
  expect(status?.state).toBe('unknown')
})
