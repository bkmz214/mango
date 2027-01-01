import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import * as api from '../api'
import App2, { shouldRecordSkip, downloadedSong, downloadIdOf } from './App2'
import * as checks from './playbackChecks'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

async function wave(manual = false, mixed = false) {
  vi.useFakeTimers()
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(api, 'hubWaveDetail').mockResolvedValue({
    results: Array.from({ length: mixed ? 3 : manual ? 21 : 10 }, (_, i) => ({ id: String(manual ? i : i + 1), artist: 'Band', title: 'Song' + (manual ? i - 1 : i), ...(mixed && i === 1 ? { songId: 'local-song' } : {}) })),
    degraded: null,
  })
  vi.spyOn(api, 'hubStreamResolve').mockRejectedValue(Object.assign(new Error('нет точного источника'), { code: 'CAT_NO_SOURCE' }))
  vi.spyOn(api, 'hubGain').mockResolvedValue({ db: 0, factor: 1, lufs: null })
  await act(async () => { render(<App2 />) })
  await act(async () => { fireEvent.click(screen.getByText('Включить')) })
  if (manual) await act(async () => { fireEvent.click(screen.getByText('Song0')) })
  const audio = document.querySelector('audio')!
  Object.defineProperty(audio, 'played', { configurable: true, get: () => ({ length: audio.currentTime > 0 ? 1 : 0, start: () => 0, end: () => audio.currentTime }) })
  expect(api.hubWaveDetail).toHaveBeenCalled()
  expect(api.hubGain).toHaveBeenCalled()
  expect(audio.src).toContain('Song0')
  return audio
}

it('запуск без сети: доступны библиотека и поиск, нет обращений к сетевым подборкам', async () => {
  vi.useFakeTimers()
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
  const mix = vi.spyOn(api, 'hubMix')
  const waveRequest = vi.spyOn(api, 'hubWaveDetail')
  await act(async () => { render(<App2 />) })
  expect(screen.getByLabelText('Библиотека').getAttribute('aria-current')).toBe('page')
  expect(screen.getByLabelText('Импорт').getAttribute('aria-disabled')).toBe('true')
  expect(screen.getByText('Не в сети')).toBeTruthy()
  await act(async () => { fireEvent.click(screen.getByLabelText('Моя волна')) })
  expect(screen.getByText('Из скачанных')).toBeTruthy()
  expect(screen.getByTitle('Моя волна из скачанных').hasAttribute('disabled')).toBe(true)
  await act(async () => { fireEvent.click(screen.getByLabelText('Поиск')) })
  expect(screen.getByText('Поиск по скачанным трекам')).toBeTruthy()
  expect(mix).not.toHaveBeenCalled()
  expect(waveRequest).not.toHaveBeenCalled()
})

it('офлайн-волна запускает только уникальные скачанные треки, учитывает лайки и чередует артистов', async () => {
  vi.useFakeTimers()
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  const songs = ['other', 'second', 'liked', 'copy', 'cat:remote'].map(id => ({
    id, title: id === 'copy' ? 'liked' : id, artist: id === 'other' ? 'B' : 'A', duration: 120,
  }))
  vi.spyOn(api, 'ping').mockResolvedValue(true)
  vi.spyOn(api, 'getAllSongs').mockResolvedValue(songs)
  vi.spyOn(api, 'getStarred').mockResolvedValue([songs[2]])
  vi.spyOn(api, 'hubGain').mockReturnValue(new Promise(() => {}))
  const request = vi.spyOn(api, 'hubWaveDetail')
  await act(async () => { render(<App2 />) })
  await act(async () => { fireEvent.click(screen.getByLabelText('Моя волна')) })
  await act(async () => { fireEvent.click(screen.getByTitle('Моя волна из скачанных')) })
  expect(screen.getByLabelText('Очередь: 1 из 3')).toBeTruthy()
  const source = () => document.querySelector('audio')!.src
  expect(api.hubGain).not.toHaveBeenCalled()
  expect(source()).toBe(api.streamUrl('liked'))
  expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1)
  await act(async () => { fireEvent.click(screen.getByLabelText('Следующий трек')) })
  expect(source()).toBe(api.streamUrl('other'))
  expect(request).not.toHaveBeenCalled()
})

it('обрыв сети: пропускает онлайн-записи, восстановление сохраняет локальный источник', async () => {
  vi.spyOn(api,'ping').mockResolvedValue(true)
  vi.spyOn(api,'playlists').mockResolvedValue([{id:'pl',name:'Mixed',songCount:3}])
  vi.spyOn(api,'playlistSongs').mockResolvedValue(['cat:Intro','cat:Skip','saved'].map(id=>({id,title:id.split(':').pop()!,artist:'Tester',duration:120})))
  vi.spyOn(HTMLMediaElement.prototype,'load').mockImplementation(()=>{})
  const audio = await wave()
  for (const label of ['Плейлисты','Mixed','Intro']) await act(async()=>{fireEvent.click(screen.getAllByText(label)[0])})
  expect(audio.src).toContain('Intro')
  await act(async()=>{window.dispatchEvent(new Event('offline'))})
  expect(screen.getByLabelText('Очередь: 1 из 1')).toBeTruthy()
  const localSource = new URL(audio.src)
  expect(localSource.href).toBe(api.streamUrl('saved'))
  expect(screen.getByLabelText('Популярное').getAttribute('aria-disabled')).toBe('true')
  audio.currentTime = 37
  vi.stubGlobal('fetch',vi.fn(async (_url,init)=>{if(init?.method==='HEAD') return new Response(); throw new Error('stub')}))
  await act(async()=>{window.dispatchEvent(new Event('online'))})
  expect(screen.getByLabelText('Популярное').hasAttribute('disabled')).toBe(false)
  expect(audio.src).toBe(localSource.href)
  expect(audio.currentTime).toBe(37)
})

it('очередь офлайн: удаляет сетевые строки до и после текущей, сохраняет позицию и фильтрует новый выбор', async () => {
  vi.spyOn(api,'ping').mockResolvedValue(true)
  vi.spyOn(api,'playlists').mockResolvedValue([{id:'pl',name:'Mixed',songCount:5}])
  vi.spyOn(api,'playlistSongs').mockResolvedValue(['cat:Intro','First','cat:Skip','Second','cat:Outro'].map(id=>({id,title:id.split(':').pop()!,artist:'Tester',duration:120})))
  const audio = await wave()
  for (const label of ['Плейлисты','Mixed','Second']) await act(async()=>{fireEvent.click(screen.getAllByText(label)[0])})
  expect(screen.getByLabelText('Очередь: 4 из 5')).toBeTruthy()
  const src = audio.src
  audio.currentTime = 23
  await act(async()=>{window.dispatchEvent(new Event('offline'))})
  expect(screen.getByLabelText('Очередь: 2 из 2')).toBeTruthy()
  expect(audio.src).toBe(src)
  expect(audio.currentTime).toBe(23)
  await act(async()=>{fireEvent.click(screen.getAllByText('First')[0])})
  expect(screen.getByLabelText('Очередь: 1 из 2')).toBeTruthy()
  await act(async()=>{fireEvent.contextMenu(screen.getAllByText('Skip')[0])})
  await act(async()=>{fireEvent.click(screen.getByText('В очередь'))})
  expect(screen.getByLabelText('Очередь: 1 из 2')).toBeTruthy()
  await act(async()=>{fireEvent.click(screen.getByLabelText('Следующий трек'))})
  expect(audio.src).toBe(src)
})

it('сбой обеих HEAD-проверок не удаляет загружаемый и играющий поток', async () => {
  const audio = await wave()
  const src = audio.src
  const head = vi.fn().mockRejectedValue(new TypeError('unreachable'))
  vi.stubGlobal('fetch', (url: string, options?: RequestInit) => options?.method === 'HEAD' ? head(url) : Promise.reject(new Error('stub')))
  await act(async () => { window.dispatchEvent(new Event('online')) })
  await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
  expect(head.mock.calls.length).toBeGreaterThanOrEqual(4)
  expect(audio.src).toBe(src)
  fireEvent.playing(audio)
  fireEvent.timeUpdate(audio, {target:{currentTime:2}})
  await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
  expect(audio.src).toBe(src)
  fireEvent.click(screen.getByLabelText('Пауза'))
  await act(async () => { await vi.advanceTimersByTimeAsync(15000) })
  expect(audio.getAttribute('src')).toEqual(src)
  expect(audio.currentTime).toBe(2)
  expect(screen.getByLabelText('Очередь: 1 из 10')).toBeTruthy()
  await act(async () => { window.dispatchEvent(new Event('offline')) })
  expect(audio.getAttribute('src')).toBeNull()
})

it('не записывает несыгранный трек волны в недавние и вкус', async () => {
  const add = vi.spyOn(api, 'hubHistoryAdd').mockResolvedValue('ok')
  const audio = await wave()
  expect(add).not.toHaveBeenCalled()
  fireEvent.playing(audio)
  expect(add).not.toHaveBeenCalled()
  expect(JSON.parse(localStorage.getItem('mango.hist') || '[]')).toHaveLength(0)
})

it('записывает трек в историю после движения позиции, даже если playing пришёл на нуле', async () => {
  const add = vi.spyOn(api, 'hubHistoryAdd').mockResolvedValue('ok')
  const audio = await wave()
  fireEvent.playing(audio)
  fireEvent.timeUpdate(audio, { target: { currentTime: 0.2 } })
  fireEvent.timeUpdate(audio, { target: { currentTime: 2 } })
  expect(add).toHaveBeenCalledTimes(1)
  expect(JSON.parse(localStorage.getItem('mango.hist') || '[]')).toHaveLength(1)
})

it('без локальных песен сбрасывает поток, повторно проверяет сеть через пять секунд', async()=>{
  vi.spyOn(HTMLMediaElement.prototype,'load').mockImplementation(()=>{})
  const audio = await wave()
  await act(async()=>{window.dispatchEvent(new Event('offline'))})
  expect(audio.getAttribute('src')).toBeNull()
  expect(screen.getByLabelText('Очередь пуста')).toBeTruthy()
  expect(screen.getByText('Не в сети')).toBeTruthy()
  // Доступен только один из нескольких источников: этого достаточно, чтобы
  // считать сеть живой (раньше проверка молчала при navigator.onLine=false).
  vi.stubGlobal('fetch',vi.fn(async (url,init)=>{
    if(init?.method==='HEAD' && String(url)==='https://api.deezer.com/') return new Response()
    throw new Error('stub')
  }))
  await act(async()=>{await vi.advanceTimersByTimeAsync(5000)})
  expect(screen.queryByText('Не в сети')).toBeNull()
})

it('плейлист → моя волна сохраняет текущий трек и заменяет продолжение', async () => {
  vi.spyOn(api,'ping').mockResolvedValue(true)
  vi.spyOn(api,'playlists').mockResolvedValue([{id:'pl',name:'Тестовый микс',songCount:2}])
  vi.spyOn(api,'playlistSongs').mockResolvedValue(['Intro','Outro'].map(title=>({id:'cat:'+title,title,artist:'Tester',duration:120})))
  const audio = await wave()
  for (const label of ['Плейлисты','Тестовый микс','Intro','Моя волна']) {
    await act(async()=>{fireEvent.click(screen.getAllByText(label)[0])})
  }
  expect(screen.getByText('Плейлист · Тестовый микс · 1 из 2')).toBeTruthy()
  const src=audio.src
  fireEvent.playing(audio)
  audio.currentTime=32
  fireEvent.timeUpdate(audio)
  await act(async()=>{fireEvent.click(screen.getByLabelText('Вернуться к моей волне'))})
  expect(audio.src).toBe(src)
  expect(audio.currentTime).toBe(32)
  expect(screen.queryByLabelText('Вернуться к моей волне')).toBeNull()
  await act(async()=>{fireEvent.click(screen.getByLabelText('Следующий в волне'))})
  expect(audio.src).toContain('Song0')
})

