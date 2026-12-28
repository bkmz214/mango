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

// Сценарий из живого лога: волна дошла до последнего трека очереди, догрузка новой
// порции падает, у текущего трека не запускается поток (/yt-audio 424, prepare 404).
// Плеер не должен оставаться с иконкой паузы (playing=true) на 0:00 без прогресса.
it('конец волны при упавшем topUp: мёртвый трек не висит вечно с playing=true на 0:00', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
    const u = String(input)
    if (u.includes('prepare=availability') || u.includes('prepare=complete')) {
      return new Response('', { status: 404 })
    }
    throw new Error('network')
  }))
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(api, 'hubStreamResolve').mockRejectedValue(Object.assign(new Error('нет точного источника'), { code: 'CAT_NO_SOURCE' }))
  vi.spyOn(api, 'hubGain').mockResolvedValue({ db: 0, factor: 1, lufs: null })
  vi.spyOn(api, 'hubYtUrl').mockResolvedValue('')
  vi.spyOn(api, 'hubHealth').mockResolvedValue(true)

  const firstBatch = [
    { id: '11', artist: 'Band', title: 'AlphaTrack' },
    { id: '12', artist: 'Band', title: 'BetaTrack' },
  ]
  const waveSpy = vi.spyOn(api, 'hubWaveDetail')
  let initialCalls = 0
  waveSpy.mockImplementation(async () => {
    initialCalls++
    if (initialCalls <= 1) return { results: firstBatch, degraded: null }
    return { results: [], error: 'wave source timeout', degraded: null }
  })

  await act(async () => { render(<App2 />) })
  await act(async () => { fireEvent.click(screen.getByText('Включить')) })
  await act(async () => { await vi.advanceTimersByTimeAsync(50) })
  const audio = document.querySelector('audio')!
  expect(audio.src).toContain('AlphaTrack')

  // Переходим на последний трек стартовой очереди.
  await act(async () => { fireEvent.click(screen.getByLabelText('Следующий трек')) })
  await act(async () => { await vi.advanceTimersByTimeAsync(50) })
  expect(audio.src).toContain('BetaTrack')

  // Даём фоновому догрузу завершиться ошибкой и ставим запрос «следующий» на последнем треке.
  await act(async () => { await vi.advanceTimersByTimeAsync(3000) })
  await act(async () => { fireEvent.click(screen.getByLabelText('Следующий трек')) })
  await act(async () => { await vi.advanceTimersByTimeAsync(100) })

  // Поток мёртвого трека падает так же, как в логе пользователя (424 / media error).
  await act(async () => { fireEvent.error(audio) })
  // 90 секунд без единого timeupdate/playing: плеер обязан либо уйти на другой трек,
  // либо остановиться с кнопкой «Включить», но не висеть на BetaTrack с «Выключить».
  for (let i = 0; i < 18; i++) {
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
  }

  const stuckOnDead = audio.src.includes('BetaTrack') && screen.queryByText('Выключить') !== null
  expect(stuckOnDead, `плеер застрял на мёртвом треке с playing=true (src=${audio.src}, note=${document.body.textContent?.slice(0, 300)})`).toBe(false)
})

