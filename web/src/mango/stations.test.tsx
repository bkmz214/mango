import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import * as api from '../api'
import App2 from './App2'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('показывает станции после позднего старта хаба без перезапуска', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
  vi.spyOn(api, 'ymStatus').mockResolvedValue({ authed: false })
  vi.spyOn(api, 'hubHealth').mockResolvedValueOnce(false).mockResolvedValue(true)
  vi.spyOn(api, 'hubStations').mockImplementation(async () => online ? [
    { id: 'mood:1', name: 'Electronic · Dance', kind: 'mood', image: '' },
    { id: 'activity:Спокойное', name: 'Спокойное', kind: 'activity', image: '' },
    { id: 'activity:Для сна', name: 'Для сна', kind: 'activity', image: '' },
  ] : [])
  let online = false
  await act(async () => { render(<App2 />) })
  expect.soft(screen.queryAllByText('0 станций')).toHaveLength(0)
  online = true
  await act(async () => { await vi.advanceTimersByTimeAsync(12000) })
  expect(screen.getByText('Умиротворение')).toBeTruthy()
  expect(screen.queryByText('Electronic · Dance')).toBeNull()
  expect(screen.getByText('Для сна')).toBeTruthy()
  expect(screen.queryByText('Жанры')).toBeNull()
})

it.each([false, true])('обновляет список после наполнения каталога при доступном Hub (частичный список: %s)', async (partial) => {
  vi.useFakeTimers()
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
  vi.spyOn(api, 'ymStatus').mockResolvedValue({ authed: false })
  vi.spyOn(api, 'hubHealth').mockResolvedValue(true)
  const workout = { id: 'activity:Для тренировки', name: 'Для тренировки', kind: 'activity', image: '' }
  let available = partial ? [workout] : []
  vi.spyOn(api, 'hubStations').mockImplementation(async () => available)
  await act(async () => { render(<App2 />) })
  expect(Boolean(screen.queryByText('Для тренировки'))).toBe(partial)
  expect(screen.queryByText('Для сна')).toBeNull()

  vi.mocked(api.hubStations).mockResolvedValueOnce(null)
  await act(async () => { await vi.advanceTimersByTimeAsync(15000) })
  expect(Boolean(screen.queryByText('Для тренировки'))).toBe(partial)

  available = [workout,
    { id: 'activity:Для сна', name: 'Для сна', kind: 'activity', image: '' },
    { id: 'activity:Для работы', name: 'Для работы', kind: 'activity', image: '' },
    { id: 'genre:Dance', name: 'Dance', kind: 'genre', image: '' },
  ]
  await act(async () => { await vi.advanceTimersByTimeAsync(15000) })
  expect(screen.queryByText('Для сна')).not.toBeNull()
  expect(screen.queryByText('Для работы')).not.toBeNull()
  expect(screen.queryByText('Для тренировки')).not.toBeNull()
  expect(screen.queryByText('Dance')).not.toBeNull()

  available = []
  await act(async () => { await vi.advanceTimersByTimeAsync(15000) })
  expect(screen.queryByText('Для тренировки')).toBeNull()
})
