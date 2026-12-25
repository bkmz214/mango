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
