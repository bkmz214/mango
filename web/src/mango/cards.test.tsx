import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import * as api from '../api'
import App2 from './App2'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function showHome(cover = 'https://example.com/cover.jpg') {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
  vi.spyOn(api, 'hubHealth').mockResolvedValue(false)
  vi.spyOn(api, 'ymStatus').mockResolvedValue({ authed: false })
  vi.spyOn(api, 'hubMix')
  vi.spyOn(api, 'hubWeekly')
  vi.spyOn(api, 'hubHistory').mockResolvedValue([{ title: 'Проверочный трек', artist: 'Тест', cover }] as Awaited<ReturnType<typeof api.hubHistory>>)
  await act(async () => { render(<App2 />) })
  return screen.getByRole('button', { name: 'Проверочный трек — Тест' })
}

it('opens the player without a folder wizard on a new profile', async () => {
  const setup = vi.spyOn(api, 'hubSetupConfig').mockResolvedValue(null)
  await showHome()
  expect(setup).not.toHaveBeenCalled()
  expect(screen.getByText('Импорт')).toBeTruthy()
})

it('импорт сам подключает Яндекс после подтверждения и останавливает опрос', async () => {
  vi.useFakeTimers()
  try {
    await showHome()
    vi.spyOn(api, 'ymLogin').mockResolvedValue({ code: 'TEST', url: 'https://ya.ru/device' })
    const status = vi.mocked(api.ymStatus)
    await act(async () => { fireEvent.click(screen.getByText('Импорт')) })
    await act(async () => { fireEvent.click(screen.getByText('Получить код')) })
    expect(screen.getByText('TEST')).toBeTruthy()
    status.mockResolvedValue({ authed: true, state: 'ok' })
    await act(async () => { await vi.advanceTimersByTimeAsync(2100) })
    expect(screen.queryByText('TEST')).toBeNull()
    expect(screen.getByText('подключён')).toBeTruthy()
    const count = status.mock.calls.length
    await act(async () => { await vi.advanceTimersByTimeAsync(4500) })
    expect(status.mock.calls.length).toBe(count)
  } finally { vi.useRealTimers() }
})

it('сбой связи не стирает код, истёкший доступ не считается подключением', async () => {
  vi.useFakeTimers()
  try {
    await showHome()
    vi.spyOn(api, 'ymLogin').mockResolvedValue({ code: 'TEST' })
    await act(async () => { fireEvent.click(screen.getByText('Импорт')) })
    await act(async () => { fireEvent.click(screen.getByText('Получить код')) })
    await act(async () => { await vi.advanceTimersByTimeAsync(2100) })
    expect(screen.getByText('TEST')).toBeTruthy()
    vi.mocked(api.ymStatus).mockResolvedValue({ authed: true, state: 'expired', code: '' })
    await act(async () => { await vi.advanceTimersByTimeAsync(2100) })
    expect(screen.getByText('Войти заново')).toBeTruthy()
    expect(screen.queryByText('TEST')).toBeNull()
  } finally { vi.useRealTimers() }
})

it('главная оставляет историю и очередь без запросов миксов', async () => {
  await showHome()
  expect(screen.getByText('Недавно слушали')).toBeTruthy()
  expect(screen.getByText('Дальше в волне')).toBeTruthy()
  expect(screen.queryByText(/В твоей волне|Микс дня|Микс недели/)).toBeNull()
  expect(api.hubMix).not.toHaveBeenCalled()
  expect(api.hubWeekly).not.toHaveBeenCalled()
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Поиск' })) })
  expect(api.hubMix).toHaveBeenCalledTimes(1)
})

it.each(['station', 'playlist', 'track'])('показывает один чип источника с иконкой и сбросом: %s', async kind => {
  localStorage.setItem('mango.waveSeed', JSON.stringify({ kind, title: 'Ночной город', artist: '' }))
  try {
    await showHome()
    const chip = document.querySelector('.landscape-mood .seed-pill')!
    expect(chip?.textContent).toContain('Ночной город')
    expect(chip.querySelector('svg')).toBeTruthy()
    expect(screen.getAllByText(/Ночной город/)).toHaveLength(1)
    expect(screen.getByLabelText('Вернуться к моей волне')).toBeTruthy()
  } finally { localStorage.removeItem('mango.waveSeed') }
})

it('показывает обложку истории и возвращает монограмму при ошибке загрузки', async () => {
  const card = await showHome()
  const img = card.querySelector('img')!
  expect(img?.getAttribute('src')).toContain('cover.jpg')
  fireEvent.error(img)
  expect(card.querySelector('img')).toBeNull()
  expect(card.querySelector('.card-art')?.textContent?.trim()).toBeTruthy()
})

it('открывает меню трека обоими способами и возвращает фокус на источник', async () => {
  const card = await showHome('')
  const more = screen.getByRole('button', { name: 'Действия: Проверочный трек' })
  expect(card.querySelector('img')).toBeNull()
  fireEvent.click(more)
  let menu = screen.getByRole('menu')
  expect(document.activeElement).toBe(within(menu).getAllByRole('menuitem')[0])
  fireEvent.keyDown(document.activeElement!, { key: 'End' })
  expect(document.activeElement).toBe(within(menu).getAllByRole('menuitem').at(-1))
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  expect(screen.queryByRole('menu')).toBeNull()
  expect(document.activeElement).toBe(more)
  fireEvent.contextMenu(card, { clientX: 50, clientY: 80 })
  menu = screen.getByRole('menu')
  expect(menu.style.left).toBe('50px')
  expect(menu.style.top).toBe('80px')
  expect(within(menu).getByRole('menuitem', { name: 'Следующим' })).toBeTruthy()
  fireEvent.click(within(menu).getByRole('menuitem', { name: 'В очередь' }))
  expect(screen.queryByRole('menu')).toBeNull()
  expect(document.activeElement).toBe(card)
})
