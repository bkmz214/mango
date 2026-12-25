/// <reference types="node" />
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import * as api from '../api'
import App2, { fmt, plural } from './App2'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  localStorage.clear()
})

beforeEach(() => {
  localStorage.clear()
})

const twoSongs = [
  { id: 'a', title: 'Alpha', artist: 'Band', duration: 100 },
  { id: 'b', title: 'Beta', artist: 'Band', duration: 110 },
]

async function mountOnline(extra?: { songs?: any[]; playlists?: any[]; playlistSongs?: any[]; ym?: any }) {
  vi.useFakeTimers()
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(api, 'ping').mockResolvedValue(true)
  vi.spyOn(api, 'hubHealth').mockResolvedValue(true)
  vi.spyOn(api, 'hubSchema').mockResolvedValue({ version: 1, supported: 1, error: '' })
  vi.spyOn(api, 'hubServices').mockResolvedValue({})
  vi.spyOn(api, 'ymStatus').mockResolvedValue((extra?.ym ?? { authed: true, state: 'ok' }) as any)
  vi.spyOn(api, 'getAllSongs').mockResolvedValue(extra?.songs ?? twoSongs)
  vi.spyOn(api, 'getStarred').mockResolvedValue([])
  vi.spyOn(api, 'playlists').mockResolvedValue((extra?.playlists ?? []) as any)
  vi.spyOn(api, 'playlistSongs').mockResolvedValue((extra?.playlistSongs ?? twoSongs) as any)
  vi.spyOn(api, 'hubGain').mockResolvedValue({ db: 0, factor: 1, lufs: null })
  vi.spyOn(api, 'hubWaveDetail').mockResolvedValue({
    results: [
      { id: 't1', artist: 'Band', title: 'Alpha', duration: 132 },
      { id: 't2', artist: 'Band', title: 'Beta', duration: 180 },
    ],
    degraded: null,
  } as any)
  await act(async () => { render(<App2 />); await vi.advanceTimersByTimeAsync(0) })
}

function positionSlider() {
  return Array.from(document.querySelectorAll('[role="slider"]')).find(el => (el.getAttribute('aria-valuetext') || '').includes(' из ')) || null
}

async function startPlayer() {
  const openWave = screen.queryByText('Включить') ? null : screen.getByLabelText('Моя волна')
  await act(async () => { if (openWave) fireEvent.click(openWave) })
  const btn = screen.getByText('Включить')
  await act(async () => { fireEvent.click(btn); await vi.advanceTimersByTimeAsync(50) })
  return document.querySelector('audio')!
}

it('fmt показывает 0:00 вместо -:-- для нуля, пустого и нечислового времени, а plural склоняет трек', () => {
  expect(fmt(0)).toBe('0:00')
  expect(fmt(undefined)).toBe('0:00')
  expect(fmt(NaN)).toBe('0:00')
  expect(fmt(65)).toBe('1:05')
  expect(plural(1, 'трек', 'трека', 'треков')).toBe('трек')
  expect(plural(2, 'трек', 'трека', 'треков')).toBe('трека')
  expect(plural(5, 'трек', 'трека', 'треков')).toBe('треков')
  expect(plural(21, 'трек', 'трека', 'треков')).toBe('трек')
})

it('при выбранном треке позиция 0:00 отображается как 0:00 и в интерфейсе нет -:--', async () => {
  await mountOnline()
  await startPlayer()
  const slider = positionSlider()
  expect(slider, 'слайдер позиции с aria-valuetext').not.toBeNull()
  expect(slider!.getAttribute('aria-valuetext')!.startsWith('0:00')).toBe(true)
  expect(document.body.textContent).not.toContain('-:--')
})

it('в карточках/счётчиках плейлистов склоняется слово «трек», а не «N треков» всегда', async () => {
  await mountOnline({ playlists: [{ id: 'p2', name: 'МойПлейлист', songCount: 2 }] })
  await act(async () => { fireEvent.click(screen.getByLabelText('Плейлисты')); await vi.advanceTimersByTimeAsync(50) })
  const named = screen.getAllByText('МойПлейлист')[0]
  const btn = (named.closest('button') || named) as HTMLElement
  await act(async () => { fireEvent.click(btn); await vi.advanceTimersByTimeAsync(100) })
  const phrases = document.body.textContent?.match(/.{0,16}трек.{0,16}/gi) || []
  expect(phrases.join(' | ')).toContain('2 трека')
  expect(document.body.textContent).not.toMatch(/(?<!\d)2 треков(?!\d)/)
})

