import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import * as api from '../api'
import App2 from './App2'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it.each([['own', 'Только моё'], ['new', 'Только новое']] as const)('режим %s не продолжает старую волну после пустого ответа', async (scope, label) => {
  vi.useFakeTimers()
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('fixture only')))
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(api, 'hubListen').mockResolvedValue(undefined as never)
  vi.spyOn(api, 'hubHealth').mockResolvedValue(true)
  const wave = vi.spyOn(api, 'hubWaveDetail').mockImplementation(async (_limit, _seed, requestedScope, _novelty, exclude) => ({
    results: requestedScope === scope ? [] : exclude?.length ? [{ id: '12', artist: 'Fixture', title: 'NextCatalogTrack' }] : [{ id: '11', artist: 'Fixture', title: 'CatalogTrack' }],
    degraded: null,
  }))

  await act(async () => { render(<App2 />) })
  await act(async () => { fireEvent.click(screen.getByText('Включить')) })
  const next = () => fireEvent.click(screen.getByLabelText('Следующий трек'))
  await act(async () => { next() })
  await act(async () => { fireEvent.click(screen.getByText(label)) })
  expect(wave.mock.calls.some(call => call[2] === scope)).toBe(true)
  expect(screen.queryByText('Выключить')).toBeNull()
})

it('пустая догрузка «Только новое» не повторяет уже выданный трек', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('fixture only')))
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(api, 'hubHealth').mockResolvedValue(true)
  const wave = vi.spyOn(api, 'hubWaveDetail').mockImplementation(async (_limit, _seed, _scope, _novelty, exclude) => ({
    results: exclude?.length ? [] : [{ id: '31', artist: 'Fixture', title: 'NewTrack' }],
    degraded: null,
  }))

  await act(async () => { render(<App2 />) })
  await act(async () => { fireEvent.click(screen.getByText('Только новое')) })
  expect(wave.mock.calls.some(call => call[2] === 'new' && call[4]?.includes('Fixture|NewTrack'))).toBe(true)
  expect(screen.getAllByText('Нет подходящих новых треков.').length).toBeGreaterThan(0)
})