it.each(['ended','next','return'])('история → персональная волна: %s', async mode => {
  const history = ['First','Last'].map(title=>({title,artist:'Tester',duration:120}))
  vi.spyOn(api,'hubHistory').mockResolvedValue(history as Awaited<ReturnType<typeof api.hubHistory>>)
  vi.spyOn(api,'hubHistoryAdd').mockResolvedValue('ok')
  const audio = await wave()
  await act(async()=>{fireEvent.click(screen.getByLabelText('Last — Tester'))})
  expect(screen.getByText('Недавно слушали · 2 из 2')).toBeTruthy()
  fireEvent.playing(audio)
  audio.currentTime=32
  fireEvent.timeUpdate(audio)
  if (mode==='return') {
    const src=audio.src
    await act(async()=>{fireEvent.click(screen.getByLabelText('Вернуться к моей волне'))})
    expect(audio.src).toBe(src)
    expect(audio.currentTime).toBe(32)
  }
  await act(async()=>{
    if (mode==='ended') fireEvent.ended(audio)
    else fireEvent.click(screen.getByLabelText('Следующий в волне'))
  })
  expect(screen.queryByLabelText('Вернуться к моей волне')).toBeNull()
  expect(audio.src).toContain('Song0')
})

it.each([
  [89, 180, true], [90, 180, false], [20, 40, false],
  [29, NaN, true], [30, Infinity, false],
] as const)('ручной skip: %s с из %s', async (pos, duration, expected) => {
  const log = vi.spyOn(api, 'hubListen').mockResolvedValue(true)
  const audio = await wave()
  Object.defineProperty(audio, 'duration', { value: duration })
  fireEvent.playing(audio)
  audio.currentTime = pos
  await act(async () => { fireEvent.click(screen.getByLabelText('Следующий трек')) })
  expect(log).toHaveBeenCalledWith(expect.objectContaining({ type: 'start' }))
  const skips = log.mock.calls.filter(([e]) => e.type === 'skip')
  expect(skips).toHaveLength(expected ? 1 : 0)
  if (expected) expect(skips[0][0]).toMatchObject({ pos, dur: Number.isFinite(duration) ? duration : undefined })
})

it.each([[10, 'skip'],[65, 'finish']] as const)('учитываем %s секунд звука, а не позицию после перемотки', async (seconds, type) => {
  const log = vi.spyOn(api, 'hubListen').mockResolvedValue(true)
  const audio = await wave()
  Object.defineProperty(audio,'duration',{value:100})
  Object.defineProperty(audio,'played',{value:{length:2,start:(i:number)=>i ? 95 : 0,end:(i:number)=>i ? 100 : seconds-5}})
  fireEvent.playing(audio)
  audio.currentTime = 99
  await act(async () => { fireEvent.click(screen.getByLabelText('Следующий трек')) })
  expect(log).toHaveBeenCalledWith(expect.objectContaining({type,pos:seconds,dur:100}))
})
it('перемотка к концу не считается дослушиванием',async()=>{
  const log = vi.spyOn(api,'hubListen').mockResolvedValue(true)
  const audio = await wave()
  Object.defineProperty(audio,'duration',{value:100})
  Object.defineProperty(audio,'played',{value:{length:1,start:()=>98,end:()=>100}})
  fireEvent.playing(audio)
  audio.currentTime=100
  await act(async()=>{fireEvent.ended(audio)})
  expect(log).not.toHaveBeenCalledWith(expect.objectContaining({type:'finish'}))
})
it('пустой played после перемотки не даёт плюса за трек', async () => {
  const log = vi.spyOn(api, 'hubListen').mockResolvedValue(true)
  const audio = await wave()
  Object.defineProperty(audio, 'duration', { value: 100 })
  Object.defineProperty(audio, 'played', { value: { length: 0 } })
  fireEvent.playing(audio)
  audio.currentTime = 95
  await act(async () => { fireEvent.click(screen.getByLabelText('Следующий трек')) })
  expect(log.mock.calls.some(([e]) => e.type === 'finish' || e.type === 'skip')).toBe(false)
})
it('ручной skip превью не меняет вкус', () => {
  expect(shouldRecordSkip(4, 30, true)).toBe(false)
  expect(shouldRecordSkip(4, 30, false)).toBe(true)
})

it.each(['zero', 'waiting', 'recovered'])('загрузка не считается отказом от песни: %s', async state => {
  const log = vi.spyOn(api, 'hubListen').mockResolvedValue(true)
  const audio = await wave()
  fireEvent.playing(audio)
  if (state !== 'zero') {
    fireEvent.timeUpdate(audio, { target: { currentTime: 4 } })
    fireEvent.waiting(audio)
    if (state === 'recovered') fireEvent.timeUpdate(audio, { target: { currentTime: 5 } })
  }
  await act(async () => { fireEvent.click(screen.getByLabelText('Следующий трек')) })
  expect(log.mock.calls.filter(([e]) => e.type === 'skip')).toHaveLength(state === 'recovered' ? 1 : 0)
})

it('ложный playing и зависание не снимают ручной выбор, повтор остаётся на нём', async () => {
  const audio = await wave(true)
  const selected = audio.src
  fireEvent.playing(audio)
  for (const ms of [12000, 750, 15000]) await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
  expect(audio.src).toBe(selected)
  expect(screen.getByText(/Трек не запустился.*Играть/)).toBeTruthy()
  await act(async () => { fireEvent.click(screen.getByLabelText('Играть')) })
  expect(audio.src).toContain('Song0')
  expect(audio.src).toContain('retry=1')
})

it('не заменяет вручную выбранный трек при отказе обоих источников и сообщает причину', async () => {
  const audio = await wave(true)
  vi.spyOn(api, 'hubYtUrl').mockResolvedValue('')
  for (let i = 0; i < 2; i++) {
    await act(async () => { fireEvent.error(audio) })
    await act(async () => { await vi.advanceTimersByTimeAsync(800) })
  }
  expect(audio.src).toContain('Song0')
  expect(screen.getByText(/Не удалось открыть поток.*Играть/)).toBeTruthy()
})

it('ручной skip после ошибки источника не меняет вкус', async () => {
  const log = vi.spyOn(api, 'hubListen').mockResolvedValue(true)
  const audio = await wave()
  fireEvent.playing(audio)
  Object.defineProperty(audio, 'error', { value: { code: 2 } })
  await act(async () => { fireEvent.click(screen.getByLabelText('Следующий трек')) })
  expect(log).toHaveBeenCalledWith(expect.objectContaining({ type: 'start' }))
  expect(log).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'skip' }))
})

it.each([true, false])('продолжает волну через 10, 20 и 30 треков (выбор из очереди: %s)', async manual => {
  const audio = await wave(manual)
  vi.mocked(api.hubWaveDetail).mockImplementation(async (_, __, ___, ____, exclude) => {
    const offset = exclude!.length - (manual ? 1 : 0) // до ручного выбора есть ещё Song-1
    const batch = Array.from({ length: 10 }, (_, i) => ({ id: String(offset + i + 1), artist: 'Band', title: 'Song' + (offset + i) }))
    return { results: [{ id: 'other', artist: 'Band', title: 'Song0' }, batch[0], ...batch], degraded: null }
  })
  for (let i = 1; i <= 31; i++) {
    await act(async () => {
      fireEvent.playing(audio)
      if (i % 3) fireEvent.ended(audio)
      else fireEvent.click(screen.getByLabelText('Следующий трек'))
    })
    expect(audio.src).toContain('Song' + i)
  }
  const calls = vi.mocked(api.hubWaveDetail).mock.calls.filter(args => args[4]?.length)
  expect(calls.length).toBeGreaterThan(0)
  for (const args of calls) expect(args[6]).toEqual(JSON.stringify(args[4]!.at(-1)!.split('|')))
})

it('после двух пропусков граница обновления — текущая песня, не конец старой очереди', async () => {
  vi.spyOn(api, 'hubListen').mockResolvedValue(true)
  const audio = await wave()
  vi.mocked(api.hubWaveDetail).mockClear()
  for (let i=0;i<2;i++) {
    fireEvent.playing(audio)
    audio.currentTime = 2
    await act(async () => { fireEvent.click(screen.getByLabelText('Следующий трек')) })
  }
  expect(vi.mocked(api.hubWaveDetail).mock.calls.at(-1)?.[6]).toBe('["Band","Song2"]')
})

it('ручной скип последнего трека сразу останавливает звук до догрузки волны', async () => {
  const audio = await wave()
  let finish!: () => void
  vi.mocked(api.hubWaveDetail).mockReturnValue(new Promise(resolve => {
    finish = () => resolve({ results: [{ id: '11', title: 'Song10', artist: 'Band' }], degraded: null })
  }))
  for (let i = 0; i < 9; i++) await act(async () => { fireEvent.ended(audio) })
  expect(audio.src).toContain('Song9')
  vi.mocked(audio.pause).mockClear()
  await act(async () => { fireEvent.click(screen.getByLabelText('Следующий трек')) })
  expect(audio.pause).toHaveBeenCalled()
  vi.mocked(audio.play).mockClear()
  await act(async () => { finish() })
  expect(audio.src).toContain('Song10')
  expect(audio.play).toHaveBeenCalled()
})

it('поздняя догрузка не снимает паузу на границе волны', async () => {
  const audio = await wave()
  let finish!: () => void
  vi.mocked(api.hubWaveDetail).mockReturnValueOnce(new Promise(resolve => {
    finish = () => resolve({ results: [{ id: '11', title: 'Song10', artist: 'Band' }], degraded: null })
  }))
  for (let i = 0; i < 10; i++) await act(async () => { fireEvent.ended(audio) })
  fireEvent.click(screen.getByText('Выключить'))
  vi.mocked(audio.play).mockClear()
  await act(async () => { finish() })
  expect(audio.play).not.toHaveBeenCalled()
  expect(screen.getByText('Включить')).toBeTruthy()
})

it('не пересоздаёт кнопки плеера при движении прогресса, буферизации и смене песни', async () => {
  const audio = await wave()
  fireEvent.click(document.querySelector('.expand-btn')!)
  const icons = () => Array.from(document.querySelectorAll('.landscape-play, .play-btn'))
  const pause = icons()
  expect(pause).toHaveLength(3)
  const unchanged = (expected: Element[]) => {
    const current = icons()
    expect(current).toHaveLength(3)
    current.forEach((icon, i) => expect(icon === expected[i]).toBe(true))
  }
  fireEvent.playing(audio)
  fireEvent.timeUpdate(audio, { target: { currentTime: 1 } })
  await act(async () => { await vi.advanceTimersByTimeAsync(300) })
  unchanged(pause)
  fireEvent.waiting(audio)
  fireEvent.stalled(audio)
  fireEvent.playing(audio)
  await act(async () => { fireEvent.ended(audio) })
  expect(audio.src).toContain('Song1')
  unchanged(pause)
  vi.spyOn(api, 'hubYtUrl').mockResolvedValue('')
  await act(async () => { fireEvent.error(audio) })
  unchanged(pause)
  fireEvent.click(screen.getByText('Выключить'))
  const play = icons()
  expect(play).toHaveLength(3)
  expect(play.every(button => button.querySelector('svg.lucide-play'))).toBe(true)
  fireEvent.timeUpdate(audio, { target: { currentTime: 2 } })
  unchanged(play)
})

