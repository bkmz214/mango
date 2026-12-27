import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import * as api from '../api'
import App2 from './App2'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
})

// Регрессия: строки открытого плейлиста рендерились без className «track pl-track»
// и складывались вертикальной колонкой номер → обложка → текст → длительность.
it('строки плейлиста получают классы track и pl-track и состояния перетаскивания', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline in test')))
  vi.spyOn(api, 'playlists').mockResolvedValue([{ id: 'p1', name: 'Муз', songCount: 2 } as never])
  vi.spyOn(api, 'playlistSongs').mockResolvedValue([
    { id: '11', title: 'Alpha', artist: 'Artist', duration: 180 },
    { id: '12', title: 'Beta', artist: 'Artist', duration: 200 },
  ] as never)
  vi.spyOn(api, 'getAllSongs').mockResolvedValue([])
  vi.spyOn(api, 'getStarred').mockResolvedValue([])
  vi.spyOn(api, 'albumList').mockResolvedValue([])
  vi.spyOn(api, 'hubHealth').mockResolvedValue(true)
  vi.spyOn(api, 'ping').mockResolvedValue(true)
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)

  await act(async () => { render(<App2 />) })
  const navPl = await waitFor(() => screen.getByRole('button', { name: 'Плейлисты' }))
  await act(async () => { fireEvent.click(navPl) })
  const card = await waitFor(() => screen.getByLabelText('Муз'))
  await act(async () => { fireEvent.click(card) })
  const rowA = await waitFor(() => screen.getByLabelText('Alpha — Artist'))
  const rowB = screen.getByLabelText('Beta — Artist')

  expect(rowA.classList.contains('track'), `row className="${rowA.className}"`).toBe(true)
  expect(rowA.classList.contains('pl-track'), `row className="${rowA.className}"`).toBe(true)
  expect(rowB.classList.contains('track') && rowB.classList.contains('pl-track')).toBe(true)
  // Структура flex-строки: номер и текстовый блок — прямые дети .track.
  expect(rowA.querySelector(':scope > .track-num')).not.toBeNull()
  expect(rowA.querySelector(':scope > .track-main')).not.toBeNull()

  const dt = { effectAllowed: '', dropEffect: '', setData() {}, getData: () => 's:11' }
  await act(async () => { fireEvent.dragStart(screen.getByLabelText('Перетащить «Alpha»'), { dataTransfer: dt }) })
  expect(rowA.classList.contains('dragging')).toBe(true)
  await act(async () => { fireEvent.dragOver(rowB, { dataTransfer: dt }) })
  expect(rowB.classList.contains('drop-at')).toBe(true)
})
