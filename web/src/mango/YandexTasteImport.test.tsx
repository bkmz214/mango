import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { YandexTasteImport } from './YandexTasteImport'
import * as api from './yandexTaste'

vi.mock('./yandexTaste', () => ({
  yandexTasteStatus: vi.fn(),
  importYandexTaste: vi.fn(),
  clearYandexTaste: vi.fn(),
}))

const empty = {
  authed: true, state: 'unknown', imported: false, fetchedAt: 0, events: 0,
  counts: { fetchedAt: 0, historyEntries: 0, historyTracks: 0, likedArtists: 0, likedAlbums: 0, dislikedArtists: 0 },
}
const imported = {
  authed: true, state: 'ok', imported: true, fetchedAt: Date.UTC(2026, 11, 31, 12, 0), events: 37,
  counts: { fetchedAt: Date.UTC(2026, 11, 31, 12, 0), historyEntries: 30, historyTracks: 21, likedArtists: 2, likedAlbums: 2, dislikedArtists: 0 },
}
const notify = vi.fn(), refresh = vi.fn()

async function mount() {
  await act(async () => { render(<YandexTasteImport notify={notify} onRefresh={refresh} />) })
}

beforeEach(() => {
  vi.mocked(api.yandexTasteStatus).mockReset().mockResolvedValue(empty)
  vi.mocked(api.importYandexTaste).mockReset().mockResolvedValue(imported)
  vi.mocked(api.clearYandexTaste).mockReset().mockResolvedValue(empty)
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

it('подтягивает сигналы Яндекса, показывает счётчики и сообщает наверх', async () => {
  await mount()
  expect(screen.getByRole('button', { name: 'Подтянуть из Яндекса' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Очистить' })).toBeNull()
  expect(screen.getByText(/аккаунт и плейлисты в Яндексе не меняются/)).toBeTruthy()

  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Подтянуть из Яндекса' })) })
  expect(api.importYandexTaste).toHaveBeenCalledTimes(1)
  expect(await screen.findByText(/История:/)).toBeTruthy()
  expect(screen.getByText(/Любимые артисты:/).textContent).toContain('2')
  expect(screen.getByText(/сигналов в профиле: 37/)).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Обновить из Яндекса' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Очистить' })).toBeTruthy()
  expect(notify).toHaveBeenCalledWith(expect.stringContaining('история — 30 записей (уникальных треков: 21)'))
  expect(refresh).toHaveBeenCalledTimes(1)
})

it('показывает уже импортированные сигналы и очищает их', async () => {
  vi.mocked(api.yandexTasteStatus).mockResolvedValue(imported)
  await mount()
  expect(await screen.findByText(/История:/)).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Очистить' })).toBeTruthy()
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Очистить' })) })
  expect(api.clearYandexTaste).toHaveBeenCalledTimes(1)
  expect(screen.queryByText(/История:/)).toBeNull()
  expect(screen.getByRole('button', { name: 'Подтянуть из Яндекса' })).toBeTruthy()
  expect(notify).toHaveBeenCalledWith(expect.stringContaining('очищен'))
  expect(refresh).toHaveBeenCalledTimes(1)
})

it('не даёт импортировать при истёкшей сессии и показывает ошибку импорта', async () => {
  vi.mocked(api.yandexTasteStatus).mockResolvedValue({ ...empty, state: 'expired', authed: true })
  await mount()
  expect(await screen.findByText(/Сессия Яндекса истекла/)).toBeTruthy()
  const button = screen.getByRole('button', { name: 'Подтянуть из Яндекса' }) as HTMLButtonElement
  expect(button.disabled).toBe(true)
  expect(api.importYandexTaste).not.toHaveBeenCalled()

  cleanup()
  vi.mocked(api.yandexTasteStatus).mockResolvedValue(empty)
  vi.mocked(api.importYandexTaste).mockRejectedValueOnce(new Error('Яндекс временно недоступен (503)'))
  await mount()
  await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Подтянуть из Яндекса' })) })
  expect(screen.getByRole('alert').textContent).toContain('Яндекс временно недоступен')
  expect(notify).not.toHaveBeenCalled()
})

it('молча скрывается, если хаб не вернул статус вкуса (старый хаб / мок)', async () => {
  vi.mocked(api.yandexTasteStatus).mockResolvedValue(null)
  await mount()
  expect(screen.queryByRole('region', { name: 'Вкус из Яндекса' })).toBeNull()
  expect(screen.queryByRole('alert')).toBeNull()
})