it('trace: связывает playing, первое движение и ошибку только с текущим запуском YouTube', async () => {
  const audio = await wave()
  vi.spyOn(api, 'hubYtUrl').mockResolvedValue('')
  const params = new URL(audio.src).searchParams
  const trace = params.get('trace')
  expect(trace).toMatch(/^[a-zA-Z0-9-]{8,36}$/)
  expect(params.has('retry')).toBe(false)
  fireEvent.playing(audio)
  fireEvent.playing(audio)
  fireEvent.timeUpdate(audio, { target: { currentTime: 0 } })
  const events = () => vi.mocked(fetch).mock.calls.filter(([url]) => url === api.HUB_BASE + '/api/playback-trace')
    .map(([, init]) => [init?.method, JSON.parse(String(init?.body))])
  expect(events()).toEqual([['POST', { trace, stage: 'playing' }]])
  fireEvent.timeUpdate(audio, { target: { currentTime: 1 } })
  fireEvent.timeUpdate(audio, { target: { currentTime: 2 } })
  await act(async () => { fireEvent.error(audio) })
  expect(events()).toEqual(['playing', 'progress', 'error'].map(stage => ['POST', { trace, stage }]))
  await act(async () => { fireEvent.click(screen.getByLabelText('Следующий трек')) })
  expect(new URL(audio.src).searchParams.get('trace')).not.toBe(trace)
  expect(new URL(audio.src).searchParams.has('retry')).toBe(false)
})

it.each([true,false])('временная недоступность: ручной выбор %s', async manual => {
  const audio = await wave(manual)
  const file = audio.src
  const direct = vi.spyOn(api,'hubYtUrl').mockResolvedValue('')
  vi.mocked(fetch).mockImplementation(async url => {
    if (![file + '&prepare=complete', file + '&prepare=availability'].includes(String(url))) throw Error('offline')
    return new Response(null, {status:424})
  })
  await act(async () => { fireEvent.error(audio) })
  expect(direct).not.toHaveBeenCalled()
  if (manual) {
    expect(screen.queryByText(/Трек временно недоступен/)).toBeTruthy()
    expect(audio.src).not.toContain('Song1')
    await act(async () => { fireEvent.click(screen.getByLabelText('Играть')) })
    expect(audio.src).toContain('retry=1')
  } else expect(audio.src).toContain('Song1')
})

it('повторяет запрос, если запасной источник пуст', async () => {
  const audio = await wave()
  vi.spyOn(api, 'hubYtUrl').mockResolvedValue('')
  const gain = vi.mocked(api.hubGain).mockClear()
  await act(async () => { fireEvent.error(audio) })
  await act(async () => { await vi.advanceTimersByTimeAsync(4100) })
  expect(gain).toHaveBeenCalled()
})

it.each(['pending', 'stalled', 'playing'])('волна: поздний кэш после ошибки старта, резерв %s', async state => {
  const audio = await wave()
  const src = audio.src
  let finish!: (url: string) => void
  vi.spyOn(api, 'hubYtUrl').mockReturnValue(new Promise(resolve => { finish = resolve }))
  await act(async () => { await vi.advanceTimersByTimeAsync(14022) })
  vi.mocked(fetch).mockImplementation(async url => {
    if (String(url) !== src + '&prepare=complete') throw new Error('offline')
    await new Promise(resolve => setTimeout(resolve, 1000))
    return new Response(null, { status: 204 })
  })
  await act(async () => { fireEvent.error(audio) })
  const direct = 'https://example.org/full'
  if (state !== 'pending') await act(async () => { finish(direct) })
  if (state === 'playing') fireEvent.playing(audio)
  vi.mocked(audio.play).mockClear()
  await act(async () => { await vi.advanceTimersByTimeAsync(1100) })
  if (state === 'playing') {
    expect(new URL(audio.src).searchParams.get('u')).toBe(direct)
    expect(audio.play).not.toHaveBeenCalled()
    return
  }
  expect(audio.play).toHaveBeenCalledTimes(1)
  await act(async () => { finish(direct) })
  expect(audio.src).toBe(src)
})

it('поздний ответ не заменяет следующую песню', async () => {
  const audio = await wave()
  let finish!: (url: string) => void
  vi.spyOn(api, 'hubYtUrl').mockReturnValue(new Promise(resolve => { finish = resolve }))
  fireEvent.error(audio)
  await act(async () => { fireEvent.click(screen.getByLabelText('Следующий трек')) })
  expect(audio.src).toContain('Song1')
  await act(async () => { finish('https://example.org/old') })
  expect(audio.src).toContain('Song1')
})

it('запоздалое ended после паузы не включает следующую песню', async () => {
  const audio = await wave()
  fireEvent.playing(audio)
  fireEvent.click(screen.getByText('Выключить'))
  vi.mocked(audio.play).mockClear()
  await act(async () => { fireEvent.ended(audio) })
  expect(audio.src).toContain('Song0')
  expect(audio.play).not.toHaveBeenCalled()
  expect(screen.getByText('Включить')).toBeTruthy()
})

it('запоздалое ended во время подготовки не пропускает ручной выбор', async () => {
  const audio = await wave()
  fireEvent.playing(audio)
  vi.mocked(api.hubGain).mockReturnValueOnce(new Promise(() => {}))
  await act(async () => { fireEvent.click(screen.getByLabelText('Следующий трек')) })
  expect(audio.src).toContain('Song0')
  await act(async () => { fireEvent.ended(audio) })
  await act(async () => { await vi.advanceTimersByTimeAsync(350) })
  expect(audio.src).toContain('Song1')
})

it('запоздалый отказ play после возобновления не останавливает следующую песню', async () => {
  const audio = await wave()
  fireEvent.playing(audio)
  fireEvent.click(screen.getByText('Выключить'))
  Object.defineProperty(audio, 'readyState', { configurable: true, value: 4 })
  let rejectResume!: (reason: Error) => void
  vi.mocked(audio.play).mockImplementationOnce(() => new Promise<void>((_, reject) => { rejectResume = reject }))
  await act(async () => { fireEvent.click(screen.getByText('Включить')) })
  await act(async () => { fireEvent.click(screen.getByLabelText('Следующий трек')) })
  expect(audio.src).toContain('Song1')
  fireEvent.playing(audio)
  fireEvent.timeUpdate(audio, { target: { currentTime: 1 } })
  vi.mocked(audio.pause).mockClear()
  await act(async () => { rejectResume(new DOMException('old source', 'NotSupportedError')) })
  expect(audio.pause).not.toHaveBeenCalled()
  expect(screen.getByText('Выключить')).toBeTruthy()
  expect(audio.src).toContain('Song1')
})

it('пауза отменяет запланированный повтор', async () => {
  const audio = await wave()
  vi.spyOn(api, 'hubYtUrl').mockResolvedValue('')
  await act(async () => { fireEvent.error(audio) })
  fireEvent.click(screen.getByText('Выключить'))
  const gain = vi.mocked(api.hubGain).mockClear()
  await act(async () => { await vi.advanceTimersByTimeAsync(4100) })
  expect(gain).not.toHaveBeenCalled()
})

it('заново открывает второй трек после ошибки, паузы и включения', async () => {
  const audio = await wave()
  await act(async () => { fireEvent.ended(audio) })
  expect(audio.src).toContain('Song1')
  vi.spyOn(api, 'hubYtUrl').mockResolvedValue('')
  Object.defineProperty(audio, 'error', { value: { code: 4 }, configurable: true })
  await act(async () => { fireEvent.error(audio) })
  fireEvent.click(screen.getByText('Выключить'))
  const src = vi.spyOn(audio, 'src', 'set')
  await act(async () => { fireEvent.click(screen.getByText('Включить')) })
  expect(src).toHaveBeenCalledWith(expect.stringContaining('Song1'))
})

it('ручной повтор после ошибки в волне не уступает место следующей песне', async () => {
  const audio = await wave()
  vi.spyOn(api, 'hubYtUrl').mockResolvedValue('')
  await act(async () => { fireEvent.error(audio) })
  fireEvent.click(screen.getByText('Выключить'))
  await act(async () => { fireEvent.click(screen.getByText('Включить')) })
  expect(audio.src).toContain('retry=1')
  for (let i = 0; i < 2; i++) {
    await act(async () => { fireEvent.error(audio) })
    await act(async () => { await vi.advanceTimersByTimeAsync(800) })
  }
  expect(audio.src).toContain('Song0')
  expect(screen.getByLabelText('Играть')).toBeTruthy()
})

it('не ждёт зависшую нормализацию при переходе на вторую песню', async () => {
  const audio = await wave()
  vi.mocked(api.hubGain).mockReturnValueOnce(new Promise(() => {}))
  fireEvent.ended(audio)
  await act(async () => { await vi.advanceTimersByTimeAsync(500) })
  expect(audio.src).toContain('Song1')
})

it('не включает второй трек после паузы во время подготовки', async () => {
  const audio = await wave()
  let finish!: () => void
  vi.mocked(api.hubGain).mockReturnValueOnce(new Promise(resolve => {
    finish = () => resolve({ db: 0, factor: 1, lufs: null })
  }))
  fireEvent.ended(audio)
  fireEvent.click(screen.getByText('Выключить'))
  vi.mocked(audio.play).mockClear()
  await act(async () => { finish() })
  expect(audio.play).not.toHaveBeenCalled()
})

it.each(['pending', 'direct', 'retry'])('общий срок старта волны 20 с: %s', async mode => {
  const audio = await wave()
  expect(new URL(audio.src).pathname).toBe('/yt-audio')
  const direct = vi.spyOn(api, 'hubYtUrl').mockResolvedValue('https://example.org/full')
  if (mode === 'pending') direct.mockReturnValue(new Promise<string>(() => {}))
  const reopen = vi.spyOn(audio, 'src', 'set')
  const tick = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms) }) }
  if (mode === 'retry') {
    await tick(14999)
    expect(reopen).not.toHaveBeenCalled()
    await tick(1)
    await tick(750)
    expect(reopen).toHaveBeenCalledWith(expect.stringContaining('Song0'))
    await tick(1000)
  } else await tick(14000)
  await act(async () => { fireEvent.error(audio) })
  expect(direct).toHaveBeenCalled()
  if (mode !== 'pending') expect(new URL(audio.src).pathname).toBe('/audio')
  await tick(mode === 'retry' ? 3249 : 5999)
  expect(audio.src).not.toContain('Song1')
  await tick(1)
  expect(audio.src).toContain('Song1')
})

