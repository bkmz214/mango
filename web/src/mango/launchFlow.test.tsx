import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import * as api from '../api'
import App2 from './App2'

afterEach(() => {
  cleanup(); localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals()
})

async function launch(saved:boolean, titles = ['First recommendation']) {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('fetch', async (url:unknown) => {
    if (String(url).includes('/onboarding/clusters')) return Response.json({clusters:[{id:5,label:'Synth',samples:[]}]})
    if (String(url).includes('&prepare=local')) return new Response(null, { status: 404 })
    throw new Error('offline')
  })
  vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{})
  vi.spyOn(HTMLMediaElement.prototype,'play').mockResolvedValue(undefined)
  vi.spyOn(api,'hubHealth').mockResolvedValue(true)
  vi.spyOn(api,'hubOnbStatus').mockResolvedValue({done:saved})
  let requestId: string | undefined
  vi.spyOn(api,'hubCall').mockImplementation(async (path,body) => {
    if (path === '/onboarding/choice') requestId = JSON.parse(body!).requestId
    return path === '/onboarding/progress' ? JSON.stringify({ saved: true, running: false, requestId }) : '{"ok":true,"tracks":[]}'
  })
  vi.spyOn(api,'hubWaveDetail').mockResolvedValue({results:titles.map((title, i) => ({id:`cat:${i + 1}`,artist:'Band',title})),degraded:null})
  await act(async()=>{render(<StrictMode><App2 /></StrictMode>)})
}

it('чистый запуск открывает волну без выбора оборудования и без звука',async()=>{
  vi.spyOn(api,'hubHardware').mockResolvedValue(null)
  await launch(false)
  fireEvent.click(await screen.findByText('Настроить самостоятельно'))
  fireEvent.click(await screen.findByText('Synth'))
  fireEvent.click(screen.getByText('Далее')); fireEvent.click(screen.getByText('Далее'))
  fireEvent.click(screen.getByText('Собрать волну'))
  expect(await screen.findByRole('heading',{name:'First recommendation'},{timeout:3000})).toBeTruthy()
  expect(await screen.findByText('Профиль сохранён · подборка собрана')).toBeTruthy()
  expect(screen.queryByRole('heading',{name:'Как анализировать музыку?'})).toBeNull()
  expect(localStorage.getItem('mango.onb.pending')).toBeNull()
  expect(localStorage.getItem('onb-choice')).toContain('clusterIds')
  expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled()
  expect(api.hubWaveDetail).toHaveBeenCalledOnce()
})