it('конец волны без события error (onEnded, тишина 0:00): плеер не остаётся играть мёртвый трек с плашкой поиска', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network')))
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(api, 'hubStreamResolve').mockRejectedValue(Object.assign(new Error('нет точного источника'), { code: 'CAT_NO_SOURCE' }))
  vi.spyOn(api, 'hubGain').mockResolvedValue({ db: 0, factor: 1, lufs: null })
  vi.spyOn(api, 'hubYtUrl').mockResolvedValue('')
  vi.spyOn(api, 'hubHealth').mockResolvedValue(true)

  const waveSpy = vi.spyOn(api, 'hubWaveDetail')
  waveSpy.mockResolvedValueOnce({
    results: [
      { id: '21', artist: 'Band', title: 'GammaTrack' },
      { id: '22', artist: 'Band', title: 'DeltaTrack' },
    ],
    degraded: null,
  })
  waveSpy.mockResolvedValue({ results: [], error: 'wave source timeout', degraded: null })

  await act(async () => { render(<App2 />) })
  await act(async () => { fireEvent.click(screen.getByText('Включить')) })
  await act(async () => { await vi.advanceTimersByTimeAsync(50) })
  const audio = document.querySelector('audio')!
  expect(audio.src).toContain('GammaTrack')

  await act(async () => { fireEvent.click(screen.getByLabelText('Следующий трек')) })
  await act(async () => { await vi.advanceTimersByTimeAsync(100) })
  expect(audio.src).toContain('DeltaTrack')

  // Поток «закончился»/оборвался на 0:00 на последнем треке — фронт зовёт next() и ждёт хвост волны.
  await act(async () => { fireEvent.ended(audio) })
  for (let i = 0; i < 6; i++) {
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
  }

  const stuckPlayingZero = audio.src.includes('DeltaTrack') && screen.queryByText('Выключить') !== null
  expect(stuckPlayingZero).toBe(false)
  if (screen.queryByText('Включить')) {
    expect(screen.queryByText(/Ищу полную версию на YouTube/)).toBeNull()
  }
})

it('волна уходит с неиграбельного Night Dancer (нет полной версии, 0:00) и помечает его на хабе', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const fetchMock = vi.fn(async (input: unknown, _init?: { body?: unknown }) => {
    const u = String(input)
    if (u.includes('prepare=')) return new Response('', { status: 404 })
    throw new Error('network')
  })
  vi.stubGlobal('fetch', fetchMock)
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(api, 'hubStreamResolve').mockRejectedValue(Object.assign(new Error('нет точного источника'), { code: 'CAT_NO_SOURCE' }))
  vi.spyOn(api, 'hubGain').mockResolvedValue({ db: 0, factor: 1, lufs: null })
  vi.spyOn(api, 'hubYtUrl').mockResolvedValue('')
  vi.spyOn(api, 'hubHealth').mockResolvedValue(true)

  let first = true
  vi.spyOn(api, 'hubWaveDetail').mockImplementation(async (_limit, _seed, scope) => {
    if (scope === 'new') return {
      results: [
        { id: '6248', artist: 'Qura, pipenpodol', title: 'Night Dancer (Mylancore/Hardstyle) [SUPER SLOWED]' },
        { id: '6249', artist: 'Qura & pipenpodol', title: 'Night Dancer (Mylancore/Hardstyle) [ULTRA SLOWED]' },
      ], degraded: null,
    }
    if (!first) return { results: [], error: 'no more', degraded: null }
    first = false
    return {
      results: [
        { id: '1', artist: 'Dead Band', title: 'DeadOne' },
        { id: '6248', artist: 'Qura & pipenpodol', title: 'Night Dancer (Mylancore/Hardstyle) [SUPER SLOWED]' },
        { id: '3', artist: 'Good Band', title: 'GoodTrack' },
      ],
      degraded: null,
    }
  })

  await act(async () => { render(<App2 />) })
  await act(async () => { fireEvent.click(screen.getByText('Включить')) })
  await act(async () => { await vi.advanceTimersByTimeAsync(50) })
  const audio = document.querySelector('audio')!
  expect(audio.src).toContain('DeadOne')

  for (let i = 0; i < 40 && !audio.src.includes('GoodTrack'); i++) {
    await act(async () => { fireEvent.error(audio) })
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
  }

  expect(audio.src).toContain('GoodTrack')
  expect(screen.queryByText('Выключить')).not.toBeNull()
  const reported = fetchMock.mock.calls.some(([u, init]) => String(u).includes('/api/wave/unplayable') && String(init?.body || '').includes('Night Dancer'))
  expect(reported).toBe(true)
  await act(async () => { fireEvent.click(screen.getByText('Только новое')) })
  await act(async () => { await vi.advanceTimersByTimeAsync(50) })
  expect(decodeURIComponent(audio.src)).toContain('[ULTRA SLOWED]')
})