it('подхватывает готовый файл через пять секунд тишины резервного потока', async () => {
  const audio = await wave(true)
  const file = audio.src
  vi.spyOn(api, 'hubYtUrl').mockResolvedValue('https://example.org/full')
  const started = Date.now()
  vi.mocked(fetch).mockImplementation(async url => {
    if (String(url) !== file + '&prepare=complete') throw new Error('offline')
    return new Response(null, { status: Date.now() - started >= 5000 ? 204 : 202 })
  })
  await act(async () => { fireEvent.error(audio) })
  expect(new URL(audio.src).pathname).toBe('/audio')
  await act(async () => { await vi.advanceTimersByTimeAsync(12100) })
  expect(audio.src).toBe(file)
})

it.each(['error', 'silent', 'paused', 'missing'])('поздний файл после 404 и резервного потока: %s', async mode => {
  const audio = await wave()
  const file = audio.src
  vi.spyOn(api, 'hubYtUrl').mockResolvedValue('https://example.org/full')
  await act(async () => { await vi.advanceTimersByTimeAsync(14022) })
  let checks = 0
  vi.mocked(fetch).mockImplementation(async url => {
    if (String(url) !== file + '&prepare=complete') throw new Error('offline')
    return new Response(null, { status: ++checks === 1 || mode === 'missing' ? 404 : 204 })
  })
  await act(async () => { fireEvent.error(audio) })
  expect(new URL(audio.src).pathname).toBe('/audio')
  vi.mocked(audio.play).mockClear()
  if (mode === 'paused') fireEvent.click(screen.getByText('Выключить'))
  if (mode === 'error' || mode === 'missing') await act(async () => { fireEvent.error(audio) })
  await act(async () => { await vi.advanceTimersByTimeAsync(600) })
  if (mode === 'paused' || mode === 'missing') {
    expect(audio.play).not.toHaveBeenCalled()
  } else {
    expect(audio.src).toBe(file)
    expect(audio.play).toHaveBeenCalledTimes(1)
  }
})

it('после сетевого обрыва продолжает ту же песню с позиции обрыва даже при отказе резерва', async () => {
  const audio = await wave()
  vi.spyOn(api, 'hubYtUrl').mockResolvedValue('https://example.org/full')
  fireEvent.playing(audio)
  fireEvent.timeUpdate(audio, { target: { currentTime: 11.7 } })
  await act(async () => { fireEvent.error(audio) })
  if (new URL(audio.src).pathname === '/audio') {
    audio.currentTime = 0
    await act(async () => { fireEvent.error(audio) })
  }
  await act(async () => { await vi.advanceTimersByTimeAsync(800) })
  expect(audio.src).toContain('Song0')
  audio.currentTime = 0
  Object.defineProperty(audio, 'duration', { configurable: true, value: 131 })
  fireEvent.loadedMetadata(audio)
  expect(audio.currentTime).toBeCloseTo(11.7)
  await act(async () => { fireEvent.click(screen.getByLabelText('Следующий трек')) })
  audio.currentTime = 0
  fireEvent.loadedMetadata(audio)
  expect(audio.currentTime).toBe(0)
})

it.each(['late', 'hung'])('волна без резерва отличает поздний старт от зависания: %s', async mode => {
  const audio = await wave()
  Object.defineProperty(audio, 'networkState', {configurable:true, value:HTMLMediaElement.NETWORK_LOADING})
  Object.defineProperty(audio, 'readyState', {configurable:true, value:HTMLMediaElement.HAVE_NOTHING})
  const initial = audio.src
  await act(async () => { await vi.advanceTimersByTimeAsync(10694) })
  expect(audio.src).toBe(initial)
  if (mode === 'late') {
    Object.defineProperty(audio, 'readyState', {configurable:true, value:HTMLMediaElement.HAVE_ENOUGH_DATA})
    fireEvent.playing(audio)
    for (let i = 1; i <= 10; i++) {
      audio.currentTime = i
      fireEvent.timeUpdate(audio)
      await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    }
    expect(audio.src).toBe(initial)
    return
  }
  // Даём React применить повторный запуск до истечения общего срока.
  const reopen = vi.spyOn(audio, 'src', 'set')
  await act(async () => { await vi.advanceTimersByTimeAsync(19000 - 10694) })
  expect(audio.src).toContain('Song0')
  expect(reopen).toHaveBeenCalledWith(expect.stringContaining('Song0'))
  await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
  expect(audio.src).toContain('Song1')
})

it('восстанавливает зависший старт даже без события stalled', async () => {
  const audio = await wave()
  await act(async () => { fireEvent.ended(audio) })
  const src = vi.spyOn(audio, 'src', 'set')
  await act(async () => { await vi.advanceTimersByTimeAsync(20500) })
  expect(src).toHaveBeenCalledWith(expect.stringContaining('Song1'))
})

it.each(['pending', 'silent', 'error'])('волна пропускает недоступный трек после обрыва: %s', async mode => {
  const audio = await wave()
  fireEvent.playing(audio)
  await act(async () => { fireEvent.ended(audio) })
  expect(audio.src).toContain('Song1')
  fireEvent.playing(audio)
  let late!: (url: string) => void
  const direct = vi.spyOn(api, 'hubYtUrl').mockResolvedValue('https://example.org/full')
  if (mode === 'pending') direct.mockReturnValueOnce(new Promise(resolve => { late = resolve }))
  const reopen = vi.spyOn(audio, 'src', 'set')
  await act(async () => { fireEvent.error(audio) })
  if (mode === 'error') await act(async () => { fireEvent.error(audio) })
  await act(async () => { await vi.advanceTimersByTimeAsync(mode === 'error' ? 4100 : 20000) })
  expect(reopen).toHaveBeenCalledWith(expect.stringContaining('Song1'))
  if (late) await act(async () => { late('https://example.org/old') })
  expect(audio.src).toContain('Song1')
  await act(async () => { fireEvent.error(audio) })
  await act(async () => { fireEvent.error(audio) })
  await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
  expect(audio.src).toContain('Song2')
  fireEvent.playing(audio)
  for (const currentTime of [10, 20, 30]) {
    await act(async () => { await vi.advanceTimersByTimeAsync(10000) })
    fireEvent.timeUpdate(audio, { target: { currentTime } })
  }
  expect(audio.src).toContain('Song2')
})

it('повторные playing без движения не маскируют зависание', async () => {
  const audio = await wave()
  const src = vi.spyOn(audio, 'src', 'set')
  fireEvent.playing(audio)
  await act(async () => { await vi.advanceTimersByTimeAsync(8000) })
  fireEvent.playing(audio)
  await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
  expect(src).toHaveBeenCalledWith(expect.stringContaining('Song0'))
  await act(async () => { await vi.advanceTimersByTimeAsync(16000) })
  expect(audio.src).toContain('Song1')
})

it('пауза после playing отменяет контроль прогресса', async () => {
  const audio = await wave()
  fireEvent.playing(audio)
  fireEvent.click(screen.getByText('Выключить'))
  const src = vi.spyOn(audio, 'src', 'set')
  await act(async () => { await vi.advanceTimersByTimeAsync(35000) })
  expect(src).not.toHaveBeenCalled()
  expect(screen.getByText('Включить')).toBeTruthy()
})

it('пауза во время восстановления отменяет переход к следующему треку', async () => {
  const audio = await wave()
  for (let i = 0; i < 4; i++) {
    fireEvent.playing(audio)
    // Reach delayed recovery after brief playback, not consecutive zero-progress failures.
    if (i >= 2) {
      audio.currentTime = 0.5
      fireEvent.timeUpdate(audio)
    }
    await act(async () => { await vi.advanceTimersByTimeAsync(13000) })
  }
  expect(audio.src).toContain('Song2')
  fireEvent.click(screen.getByText('Выключить'))
  await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
  expect(screen.getByText('Включить')).toBeTruthy()
  expect(audio.src).toContain('Song2')
})

it.each(['progress','pause'])('статус медленного старта сохраняется при ложном playing до %s', async mode => {
  const audio = await wave()
  const status = () => screen.queryByText(/^Загрузка трека…/)
  expect(status()).toBeNull()
  await act(async () => { await vi.advanceTimersByTimeAsync(1500) })
  fireEvent.playing(audio)
  expect(status()).toBeTruthy()
  if (mode === 'progress') fireEvent.timeUpdate(audio, {target:{currentTime:1}})
  else fireEvent.click(screen.getByLabelText('Пауза'))
  expect(status()).toBeNull()
})

it('ложные playing без прогресса не пролистывают несколько песен подряд', async () => {
  const audio = await wave()
  for (const i of [0, 0, 1]) {
    expect(audio.src).toContain('Song' + i)
    fireEvent.playing(audio)
    await act(async () => { await vi.advanceTimersByTimeAsync(13000) })
  }
  expect(audio.src).toContain('Song1')
  expect(screen.getByText(/Нажмите «Играть»/)).toBeTruthy()
  await act(async () => { fireEvent.click(screen.getByLabelText('Играть')) })
  expect(audio.src).toContain('Song1')
})

it('после пяти записей с кратким прогрессом менее двух секунд останавливается', async () => {
  const audio = await wave()
  for (const i of [0, 0, 1, 2, 3, 4]) {
    expect(audio.src).toContain('Song' + i)
    fireEvent.playing(audio)
    if (i > 0) {
      audio.currentTime = 0.5
      fireEvent.timeUpdate(audio)
    }
    await act(async () => { await vi.advanceTimersByTimeAsync(13000) })
    if (i === 2) {
      expect(audio.src).toContain('Song2')
      await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
    }
  }
  expect(screen.getByText('Включить')).toBeTruthy()
  expect(screen.getByText(/Пять треков/)).toBeTruthy()
  await act(async () => { fireEvent.click(screen.getByText('Включить')) })
  expect(audio.src).toContain('Song5')
  fireEvent.playing(audio)
  await act(async () => { await vi.advanceTimersByTimeAsync(13000) })
  expect(screen.getByText('Выключить')).toBeTruthy()
})

it.each(['ended', 'error'])('запас волны обходит 502 и превью без ожидания: %s', async event => {
  const audio = await wave()
  fireEvent.playing(audio)
  const checked: string[] = []
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  const src = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src')!
  vi.spyOn(HTMLMediaElement.prototype, 'src', 'set').mockImplementation(function (this: HTMLMediaElement, url: string) {
    src.set!.call(this, url)
    if (this === audio) return
    Object.defineProperty(this, 'duration', { value: url.includes('Song2') ? 30 : 180 })
    fireEvent.canPlay(this)
  })
  vi.stubGlobal('fetch', async (url: string) => {
    if (!String(url).includes('/yt-audio?')) throw new Error('offline')
    const params = new URL(url).searchParams
    if (params.get('prepare') === 'complete') return new Response(null, { status: 404 })
    checked.push(params.get('title')!)
    if (url.includes('Song1')) return new Response(null, {status: 502})
    return new Response(new Uint8Array(4096), { status: 206, headers: { 'Content-Type': 'audio/mp4', 'Content-Range': 'bytes 0-4095/5000000' } })
  })
  vi.mocked(audio.play).mockClear()
  await act(async () => { await vi.advanceTimersByTimeAsync(1500) })
  expect(checked).toEqual(['Song1', 'Song2', 'Song3', 'Song4', 'Song5', 'Song6', 'Song7'])
  expect(audio.play).not.toHaveBeenCalled()
  await act(async () => { if (event === 'ended') fireEvent.ended(audio); else fireEvent.error(audio) })
  expect(audio.src).toContain('Song3')
  await act(async () => { fireEvent.ended(audio) })
  expect(audio.src).toContain('Song4')
})

