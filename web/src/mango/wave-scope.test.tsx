import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import * as api from '../api'
import App2 from './App2'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('Моя волна показывает ползунок новизны и передаёт сохранённое значение', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('fixture only')))
  const wave = vi.spyOn(api, 'hubWaveDetail').mockResolvedValue({ results: [], degraded: null })
  const previous = localStorage.getItem('mango.novelty')
  localStorage.setItem('mango.novelty', '1')
  try {
    await act(async () => { render(<App2 />) })
    expect(screen.getByLabelText('Новизна волны')).toBeTruthy()
    const modes = within(screen.getByRole('group', { name: 'Источник волны' }))
    await act(async () => { fireEvent.click(modes.getByRole('button', { name: 'Моя волна' })) })
    expect(wave.mock.calls.some(([, , scope, novelty]) => scope === 'all' && novelty === 1)).toBe(true)
  } finally {
    if (previous === null) localStorage.removeItem('mango.novelty')
    else localStorage.setItem('mango.novelty', previous)
  }
})

it('ползунок новизны по умолчанию 30% и сохраняет выбранное значение', async () => {
  const previous = localStorage.getItem('mango.novelty')
  localStorage.removeItem('mango.novelty')
  try {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('fixture only')))
    vi.spyOn(api, 'hubWaveDetail').mockResolvedValue({ results: [], degraded: null })
    await act(async () => { render(<App2 />) })
    const slider = screen.getByLabelText('Новизна волны') as HTMLInputElement
    expect(slider.value).toBe('0.3')
    await act(async () => { fireEvent.change(slider, { target: { value: '0.65' } }) })
    expect(localStorage.getItem('mango.novelty')).toBe('0.65')
    expect(screen.getByText('65%')).toBeTruthy()
  } finally {
    if (previous === null) localStorage.removeItem('mango.novelty')
    else localStorage.setItem('mango.novelty', previous)
  }
})

it('без сохранённой новизны API запрашивает novelty=0.3, а явный ноль сохраняется', async () => {
  const previous = localStorage.getItem('mango.novelty')
  localStorage.removeItem('mango.novelty')
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, text: async () => '{"results":[]}' } as any)
  vi.stubGlobal('fetch', fetchMock)
  try {
    await api.hubWaveDetail(5)
    expect(String(fetchMock.mock.calls[0][0])).toContain('novelty=0.3')
    localStorage.setItem('mango.novelty', '0')
    await api.hubWaveDetail(5)
    expect(String(fetchMock.mock.calls[1][0])).toContain('novelty=0')
  } finally {
    if (previous === null) localStorage.removeItem('mango.novelty')
    else localStorage.setItem('mango.novelty', previous)
  }
})

it('запрашивает обложку локального файла, если в волне нет cover', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const fetchMock = vi.fn().mockRejectedValue(new Error('fixture only'))
  vi.stubGlobal('fetch', fetchMock)
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(api, 'hubWaveDetail').mockResolvedValue({
    results: [{ id: 'local-fixture', songId: 'BBBBBBBBBBBBBBBBBBBBBB', artist: 'Fixture', title: 'Local artwork' }], degraded: null,
  })
  await act(async () => { render(<App2 />) })
  await act(async () => { fireEvent.click(screen.getByText('Только моё')) })
  expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/getCoverArt?') && new URL(String(url), location.href).searchParams.get('id') === 'mf-BBBBBBBBBBBBBBBBBBBBBB')).toBe(true)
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

it('первый трек нового режима не ждёт зависший каталог девять секунд', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('fixture only')))
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(api, 'hubHealth').mockResolvedValue(true)
  vi.spyOn(api, 'hubGain').mockResolvedValue({ db: 0, factor: 1, lufs: null })
  vi.spyOn(api, 'hubStreamResolve').mockImplementation(() => new Promise(resolve => {
    setTimeout(() => resolve({ url: 'http://fixture.invalid/late-catalog' }), 5000)
  }))
  vi.spyOn(api, 'hubYtUrl').mockResolvedValue('')
  vi.spyOn(api, 'hubWaveDetail').mockImplementation(async (_limit, _seed, scope, _novelty, exclude) => ({
    results: exclude?.length ? [] : scope === 'new'
      ? [{ id: 'cat:42', artist: 'Fixture', title: 'ColdCatalogTrack', source: 'catalog' }]
      : [{ id: '41', artist: 'Fixture', title: 'PreviousTrack' }],
    degraded: null,
  }))

  await act(async () => { render(<App2 />) })
  await act(async () => { fireEvent.click(screen.getByText('Включить')) })
  const audio = document.querySelector('audio')!
  expect(audio.src).toContain('PreviousTrack')
  audio.currentTime = 12
  await act(async () => { fireEvent.click(screen.getByText('Только новое')) })
  await act(async () => { fireEvent.timeUpdate(audio) })
  expect(document.querySelector('.time')?.textContent).toBe('0:00')
  await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
  const earlySrc = audio.src
  expect(earlySrc).toContain('ColdCatalogTrack')
  await act(async () => { await vi.advanceTimersByTimeAsync(1100) })
  expect(audio.src).toBe(earlySrc)
})
