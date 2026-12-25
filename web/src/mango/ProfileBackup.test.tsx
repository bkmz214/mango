import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import ProfileBackup from './ProfileBackup'
import { hubCall, nd } from '../api'

vi.mock('../api', () => ({ hubCall: vi.fn(), nd: vi.fn() }))

it('sends filtered sections to the native save dialog and reports success only after publication', async () => {
  const hub = { events: [], searches: [], history: [], dislikes: [], playlists: [] }
  vi.mocked(hubCall).mockResolvedValue(JSON.stringify(hub))
  vi.mocked(nd).mockResolvedValue({ status: 'ok', starred2: {}, playlists: {} })
  const invoke = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  render(<ProfileBackup />)
  fireEvent.click(screen.getByText('Данные и резервные копии'))
  const button = screen.getByRole('button', { name: 'Создать копию' })
  fireEvent.click(button)
  await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1))
  expect(screen.queryByText(/Копия сохранена/)).toBeNull()
  expect(hubCall).toHaveBeenCalledWith('/profile/snapshot', '{}')
  expect(invoke.mock.calls[0][0]).toBe('export_profile_archive')
  expect(JSON.parse(invoke.mock.calls[0][1].hub)).toEqual({ ...hub, localSongs: [], localLikes: [] })
  fireEvent.click(button)
  expect(await screen.findByText(/Копия сохранена/)).toBeTruthy()
})

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('requires explicit replacement and allows cancellation without requesting a safety copy', async () => {
  const invoke = vi.fn().mockResolvedValue({ fingerprint: 'selected', appVersion: '1.0', createdUnix: 1800000000,
    webHistory: 1, playlists: 0, onlineLikes: 0, profileBytes: 1024 })
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  render(<ProfileBackup />)
  fireEvent.click(screen.getByText('Данные и резервные копии'))
  fireEvent.click(screen.getByRole('button', { name: 'Проверить архив' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Восстановить из файла' }))
  expect(screen.getByRole('button', { name: 'Заменить профиль' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Отмена' }))
  expect(screen.queryByRole('button', { name: 'Заменить профиль' })).toBeNull()
  expect(invoke).toHaveBeenCalledTimes(1)
})

it('shows only the selected archive summary, clearing it on cancel and failure', async () => {
  const invoke = vi.fn().mockResolvedValueOnce({ appVersion: '1.2.3', createdUnix: 1800000000,
    webHistory: 12, playlists: 4, onlineLikes: 8, profileBytes: 1048576 })
    .mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('private path'))
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  render(<ProfileBackup />)
  fireEvent.click(screen.getByText('Данные и резервные копии'))
  const button = screen.getByRole('button', { name: 'Проверить архив' })
  fireEvent.click(button)
  expect(await screen.findByText(/Mango Music 1\.2\.3/)).toBeTruthy()
  expect(screen.getByText(/Плейлисты: 4/)).toBeTruthy()
  expect(screen.getByText(/Онлайн-лайки: 8/)).toBeTruthy()
  fireEvent.click(button)
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false))
  expect(screen.queryByText(/1\.2\.3/)).toBeNull()
  expect(screen.queryByRole('alert')).toBeNull()
  fireEvent.click(button)
  expect((await screen.findByRole('alert')).textContent).not.toContain('private path')
  expect(invoke.mock.calls).toEqual(Array(3).fill(['inspect_profile_archive']))
})

it('measures downloads only on opt-in before sending the selected files to export', async () => {
  vi.mocked(hubCall).mockResolvedValue(JSON.stringify({ events: [], searches: [], history: [], dislikes: [], playlists: [] }))
  const info = { id: 'album', songCount: 1 }
  vi.mocked(nd).mockResolvedValue({ status: 'ok', starred2: {}, playlists: {}, albumList2: { album: [info] },
    album: { ...info, song: [{ id: 'track', path: 'Import/Песня.mp3' }] } })
  const invoke = vi.fn().mockResolvedValueOnce(1048576).mockResolvedValueOnce(true)
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  render(<ProfileBackup />)
  fireEvent.click(screen.getByText('Данные и резервные копии'))
  const option = screen.getByRole('checkbox', { name: 'Включить скачанную музыку' }) as HTMLInputElement
  expect(option.checked).toBe(false)
  expect(invoke).not.toHaveBeenCalled()
  fireEvent.click(option)
  expect(await screen.findByText(/1 МиБ/)).toBeTruthy()
  const downloads = [{ id: 'track', name: 'Песня.mp3' }]
  expect(invoke.mock.calls).toEqual([['measure_profile_audio', { downloads }]])
  fireEvent.click(screen.getByRole('button', { name: 'Создать копию' }))
  await screen.findByText(/Копия сохранена/)
  expect(invoke).toHaveBeenCalledWith('export_profile_archive', expect.objectContaining({ downloads, audioBytes: 1048576 }))
})

it('waits for audio indexing before replacing any profile data', async () => {
  const hub = { events: [], searches: [], history: [], dislikes: [], playlists: [] }
  vi.mocked(hubCall).mockClear().mockResolvedValue(JSON.stringify(hub))
  vi.mocked(nd).mockImplementation(async method => method === 'startScan' ? { status: 'failed' }
    : { status: 'ok', starred2: {}, playlists: {} })
  const invoke = vi.fn().mockResolvedValueOnce({ fingerprint: 'selected', appVersion: '1.0', createdUnix: 1800000000,
    webHistory: 1, playlists: 0, onlineLikes: 0, profileBytes: 1024, audioCount: 1, audioBytes: 1048576 })
    .mockResolvedValueOnce(['{}', '{}', 'safety.mango', 'grant', [{ id: 'old', name: 'Mix.mp3' }]])
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  render(<ProfileBackup />)
  fireEvent.click(screen.getByText('Данные и резервные копии'))
  fireEvent.click(screen.getByRole('button', { name: 'Проверить архив' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Восстановить из файла' }))
  fireEvent.click(screen.getByRole('button', { name: 'Заменить профиль' }))
  expect((await screen.findByRole('alert')).textContent).toContain('сканирование')
  expect(nd).toHaveBeenCalledWith('startScan', {})
  expect(screen.getByText(/safety.mango/)).toBeTruthy()
  expect(vi.mocked(hubCall).mock.calls.every(([path]) => path === '/profile/snapshot')).toBe(true)
})