it('после пяти песен три быстрых перехода сохраняют подготовку следующей записи', async () => {
  const warm = vi.spyOn(api, 'hubWarm').mockResolvedValue(true)
  const audio = await wave(true)
  const checked: string[] = []
  const signals: AbortSignal[] = []
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  const src = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src')!
  vi.spyOn(HTMLMediaElement.prototype, 'src', 'set').mockImplementation(function (this: HTMLMediaElement, url: string) {
    src.set!.call(this, url)
    if (this === audio) return
    Object.defineProperty(this, 'duration', { value: 180 })
    fireEvent.canPlay(this)
  })
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (!String(url).includes('/yt-audio?')) throw new Error('offline')
    const params = new URL(url).searchParams
    if (params.get('prepare') === 'complete') return new Response(null, { status: 404 })
    const title = params.get('title')!
    checked.push(title)
    if (title === 'Song8' || title === 'Song10') {
      signals.push(init.signal!)
      await new Promise(resolve => window.setTimeout(resolve, title === 'Song10' ? 60000 : 2000))
    }
    return new Response(new Uint8Array(4096), { status: 206, headers: { 'Content-Type': 'audio/mp4' } })
  })
  for (let i = 0; i < 5; i++) {
    if (i) await act(async () => { fireEvent.ended(audio) })
    fireEvent.playing(audio)
    await act(async () => { await vi.advanceTimersByTimeAsync(1500) })
  }
  for (let i = 5; i <= 7; i++) {
    await act(async () => { fireEvent.click(screen.getByLabelText('Следующий трек')) })
    expect(audio.src).toContain('Song' + i)
    await act(async () => { await vi.advanceTimersByTimeAsync(200) })
  }
  expect.soft(warm).not.toHaveBeenCalled()
  expect.soft(checked).toEqual(Array.from({ length: 12 }, (_, i) => 'Song' + (i + 1)))
  expect(signals[0]?.aborted).toBe(false)
  await act(async () => { await vi.advanceTimersByTimeAsync(6000) })
  expect(checked.slice(7)).toEqual(['Song8', 'Song9', 'Song10', 'Song11', 'Song12'])
  await act(async () => { fireEvent.keyDown(window, { key: ' ', code: 'Space' }) })
  expect(signals[1].aborted).toBe(true)
})

it.each(['recover', 'paused', 'busy'])('после 503 повторяет актуальные записи с ограничением: %s', async mode => {
  const audio = await wave()
  fireEvent.playing(audio)
  const checked: string[] = []
  let busy = true
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  const src = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src')!
  vi.spyOn(HTMLMediaElement.prototype, 'src', 'set').mockImplementation(function (this: HTMLMediaElement, url: string) {
    src.set!.call(this, url)
    if (this === audio) return
    Object.defineProperty(this, 'duration', { value: 180 })
    fireEvent.canPlay(this)
  })
  vi.stubGlobal('fetch', async (url: string) => {
    if (!String(url).includes('prepare=1')) throw new Error('offline')
    checked.push(url.match(/Song\d+/)![0])
    if (busy) return new Response(null, { status: 503 })
    return new Response(new Uint8Array(4096), { status: 206, headers: { 'Content-Type': 'audio/mp4' } })
  })
  const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
  await tick(700)
  expect(checked).toHaveLength(9)
  if (mode === 'paused') fireEvent.click(screen.getByText('Выключить'))
  await tick(1000)
  if (mode === 'recover') busy = false
  await tick(7000)
  if (mode === 'paused') expect(checked).toHaveLength(9)
  if (mode === 'recover') expect(checked.slice(-5)).toEqual(['Song1', 'Song2', 'Song3', 'Song4', 'Song5'])
  if (mode === 'busy') {
    expect(checked.length).toBeLessThanOrEqual(36)
    const count = checked.length
    await tick(2000)
    expect(checked).toHaveLength(count)
  }
})

it('плейлист: одинаковое название не заменяет ID скачанного ролика', () => {
  const other = {id:'1',title:'Remix',path:'Import/Remix [yt-6162636465666768696a6b].mp3'}
  const chosen = {id:'2',title:'Remix',path:'Import/Remix [yt-4162636465666768696a6b].mp3'}
  expect(downloadedSong([other], 'Remix', 'yt:Abcdefghijk')).toBeUndefined()
  expect(downloadedSong([other,chosen], 'Remix', 'yt:Abcdefghijk')).toBe(chosen)
  expect(downloadedSong([other], 'Remix', 'dz:1')).toBe(other)
})

it('поиск: не подменяет выбранный YouTube ID и останавливает 1:55 вместо 3:02', async () => {
  const audio = await wave()
  const hit = { id:'yt:AbCdE_123-4', artist:'Zuka Bagalishvili - Topic', title:'Hardtekk (Ultra+Slowed+Reverb)', duration:182, source:'youtube' }
  vi.spyOn(api,'hubSearch').mockResolvedValue([])
  vi.spyOn(api,'hubSuggest').mockResolvedValue([])
  vi.spyOn(api,'hubSearchYT').mockResolvedValue([hit])
  vi.spyOn(api,'hubWaveSeed').mockResolvedValue([])
  vi.spyOn(api,'searchSongsDeep').mockResolvedValue([])
  const fallback = vi.spyOn(api,'hubYtUrl').mockResolvedValue('')
  const input = screen.getByPlaceholderText('Трек, исполнитель, настроение…')
  fireEvent.change(input,{target:{value:'Hardtekk'}})
  await act(async()=>{ fireEvent.keyDown(input,{key:'Enter'}) })
  await act(async()=>{ fireEvent.click(document.querySelector('.search-listen')!) })
  expect(new URL(audio.src).searchParams.get('ytId')).toBe('AbCdE_123-4')
  Object.defineProperty(audio,'duration',{value:115})
  await act(async()=>{ fireEvent.loadedMetadata(audio) })
  expect(screen.getByLabelText('Играть')).toBeTruthy()
  expect(fallback).not.toHaveBeenCalled()
})

it('волна: воспроизведение и резерв используют тот же YouTube ID', async () => {
  const audio = await wave()
  const fallback = vi.spyOn(api,'hubYtUrl').mockResolvedValue('')
  vi.mocked(api.hubWaveDetail).mockResolvedValue({results:[{id:'yt:Az-0b_98765',title:'Remix',artist:'Artist',duration:145}],degraded:null})
  for (let i=0;i<10;i++) await act(async()=>{ fireEvent.ended(audio) })
  expect(new URL(audio.src).searchParams.get('ytId')).toBe('Az-0b_98765')
  await act(async()=>{ fireEvent.error(audio) })
  expect(fallback).toHaveBeenCalledWith('Artist','Remix','Az-0b_98765')
})

it('повторяет запуск выбранного трека, если после отказа резерва файл больше не готовится', async () => {
  vi.spyOn(api, 'hubHistory').mockResolvedValue([{ artist: 'Test', title: 'Blocked' }])
  const audio = await wave()
  await act(async () => { fireEvent.click(screen.getByLabelText('Blocked — Test')) })
  const file = audio.src
  vi.spyOn(api, 'hubYtUrl').mockResolvedValue('https://example.org/full')
  vi.mocked(fetch).mockImplementation(async url => {
    if (String(url) !== file + '&prepare=complete') throw Error('offline')
    return new Response(null, { status: 404 })
  })
  await act(async () => { fireEvent.error(audio) })
  expect(new URL(audio.src).pathname).toBe('/audio')
  vi.mocked(audio.play).mockClear()
  await act(async () => { fireEvent.error(audio) })
  await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
  expect(audio.src).toContain('Blocked')
  expect(audio.play).toHaveBeenCalledTimes(1)
})

it.each(['error','empty','switch'])('история: поздний файл после отказа резерва %s', async mode => {
  vi.spyOn(api, 'hubHistory').mockResolvedValue([{ artist: 'Test', title: 'Blocked' }, { artist: 'Test', title: 'NextSong' }])
  const audio = await wave()
  await act(async () => { fireEvent.click(screen.getByLabelText('Blocked — Test')) })
  const file = audio.src
  vi.spyOn(api, 'hubYtUrl').mockImplementation(async () => {
    await new Promise(resolve => setTimeout(resolve, 2300))
    return mode === 'empty' ? '' : 'https://example.org/full'
  })
  await act(async () => { await vi.advanceTimersByTimeAsync(14022) })
  const ready = Date.now() + 4600
  vi.mocked(fetch).mockImplementation(async url => {
    if (String(url) !== file + '&prepare=complete') throw Error('offline')
    return new Response(null, {status: Date.now() < ready ? 202 : 204})
  })
  await act(async () => { fireEvent.error(audio) })
  await act(async () => { await vi.advanceTimersByTimeAsync(2400) })
  if (mode !== 'empty') await act(async () => { fireEvent.error(audio) })
  if (mode === 'switch') await act(async () => { fireEvent.click(screen.getByLabelText('NextSong — Test')) })
  vi.mocked(audio.play).mockClear()
  await act(async () => { await vi.advanceTimersByTimeAsync(3300) })
  if (mode === 'switch') expect(audio.src).toContain('NextSong')
  else {
    expect(audio.src).toBe(file)
    expect(audio.play).toHaveBeenCalledTimes(1)
    expect(JSON.parse(localStorage.getItem('mango.playbackIssues') || '[]')).toContainEqual(expect.objectContaining({trace: new URL(file).searchParams.get('trace')}))
  }
})

it('ручной выбор без полной записи не запускает превью автоматически', async () => {
  const preview = 'https://fixture.invalid/preview.m4a'
  vi.spyOn(api, 'hubHistory').mockResolvedValue([{ artist: 'Test', title: 'Blocked', preview }])
  const audio = await wave()
  await act(async () => { fireEvent.click(screen.getByLabelText('Blocked — Test')) })
  expect(audio.src).toContain('Blocked')
  vi.spyOn(api, 'hubYtUrl').mockResolvedValue('')
  vi.mocked(fetch).mockImplementation(async () => new Response(null, { status: 404 }))
  for (let i = 0; i < 5; i++) {
    await act(async () => { fireEvent.error(audio); await vi.advanceTimersByTimeAsync(900) })
  }
  expect(audio.src).not.toContain('preview.m4a')
  expect(screen.queryByText('Поток не открылся — играю превью')).toBeNull()
})

it('история: зависший старт ограничен 20 с, повтор сохраняет выбор', async () => {
  vi.spyOn(api, 'hubHistory').mockResolvedValue([
    { artist: 'Test', title: 'Blocked' }, { artist: 'Test', title: 'NextSong' },
  ])
  const audio = await wave()
  const click = async (label: string) => act(async () => { fireEvent.click(screen.getByLabelText(label)) })
  await click('Blocked — Test')
  const selected = audio.src
  expect(selected).toContain('Blocked')
  for (const ms of [15000, 4000, 1000]) await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
  expect(audio.src).toBe(selected)
  expect(screen.queryByText(/Не удалось загрузить выбранный трек/)).toBeTruthy()
  await click('Играть')
  const again = new URL(audio.src)
  const first = new URL(selected)
  expect(again.searchParams.get('retry')).toBe('1')
  const retryTrace = again.searchParams.get('trace')
  expect(retryTrace).toMatch(/^[a-zA-Z0-9-]{8,36}$/)
  expect(retryTrace).not.toBe(first.searchParams.get('trace'))
  again.searchParams.delete('retry')
  again.searchParams.delete('trace')
  first.searchParams.delete('trace')
  expect(again.href).toBe(first.href)
  vi.spyOn(api, 'hubYtUrl').mockResolvedValue('')
  await act(async () => { fireEvent.error(audio) })
  await act(async () => { await vi.advanceTimersByTimeAsync(4100) })
  expect(new URL(audio.src).searchParams.get('trace')).toBe(retryTrace)
  expect(new URL(audio.src).searchParams.has('retry')).toBe(false)
  await act(async () => { fireEvent.playing(audio) })
  await click('Следующий трек')
  expect(audio.src).toContain('NextSong')
})