it('первая волна собирается, даже если проверка внешней сети успела сказать «офлайн»', async () => {
  await launch(false)
  fireEvent.click(await screen.findByText('Настроить самостоятельно'))
  fireEvent.click(await screen.findByText('Synth'))
  fireEvent.click(screen.getByText('Далее')); fireEvent.click(screen.getByText('Далее'))
  // Раньше подбор сразу возвращал «Нет подключения», хотя локальный Hub жив.
  await act(async () => { window.dispatchEvent(new Event('offline')) })
  fireEvent.click(screen.getByText('Собрать волну'))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(screen.queryByText(/Нет подключения/)).toBeNull()
  expect(api.hubWaveDetail).toHaveBeenCalledOnce()
})
it.each(['auto', 'manual', 'exhausted'] as const)('первая волна: отказ записи (%s)', async (mode) => {
  const manual = mode === 'manual'
  const resolve = vi.spyOn(api, 'hubStreamResolve').mockImplementation(async id => {
    if ((id === 'cat:1' && manual) || (id === 'cat:3' && mode === 'auto')) return { url: 'http://127.0.0.1:4540/fixture.wav' }
    return { url: '' }
  })
  vi.spyOn(api, 'hubGain').mockResolvedValue({ db: 0, factor: 1, lufs: null })
  await launch(false, ['First recommendation', 'Second recommendation', 'Third recommendation', 'Fourth recommendation'])
  fireEvent.click(await screen.findByText('Настроить самостоятельно'))
  fireEvent.click(await screen.findByText('Synth'))
  fireEvent.click(screen.getByText('Далее')); fireEvent.click(screen.getByText('Далее'))
  fireEvent.click(screen.getByText('Собрать волну'))
  await screen.findByRole('heading', { name: 'First recommendation' })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Играть$/ })) })
  const audio = document.querySelector('audio')!
  // Подтверждённой записи нет — плеер обязан уйти в обычный YouTube-резолв
  // без exactRecording=1, иначе каталог без длительностей вообще не играет.
  const fallbackTo = (title: string) => waitFor(() => {
    expect(audio.src).toContain('/yt-audio')
    expect(audio.src).toContain('title=' + encodeURIComponent(title))
    expect(audio.src).not.toContain('exactRecording=1')
  })
  if (manual) {
    await waitFor(() => expect(audio.src).toContain('/fixture.wav'))
    const row = screen.getByRole('button', { name: 'Все версии: Second recommendation' }).closest('.track')!
    await act(async () => { fireEvent.click(row) })
    await fallbackTo('Second recommendation')
    await act(async () => { fireEvent.error(audio) })
    await screen.findByText(/Не удалось открыть выбранную запись/)
    expect(screen.getByRole('heading', { name: 'Second recommendation' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Играть$/ })).toBeTruthy()
  } else if (mode === 'exhausted') {
    for (const title of ['First recommendation', 'Second recommendation', 'Third recommendation']) {
      await fallbackTo(title)
      await act(async () => { fireEvent.error(audio) })
    }
    await screen.findByText(/Три записи подряд не запустились/)
    expect(screen.getByRole('button', { name: /^Играть$/ })).toBeTruthy()
  } else {
    await fallbackTo('First recommendation')
    await act(async () => { fireEvent.error(audio) })
    await fallbackTo('Second recommendation')
    await act(async () => { fireEvent.error(audio) })
    await waitFor(() => expect(audio.src).toContain('/fixture.wav'))
    expect(screen.getByRole('heading', { name: 'Third recommendation' })).toBeTruthy()
  }
  expect(resolve.mock.calls.map(([id]) => id)).toEqual(manual ? ['cat:1', 'cat:2'] : ['cat:1', 'cat:2', 'cat:3'])
})
it('профиль Hub без локальных настроек не проходит анкету повторно',async()=>{
  await launch(true)
  expect(await screen.findByRole('heading',{name:'First recommendation'})).toBeTruthy()
  expect(screen.queryByText('Настроить самостоятельно')).toBeNull()
  expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled()
})
it('повторяет загрузку библиотеки после позднего старта Navidrome', async () => {
  vi.useFakeTimers()
  const ping = vi.spyOn(api, 'ping').mockResolvedValueOnce(false).mockResolvedValue(true)
  vi.spyOn(api, 'albumList').mockResolvedValue([])
  vi.spyOn(api, 'playlists').mockResolvedValue([])
  vi.spyOn(api, 'getAllSongs').mockResolvedValue([])
  vi.spyOn(api, 'getStarred').mockResolvedValue([])
  try {
    await launch(true)
    await act(async () => { await vi.advanceTimersByTimeAsync(3500) })
    expect(ping.mock.calls.length).toBeGreaterThanOrEqual(2)
  } finally {
    vi.useRealTimers()
  }
})
it('сохраняет открытую анкету и жанр при отключении сети', async () => {
  await launch(false)
  fireEvent.click(await screen.findByText('Настроить самостоятельно'))
  const tile = await screen.findByRole('button', { name: /Synth, треков/ })
  fireEvent.click(tile)
  await act(async () => { window.dispatchEvent(new Event('offline')) })
  expect(screen.queryByRole('button', { name: /Synth, треков/ })).toHaveAttribute('aria-pressed', 'true')
  expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled()
})
it('неполный отчёт об оборудовании не ломает выбор CPU',async()=>{
  vi.stubGlobal('fetch',async()=>Response.json({ok:true}))
  expect(await api.hubHardware()).toBeNull()
})