it('длительность потока не мелькает при переподключении того же трека и не становится Infinity:NaN', async () => {
  await mountOnline()
  const audio = await startPlayer()
  Object.defineProperty(audio, 'duration', { configurable: true, value: 131 })
  fireEvent.loadedMetadata(audio)
  expect(positionSlider()!.getAttribute('aria-valuetext')).toContain('2:11')

  const reopen = vi.spyOn(audio, 'src', 'set')
  await act(async () => { await vi.advanceTimersByTimeAsync(19500) })
  // Поток должен был переподключиться (переоткрытие источника), но длительность не сбрасывается.
  expect(reopen.mock.calls.length).toBeGreaterThan(0)
  expect(positionSlider()!.getAttribute('aria-valuetext')).toContain('2:11')

  Object.defineProperty(audio, 'duration', { configurable: true, value: Infinity })
  fireEvent.loadedMetadata(audio)
  expect(positionSlider()!.getAttribute('aria-valuetext')).not.toContain('NaN')
  expect(positionSlider()!.getAttribute('aria-valuetext')).not.toContain('Infinity')
  expect(positionSlider()!.getAttribute('aria-valuetext')).toContain('2:11')
})

function openSettingsButton() {
  return Array.from(document.querySelectorAll('button.settings-btn')).find(b => b.closest('.side-foot')) || screen.getAllByRole('button', { name: 'Настройки' })[0]
}

it('индикаторы Navidrome / Hub / Яндекс живут внутри настроек, а не в сайдбаре', async () => {
  await mountOnline({ ym: { authed: true, state: 'expired' } })
  await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
  const sideFoot = document.querySelector('.side-foot')
  expect(sideFoot).not.toBeNull()
  expect(sideFoot!.querySelectorAll('.dot-row').length).toBe(0)

  await act(async () => { fireEvent.click(openSettingsButton()) })
  const dialog = screen.getByRole('dialog', { name: 'Настройки' })
  const status = dialog.querySelector('.set-status')
  expect(status, 'блок .set-status внутри настроек').not.toBeNull()
  expect(status!.textContent).toContain('Navidrome')
  expect(status!.textContent).toContain('Hub')
  expect(status!.textContent).toContain('Яндекс — истёк')

  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Закрыть настройки' })) })
  expect(document.querySelector('.dot-row')).toBeNull()
})

it('настройки открываются модально поверх текущего раздела, не переключают его и закрываются по Escape', async () => {
  await mountOnline()
  await act(async () => { fireEvent.click(screen.getByLabelText('Поиск')) })
  expect(screen.getByLabelText('Поиск').getAttribute('aria-current')).toBe('page')

  await act(async () => { fireEvent.click(openSettingsButton()) })
  const dialog = screen.getByRole('dialog', { name: 'Настройки' })
  expect(dialog.getAttribute('aria-modal')).toBe('true')
  expect(screen.getByLabelText('Поиск').getAttribute('aria-current')).toBe('page')

  fireEvent.keyDown(dialog, { key: 'Escape' })
  expect(screen.queryByRole('dialog', { name: 'Настройки' })).toBeNull()
  expect(screen.getByLabelText('Поиск').getAttribute('aria-current')).toBe('page')
})

it('CSS: настройки центрируются поверх раздела (не в углу над плеером), а над волной есть воздух и стиль заглушки обложки', () => {
  let css = ''
  for (const p of ['src/mango/tokens.css', 'web/src/mango/tokens.css']) {
    try { css = readFileSync(p, 'utf8'); break } catch { /* следующий кандидат */ }
  }
  const settings = css.match(/\.shell \.settings-panel\s*\{([^}]*)\}/)?.[1] || ''
  expect(settings).not.toBe('')
  expect(settings).not.toMatch(/108px/)
  expect(settings).toContain('50%')
  expect(settings).toMatch(/z-index:\s*2[3-9]\d/)
  expect(css).toContain('@keyframes settingsFade')

  const brand = css.match(/\.landscape-brand\s*\{([^}]*)\}/)?.[1] || ''
  const topPadding = Number(brand.match(/padding-top:\s*([\d.]+)px/)?.[1] ?? brand.match(/padding:\s*([\d.]+)px/)?.[1] ?? 0)
  expect(topPadding).toBeGreaterThanOrEqual(14)

  expect(css).toMatch(/\.cover-fallback\s*\{[^}]*\}/)
})