it.each(['search','queue','error','ended','next'])('ручной выбор не уступает место готовой рекомендации: %s', async mode => {
  const audio = await wave(mode === 'queue')
  vi.spyOn(api, 'hubYtUrl').mockResolvedValue('')
  vi.spyOn(api, 'hubWaveSeed').mockResolvedValue([{id:'yt:42', artist:'Other', title:'ReadySong'}])
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  const src = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src')!
  let probes = 0
  vi.spyOn(HTMLMediaElement.prototype, 'src', 'set').mockImplementation(function (this: HTMLMediaElement, url: string) {
    src.set!.call(this, url)
    if (this === audio) return
    probes++
    Object.defineProperty(this, 'duration', { value: 180 })
    fireEvent.canPlay(this)
  })
  vi.stubGlobal('fetch', async (url: string) => {
    if (!String(url).includes('/yt-audio?')) throw new Error('offline')
    return new Response(new Uint8Array(4096), { status: 206, headers: { 'Content-Type': 'audio/mp4' } })
  })
  if (mode !== 'queue') {
    vi.spyOn(api,'hubSearch').mockResolvedValue([{id:'yt:41',artist:'Test - Topic',title:'ChosenSong',source:'youtube'}])
    vi.spyOn(api,'hubSearchYT').mockResolvedValue([])
    vi.spyOn(api,'searchSongsDeep').mockResolvedValue([])
    const input = screen.getByPlaceholderText('Трек, исполнитель, настроение…')
    fireEvent.change(input,{target:{value:'ChosenSong'}})
    await act(async()=>{ fireEvent.keyDown(input,{key:'Enter'}) })
    await act(async()=>{ fireEvent.click(document.querySelector('.search-listen')!) })
    expect(audio.src).toContain('ChosenSong')
  }
  const selected = audio.src
  await act(async()=>{ await vi.advanceTimersByTimeAsync(1000) })
  expect(probes).toBeGreaterThan(0)
  if (mode === 'error') await act(async()=>{ fireEvent.error(audio) })
  if (mode === 'ended') await act(async()=>{ fireEvent.ended(audio) })
  await act(async()=>{ await vi.advanceTimersByTimeAsync(3000) })
  expect(audio.src).toBe(selected)
  if (mode === 'error') {
    await act(async()=>{ await vi.advanceTimersByTimeAsync(60000) })
    expect(audio.src).toBe(selected)
    expect(screen.getByLabelText('Играть')).toBeTruthy()
  } else if (mode !== 'queue') {
    await act(async()=>{
      if (mode === 'next') fireEvent.click(screen.getByLabelText('Следующий трек'))
      else { fireEvent.playing(audio); fireEvent.ended(audio) }
    })
    expect(audio.src).toContain('ReadySong')
  }
})

it('после возврата пустой завершённый поток не оставляет вечное ожидание', async () => {
  const audio = await wave()
  await act(async () => { fireEvent.click(screen.getByLabelText('Следующий трек')) })
  expect(audio.src).toContain('Song1')
  await act(async () => { fireEvent.click(screen.getByLabelText('Предыдущий трек')) })
  expect(audio.src).toContain('Song0')
  fireEvent.playing(audio)
  Object.defineProperty(audio, 'ended', { configurable: true, value: true })
  fireEvent.ended(audio)
  for (const ms of [12000, 750, 15000, 15000]) await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
  expect(audio.src).toContain('Song0')
  expect(screen.queryByLabelText('Играть')).toBeTruthy()
})

it('после возврата запоздалый playing не отменяет повтор зависшего трека', async () => {
  const audio = await wave()
  await act(async () => { fireEvent.click(screen.getByLabelText('Следующий трек')) })
  expect(audio.src).toContain('Song1')
  await act(async () => { fireEvent.click(screen.getByLabelText('Предыдущий трек')) })
  expect(audio.src).toContain('Song0')
  fireEvent.playing(audio)
  await act(async () => { await vi.advanceTimersByTimeAsync(12000) })
  fireEvent.playing(audio)
  await act(async () => { await vi.advanceTimersByTimeAsync(750) })
  await act(async () => { await vi.advanceTimersByTimeAsync(15000) })
  expect(audio.src).toContain('Song0')
  await act(async () => { fireEvent.click(screen.getByLabelText('Играть')) })
  expect(audio.src).toContain('Song0')
  expect(audio.src).toContain('retry=1')
})

it.each(['error', 'timeout'])('ошибка локального файла не подменяет запись: %s', async (mode) => {
  vi.useFakeTimers()
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('fixture only')))
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  const local = 'A'.repeat(22)
  vi.spyOn(api, 'hubWaveDetail').mockResolvedValue({ results: [
    { id: local, songId: local, artist: 'Fixture', title: 'Exact local' },
    { id: 'B'.repeat(22), songId: 'B'.repeat(22), artist: 'Fixture', title: 'Different local' },
  ], degraded: null })
  const online = vi.spyOn(api, 'hubYtUrl').mockResolvedValue('https://example.invalid/wrong')
  await act(async () => { render(<App2 />) })
  await act(async () => { fireEvent.click(screen.getByText('Только моё')) })
  const audio = document.querySelector('audio')!
  const exact = audio.src
  expect(exact).toContain(local)
  await act(async () => {
    if (mode === 'error') fireEvent.error(audio)
    else await vi.advanceTimersByTimeAsync(12100)
  })
  expect(online).not.toHaveBeenCalled()
  expect(audio.src).toBe(exact)
  expect(screen.getAllByText(/Не удалось открыть скачанный файл/).length).toBeGreaterThan(0)
})

it('смешанная волна готовит Song2 до перехода на локальный Song1, не меняя порядок', async () => {
  const audio = await wave(false, true)
  const requests: string[] = []
  let readyAt = Infinity
  const src = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src')!
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'src', 'set').mockImplementation(function(this: HTMLMediaElement, url: string) {
    src.set!.call(this, url)
    if (this !== audio) { Object.defineProperty(this, 'duration', {value: 180}); fireEvent.canPlay(this) }
  })
  vi.stubGlobal('fetch', async (url: string) => {
    if (!String(url).includes('prepare=1')) throw new Error('offline')
    requests.push(String(url))
    readyAt = Date.now() + 2000
    await new Promise(resolve => setTimeout(resolve, 2000))
    return new Response(new Uint8Array(4096), {status: 206, headers: {'Content-Type':'audio/mp4','X-Mango-Complete':'1'}})
  })
  fireEvent.playing(audio)
  await act(async () => { await vi.advanceTimersByTimeAsync(3000) })
  const next = () => act(async () => { fireEvent.click(screen.getByLabelText('Следующий трек')) })
  await next()
  expect(audio.src).toContain('local-song')
  fireEvent.playing(audio)
  const started = Date.now()
  await act(async () => { await vi.advanceTimersByTimeAsync(400) })
  await next()
  expect(audio.src).toContain('Song2')
  expect(requests).toHaveLength(1)
  expect(requests[0]).toContain('Song2')
  expect(Math.max(0, readyAt - started - 400)).toBe(0)
})

it('зависший старт без playing переключается на готовый локальный трек и шлёт один тех. скип', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(api, 'hubWaveDetail').mockResolvedValue({
    results: [
      { id: '1', artist: 'Band', title: 'Song0' },
      { id: '2', artist: 'Band', title: 'Song1', songId: 77 },
      { id: '3', artist: 'Band', title: 'Song2' },
    ], degraded: null,
  } as any)
  vi.spyOn(api, 'hubGain').mockResolvedValue({ db: 0, factor: 1, lufs: null })
  const log = vi.spyOn(api, 'hubListen').mockResolvedValue(true)
  await act(async () => { render(<App2 />) })
  await act(async () => { fireEvent.click(screen.getByText('Включить')) })
  const audio = document.querySelector('audio')!
  expect(audio.src).toContain('Song0')
  const initial = audio.src
  const trace = vi.spyOn(api, 'hubPlaybackTrace').mockResolvedValue(undefined)
  await act(async () => { await vi.advanceTimersByTimeAsync(12100) })
  const skips = log.mock.calls.filter(([e]) => e.type === 'skip' && (e as any).technical)
  expect(skips).toHaveLength(1)
  expect(trace).toHaveBeenCalledWith(new URL(initial).searchParams.get('trace'), 'slow-skip')
  expect(audio.src).not.toBe(initial)
})

it('таймаут запуска без готового соседа не блокирует трек на сутки', async () => {
  const audio = await wave()
  const id = new URL(audio.src).searchParams.get('trace')
  const mark = vi.spyOn(api, 'hubMarkWaveUnplayable')
  const trace = vi.spyOn(api, 'hubPlaybackTrace').mockResolvedValue(undefined)
  for (const ms of [15000, 750, 4250]) await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
  expect(audio.src).toContain('Song1')
  expect(mark).not.toHaveBeenCalled()
  expect(trace).toHaveBeenCalledWith(id, 'slow-skip')
})

it('ручной переход назад в волне не пропускает трек через полторы секунды', async()=>{
  const audio=await wave()
  fireEvent.playing(audio)
  await act(async()=>{fireEvent.click(screen.getByLabelText('Следующий трек'))})
  fireEvent.playing(audio)
  await act(async()=>{fireEvent.click(screen.getByLabelText('Предыдущий трек'))})
  const selected=audio.src
  vi.spyOn(HTMLMediaElement.prototype,'load').mockImplementation(()=>{})
  const src=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'src')!
  vi.spyOn(HTMLMediaElement.prototype,'src','set').mockImplementation(function(this:HTMLMediaElement,url:string){
    src.set!.call(this,url)
    if(this===audio)return
    Object.defineProperty(this,'duration',{value:180})
    fireEvent.canPlay(this)
  })
  vi.stubGlobal('fetch',async()=>new Response(new Uint8Array(4096),{status:206,headers:{'Content-Type':'audio/mp4','X-Mango-Complete':'1'}}))
  await act(async()=>{await vi.advanceTimersByTimeAsync(6500)})
  expect(audio.src).toBe(selected)
})

it.each([[3, false], [9, false], [3, true]] as const)('волна: две долгие загрузки не прячут готовый Song%i (играет: %s)', async (n, playing) => {
  const audio = await wave()
  const initial = audio.src
  const mark = vi.spyOn(api, 'hubMarkWaveUnplayable')
  const trace = vi.spyOn(api, 'hubPlaybackTrace').mockResolvedValue(undefined)
  if (playing) fireEvent.playing(audio)
  const started = Date.now()
  let switched = 0
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  const src = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src')!
  vi.spyOn(HTMLMediaElement.prototype, 'src', 'set').mockImplementation(function (this: HTMLMediaElement, url: string) {
    src.set!.call(this, url)
    if (this === audio) { switched = Date.now() - started; return }
    Object.defineProperty(this, 'duration', { value: 180 })
    fireEvent.canPlay(this)
  })
  vi.stubGlobal('fetch', async (url: string) => {
    if (!String(url).includes('/yt-audio?')) throw new Error('offline')
    const q = new URL(url).searchParams
    const hit = q.get('title') === 'Song' + n
    if (q.get('prepare') === 'complete') {
      if (q.get('title') === 'Song1') return new Promise<Response>(() => {})
      return new Response(null, { status: hit ? 204 : 404 })
    }
    if (!hit) {
      await new Promise(resolve => window.setTimeout(resolve, 10000))
      return new Response(null, { status: 504 })
    }
    return new Response(new Uint8Array(4096), { status: 206, headers: { 'Content-Type': 'audio/mp4', 'X-Mango-Complete': '1' } })
  })
  if (playing) {
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    await act(async () => { fireEvent.click(screen.getByLabelText('Следующий трек')) })
    expect(audio.src).toContain('Song' + n)
    return
  }
  for (const ms of [11999, 1, 8850]) {
    await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
    if (switched) break
  }
  expect(switched).toBe(12000)
  expect(mark).not.toHaveBeenCalled()
  const id = new URL(initial).searchParams.get('trace')
  expect(id).toBeTruthy()
  expect(trace.mock.calls.filter(([, stage]) => String(stage) === 'slow-skip')).toEqual([[id, 'slow-skip']])
  expect(audio.src).toContain('Song' + n)
})

it.each(['early','late','playing','paused'])('готовая замена только для зависшего старта волны: %s', async mode => {
  const audio = await wave()
  const initial = audio.src
  let probeUrl = ''
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  const src = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src')!
  vi.spyOn(HTMLMediaElement.prototype, 'src', 'set').mockImplementation(function (this: HTMLMediaElement, url: string) {
    src.set!.call(this, url)
    if (this === audio) return
    if (url.includes('Song1')) probeUrl = this.src
    Object.defineProperty(this, 'duration', { value: 180 })
    fireEvent.canPlay(this)
  })
  vi.stubGlobal('fetch', async (url: string) => {
    if (!String(url).includes('/yt-audio?')) throw new Error('offline')
    if (mode === 'late') await new Promise(resolve => window.setTimeout(resolve, 2500))
    return new Response(new Uint8Array(4096), { status: 206, headers: { 'Content-Type': 'audio/mp4' } })
  })
  if (mode === 'playing') {
    fireEvent.playing(audio)
  }
  await act(async () => { await vi.advanceTimersByTimeAsync(900) })
  if (mode === 'playing') {
    audio.currentTime = 5
    fireEvent.timeUpdate(audio)
  }
  if (mode === 'paused') fireEvent.click(screen.getByText('Выключить'))
  expect(audio.src).toBe(initial)
  await act(async () => { await vi.advanceTimersByTimeAsync(11099) })
  expect(audio.src).toBe(initial)
  await act(async () => { await vi.advanceTimersByTimeAsync(1) })
  if (mode === 'early' || mode === 'late') expect(audio.src).toContain('Song1')
  else expect(audio.src).toBe(initial)
  if (mode === 'playing') {
    audio.currentTime = 10
    fireEvent.timeUpdate(audio)
  }
  await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
  if (mode === 'early' || mode === 'late') {
    expect(audio.src).toContain('Song1')
    const active = new URL(audio.src)
    expect(active.searchParams.get('trace')).toMatch(/^[a-zA-Z0-9-]{8,36}$/)
    expect(active.searchParams.has('retry')).toBe(false)
    active.searchParams.delete('trace')
    expect(probeUrl).toBe(active.href + '&probe=1')
  } else expect(audio.src).toBe(initial)
})

it('трей ставит музыку на паузу, сохраняет позицию и не запускает её при возврате', async () => {
  const audio = await wave()
  fireEvent.playing(audio)
  audio.currentTime = 37
  const pause = vi.spyOn(audio, 'pause')
  const play = vi.spyOn(audio, 'play')
  pause.mockClear(); play.mockClear()
  act(() => { window.dispatchEvent(new Event('mango:tray-pause')) })
  expect(pause).toHaveBeenCalled()
  act(() => { window.dispatchEvent(new Event('mango:tray-show')) })
  await act(async () => { await vi.advanceTimersByTimeAsync(16000) })
  expect(audio.currentTime).toBe(37)
  expect(play).not.toHaveBeenCalled()
})

it('две фоновые проверки не блокируют друг друга и отменяются на паузе', async () => {
  const audio = await wave()
  fireEvent.playing(audio)
  const pending: AbortSignal[] = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (!String(url).includes('/yt-audio?')) throw new Error('offline')
    if (new URL(url).searchParams.get('prepare') === 'complete') return new Response(null, { status: 404 })
    pending.push(init.signal!)
    return new Promise<Response>((_, reject) => init.signal!.addEventListener('abort', () => reject(new Error('abort'))))
  })
  await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
  expect(pending).toHaveLength(2)
  fireEvent.click(screen.getByText('Выключить'))
  expect(pending.every(signal => signal.aborted)).toBe(true)
})

it('если первые записи станции недоступны или короткие, запускает третью без возврата к отказавшим', async () => {
  await wave()
  const station = { id: 'activity:Для тренировки', name: 'Для тренировки' }
  const songs = ['Broken', 'Preview', 'Ferrari', 'Next'].map((title, i) => ({ id: 'cat:' + i, title, artist: 'Alice Gas', duration: 180 }))
  vi.spyOn(api, 'hubStreamResolve').mockRejectedValue(Object.assign(new Error('нет точного источника'), { code: 'CAT_NO_SOURCE' }))
  vi.spyOn(api, 'hubStation').mockResolvedValue(songs)
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  const src = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src')!
  vi.spyOn(HTMLMediaElement.prototype, 'src', 'set').mockImplementation(function (this: HTMLMediaElement, url: string) {
    src.set!.call(this, url)
    if (this.isConnected) return
    Object.defineProperty(this, 'duration', { value: url.includes('Preview') ? 30 : 180 })
    if (url.includes('Broken')) fireEvent.error(this)
    else fireEvent.canPlay(this)
  })
  cleanup()
  localStorage.setItem('mango.waveSeed', JSON.stringify({ kind: 'station', stationId: station.id, artist: '', title: station.name }))
  try {
    await act(async () => { render(<App2 />) })
    const player = document.querySelector('audio')!
    await act(async () => { fireEvent.click(screen.getByText('Включить')) })
    expect(api.hubStation).toHaveBeenCalled()
    expect(player.src).toContain('Ferrari')
    await act(async () => { fireEvent.ended(player) })
    expect(player.src).toContain('Next')
  } finally { localStorage.removeItem('mango.waveSeed') }
})

it('после промаха волны проверяет готовность следующей записи и не прокручивает очередь ошибок', async () => {
  const log = vi.spyOn(api, 'hubListen').mockResolvedValue(true)
  const audio = await wave()
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, {status:424})))
  await act(async () => { fireEvent.error(audio) })
  expect(audio.src).toContain('Song1')
  await act(async () => { fireEvent.error(audio) })
  await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
  expect(audio.src).toContain('Song1')
  expect(log.mock.calls.filter(([event]) => event.type === 'skip')).toHaveLength(0)
  expect(screen.getByText('Включить')).toBeTruthy()
  await act(async () => { fireEvent.click(screen.getByText('Включить')) })
  expect(audio.src).toContain('Song1')
})

it('сохраняет красную палитру при поздней загрузке SVG', async () => {
  const {paintWave} = await import('./waveColor')
  const { container } = render(<div className="landscape-art"><svg><image className="wave-palette-source" /></svg><img alt="red" /></div>)
  const image = container.querySelector('img')!
  Object.defineProperty(image, 'complete', {value:true})
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({drawImage:vi.fn(),getImageData:()=>({data:new Uint8ClampedArray([220,0,0,255,20,20,20,255])})} as unknown as CanvasRenderingContext2D)
  paintWave(image)
  fireEvent.load(container.querySelector('image')!)
  const style = image.parentElement!.style
  expect(style.getPropertyValue('--cover-line')).toBe('rgb(255 66 66)')
  expect(style.getPropertyValue('--wave-paint')).not.toBe('url(#wave-cover-palette)')
})

it('растущий буфер не рвёт медленный стрим, но остановка загрузки ловится как зависание', async () => {
  const issue = vi.spyOn(checks, 'playbackIssue').mockImplementation(() => {})
  const audio = await wave()
  let bufEnd = 0
  Object.defineProperty(audio, 'buffered', { configurable: true, get: () => ({ length: bufEnd > 0 ? 1 : 0, end: () => bufEnd }) })
  fireEvent.playing(audio)
  const playIssues = () => issue.mock.calls.filter(([, stage]) => stage === 'play').length
  await act(async () => { await vi.advanceTimersByTimeAsync(11000) })
  bufEnd = 12
  await act(async () => { await vi.advanceTimersByTimeAsync(11000) })
  expect(playIssues()).toBe(0)
  await act(async () => { await vi.advanceTimersByTimeAsync(14000) })
  expect(playIssues()).toBeGreaterThan(0)
})

it('прогревает следующий трек через hubWarm только после 10 с прослушивания и не при быстром листании', async () => {
  const warm = vi.spyOn(api, 'hubWarm').mockResolvedValue(true)
  const audio = await wave()
  fireEvent.playing(audio)
  fireEvent.timeUpdate(audio, { target: { currentTime: 2 } })
  await act(async () => { await vi.advanceTimersByTimeAsync(100) })
  expect(warm).not.toHaveBeenCalled()
  for (let i = 0; i < 3; i++) {
    await act(async () => { fireEvent.click(screen.getByLabelText('Следующий трек')) })
    fireEvent.timeUpdate(audio, { target: { currentTime: 5 } })
    await act(async () => { await vi.advanceTimersByTimeAsync(100) })
  }
  expect(audio.src).toContain('Song3')
  expect(warm).not.toHaveBeenCalled()
  fireEvent.timeUpdate(audio, { target: { currentTime: 12 } })
  await act(async () => { await vi.advanceTimersByTimeAsync(100) })
  expect(warm).toHaveBeenCalledTimes(1)
  expect(warm.mock.calls[0][0]).toBe('Band')
  expect(warm.mock.calls[0][1]).toBe('Song4')
  expect(warm.mock.calls[0][3]).toBe('high')
})

it('в индикаторе медленного старта идут секунды ожидания', async () => {
  await wave()
  await act(async () => { await vi.advanceTimersByTimeAsync(1500) })
  const first = screen.getByText(/Загрузка трека…/).textContent
  expect(first).toMatch(/Загрузка трека… \d+ с/)
  await act(async () => { await vi.advanceTimersByTimeAsync(3000) })
  expect(screen.getByText(/Загрузка трека…/).textContent).not.toBe(first)
})

it('окончательная ошибка старта не исчезает через 6 секунд', async () => {
  const audio = await wave(true)
  vi.spyOn(api, 'hubYtUrl').mockResolvedValue('')
  for (let i = 0; i < 2; i++) {
    await act(async () => { fireEvent.error(audio) })
    await act(async () => { await vi.advanceTimersByTimeAsync(800) })
  }
  expect(screen.getByText(/Не удалось открыть поток.*Играть/)).toBeTruthy()
  await act(async () => { await vi.advanceTimersByTimeAsync(25000) })
  expect(screen.getByText(/Не удалось открыть поток.*Играть/)).toBeTruthy()
})

it('ручной скип после повторных подвисаний потока помечается technical и не портит вкус', async () => {
  const log = vi.spyOn(api, 'hubListen').mockResolvedValue(true)
  const audio = await wave()
  Object.defineProperty(audio, 'duration', { value: 240, configurable: true })
  fireEvent.playing(audio)
  fireEvent.timeUpdate(audio, { target: { currentTime: 2 } })
  for (const t of [4, 7, 11]) {
    fireEvent.waiting(audio)
    fireEvent.timeUpdate(audio, { target: { currentTime: t } })
  }
  await act(async () => { fireEvent.click(screen.getByLabelText('Следующий трек')) })
  const skips = log.mock.calls.map(([e]) => e).filter((e: { type: string }) => e.type === 'skip')
  expect(skips).toHaveLength(1)
  expect((skips[0] as { technical?: boolean }).technical).toBe(true)
})

it('не помечает technical скип после 1–2 подвисаний потока', async () => {
  const log = vi.spyOn(api, 'hubListen').mockResolvedValue(true)
  const audio = await wave()
  Object.defineProperty(audio, 'duration', { value: 240, configurable: true })
  fireEvent.playing(audio)
  fireEvent.timeUpdate(audio, { target: { currentTime: 2 } })
  for (const t of [4, 8]) {
    fireEvent.waiting(audio)
    fireEvent.timeUpdate(audio, { target: { currentTime: t } })
  }
  await act(async () => { fireEvent.click(screen.getByLabelText('Следующий трек')) })
  const skips = log.mock.calls.map(([e]) => e).filter((e: { type: string }) => e.type === 'skip')
  expect(skips).toHaveLength(1)
  expect((skips[0] as { technical?: boolean }).technical).toBeUndefined()
})

it('App2 записывает успешный старт в playbackStats один раз на трек, а не на каждый тик', async () => {
  sessionStorage.removeItem('mango.playbackStats')
  const audio = await wave()
  fireEvent.playing(audio)
  fireEvent.timeUpdate(audio, { target: { currentTime: 1 } })
  fireEvent.timeUpdate(audio, { target: { currentTime: 2 } })
  fireEvent.timeUpdate(audio, { target: { currentTime: 3 } })
  await act(async () => { await vi.advanceTimersByTimeAsync(50) })
  expect(checks.playbackStats().ok).toBe(1)
})

it('downloadIdOf выбирает правильный ID источника для скачивания из контекстного меню', () => {
  expect(downloadIdOf({ key: 'cat:ym:123', ymId: '123', title: 'T', artist: 'A' })).toBe('ym:123')
  expect(downloadIdOf({ key: 'ym:456', ymId: '456', title: 'T', artist: 'A' })).toBe('ym:456')
  expect(downloadIdOf({ key: 's:42', songId: '42', title: 'T', artist: 'A' })).toBe('')
  expect(downloadIdOf({ key: 'yt:Ab12_Cd-345', title: 'T', artist: 'A' })).toBe('yt:Ab12_Cd-345')
  expect(downloadIdOf({ key: 'cat:777', title: 'T', artist: 'A' })).toBe('cat:777')
  expect(downloadIdOf({ key: 'sc:https://soundcloud.com/a/b', scUrl: 'https://soundcloud.com/a/b', title: 'T', artist: 'A' })).toContain('sc:')
})

it('downloadedSong находит скачанный трек Яндекса по суффиксу [ym-ID], а не только по названию', () => {
  const all = [{ id: 'local-1', title: 'Другое имя в тегах', artist: 'A', path: 'C:/lib/A - B [ym-555].mp3' }]
  expect(downloadedSong(all, 'B', 'ym:555')?.id).toBe('local-1')
  expect(downloadedSong(all, 'B', 'cat:ym:555')?.id).toBe('local-1')
})

it('лайк онлайн-трека отправляет событие like в профиль вкуса хаба, снятие лайка — не dislike', async () => {
  const log = vi.spyOn(api, 'hubListen').mockResolvedValue(true)
  vi.spyOn(api, 'setStar').mockResolvedValue(undefined as never)
  await wave()
  vi.useRealTimers()
  const likeBtn = await screen.findByLabelText('Нравится')
  await act(async () => { fireEvent.click(likeBtn); await Promise.resolve() })
  const likes = log.mock.calls.filter(([e]) => (e as { type?: string }).type === 'like')
  expect(likes.length).toBe(1)
  expect((likes[0][0] as { artist?: string }).artist).toBe('Band')
  // Повторный лайк того же трека сразу после снятия не должен дублировать событие в профиль.
  await act(async () => { fireEvent.click(likeBtn); await Promise.resolve() })
  await act(async () => { fireEvent.click(await screen.findByLabelText('Нравится')); await Promise.resolve() })
  expect(log.mock.calls.filter(([e]) => (e as { type?: string }).type === 'dislike')).toHaveLength(0)
  expect(log.mock.calls.filter(([e]) => (e as { type?: string }).type === 'like')).toHaveLength(1)
})

it('лайк добавляет только один похожий трек третьим следующим, не меняя текущий', async () => {
  vi.spyOn(api, 'hubListen').mockResolvedValue(true)
  const seed = vi.spyOn(api, 'hubWaveSeed').mockResolvedValue([
    { id: 'duplicate', artist: 'Band', title: 'Song1' },
    { id: 'probe', artist: 'Other', title: 'Probe' },
    { id: 'extra', artist: 'Other', title: 'Extra' },
  ])
  const audio = await wave()
  await act(async () => { fireEvent.click(screen.getByLabelText('Нравится')) })
  expect(seed).toHaveBeenCalledTimes(1)
  expect(audio.src).toContain('Song0')
  for (const title of ['Song1', 'Song2', 'Probe', 'Song3']) {
    await act(async () => { fireEvent.click(screen.getByLabelText('Следующий трек')) })
    expect(audio.src).toContain(title)
  }
})

it('контекстное «Играть» в плейлисте сохраняет очередь плейлиста, а не заменяет её одним треком', async () => {
  vi.spyOn(api, 'ping').mockResolvedValue(true)
  vi.spyOn(api, 'playlists').mockResolvedValue([{ id: 'pl', name: 'Микс', songCount: 3 }])
  vi.spyOn(api, 'playlistSongs').mockResolvedValue([
    { id: 'a', title: 'One', artist: 'Band', duration: 120 },
    { id: 'b', title: 'Two', artist: 'Band', duration: 120 },
    { id: 'c', title: 'Three', artist: 'Band', duration: 120 },
  ])
  await wave()
  vi.useRealTimers()
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Плейлисты' })) })
  const mixCard = (await screen.findAllByText('Микс'))[0]
  await act(async () => { fireEvent.click(mixCard.closest('button') || mixCard) })
  await act(async () => { fireEvent.click(screen.getAllByText('Two')[0]) })
  expect(screen.getByLabelText('Очередь: 2 из 3')).toBeTruthy()
  await act(async () => { fireEvent.contextMenu(screen.getAllByText('Three')[0]) })
  await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: 'Играть' })) })
  expect(screen.getByLabelText('Очередь: 3 из 3')).toBeTruthy()
})

it('волна: каталожный трек с только мёртвым превью идёт в YouTube и не падает обратно в превью при ошибках', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('fetch', vi.fn(async (input: any) => String(input).includes('prepare=') ? new Response(null, { status: 424 }) : Promise.reject(new Error('offline'))))
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  vi.spyOn(api, 'hubWaveDetail').mockResolvedValue({
    results: [
      { id: 'cat:101', artist: 'TWXNY, Innxence', title: 'MONTAGEM LA', duration: 133, preview: 'https://cdnt-preview.dzcdn.net/dead.m4a', source: 'catalog' },
      { id: 'cat:102', artist: 'Other', title: 'NextTrack', duration: 180, preview: 'https://cdnt-preview.dzcdn.net/next.m4a', source: 'catalog' },
    ],
    degraded: null,
  } as any)
  vi.spyOn(api, 'hubGain').mockResolvedValue({ db: 0, factor: 1, lufs: null })
  vi.spyOn(api, 'hubStreamResolve').mockResolvedValue({ url: 'http://127.0.0.1:4540/audio?u=' + encodeURIComponent('https://cdnt-preview.dzcdn.net/dead.m4a'), preview: true, source: 'preview' })
  vi.spyOn(api, 'hubYtUrl').mockResolvedValue('')
  const assigned: string[] = []
  const desc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src')!
  vi.spyOn(HTMLMediaElement.prototype, 'src', 'set').mockImplementation(function (this: HTMLMediaElement, url: string) {
    assigned.push(String(url))
    desc.set!.call(this, url)
  })

  await act(async () => { render(<App2 />) })
  await act(async () => { fireEvent.click(screen.getByText('Включить')) })
  const audio = document.querySelector('audio')!
  expect(audio.src).toContain('/yt-audio')

  for (let i = 0; i < 5; i++) {
    await act(async () => {
      fireEvent.error(audio)
      await vi.advanceTimersByTimeAsync(5000)
    })
  }
  expect(assigned.every(u => !u.includes('dead.m4a') && !u.includes('next.m4a'))).toBe(true)
  expect(screen.queryByText(/Превью не открылось/)).toBeNull()
})


it('волна: ручной выбор не подменяется соседним треком после ложного playing и ошибки стрима', async () => {
  vi.spyOn(api, 'hubYtUrl').mockResolvedValue('')
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  const audio = await wave(true)
  const chosen = audio.src
  expect(chosen).toContain('Song0')
  // Первые доли секунды буфера: позиция уже сдвинулась с нуля, но выбранный пользователем трек ещё не стартовал по-настоящему.
  fireEvent.playing(audio)
  await act(async () => { fireEvent.timeUpdate(audio, { target: { currentTime: 0.5 } }); await Promise.resolve() })
  for (let n = 0; n < 6; n++) {
    await act(async () => {
      fireEvent.error(audio)
      await vi.advanceTimersByTimeAsync(4500)
    })
    if (!audio.src.includes('Song0')) break
  }
  expect(audio.src).not.toContain('Song1')
  expect(audio.src).toContain('Song0')
})

it('плеер: ПКМ по пустому месту панели открывает меню текущего трека', async () => {
  await wave()
  expect(screen.queryByRole('menu')).toBeNull()
  const center = document.querySelector('footer.player .center') as HTMLElement
  expect(center).toBeTruthy()
  await act(async () => { fireEvent.contextMenu(center, { clientX: 320, clientY: 640 }) })
  expect(screen.getByRole('menu')).toBeTruthy()
  await act(async () => { fireEvent.keyDown(document, { key: 'Escape' }) })
  expect(screen.queryByRole('menu')).toBeNull()
  const footer = document.querySelector('footer.player') as HTMLElement
  await act(async () => { fireEvent.contextMenu(footer, { clientX: 900, clientY: 640 }) })
  expect(screen.getByRole('menu')).toBeTruthy()
})
