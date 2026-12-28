/// <reference types="node" />
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import * as api from '../api'
import App2 from './App2'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  localStorage.clear()
  delete document.documentElement.dataset.theme
})

beforeEach(() => {
  localStorage.clear()
  delete document.documentElement.dataset.theme
})

async function mount() {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(api, 'hubHealth').mockResolvedValue(false)
  await act(async () => { render(<App2 />) })
}

function openSettings() {
  return Array.from(document.querySelectorAll('button.settings-btn')).find(b => b.closest('.side-foot'))
    || screen.getAllByRole('button', { name: 'Настройки' })[0]
}

it('переключает темы «Белая» и «Стеклянная», сохраняет выбор и применяет на корне', async () => {
  await mount()
  await act(async () => { fireEvent.click(openSettings()) })

  const white = screen.getByRole('button', { name: 'Белая' })
  const glass = screen.getByRole('button', { name: 'Стеклянная' })
  const graphite = screen.getByRole('button', { name: 'Графит' })
  const black = screen.getByRole('button', { name: 'Чёрная' })

  await act(async () => { fireEvent.click(white) })
  expect(document.documentElement.dataset.theme).toBe('white')
  expect(localStorage.getItem('mango.theme')).toBe('white')
  expect(white.className).toContain('on')

  await act(async () => { fireEvent.click(glass) })
  expect(document.documentElement.dataset.theme).toBe('glass')
  expect(localStorage.getItem('mango.theme')).toBe('glass')
  expect(glass.className).toContain('on')

  await act(async () => { fireEvent.click(black) })
  expect(document.documentElement.dataset.theme).toBe('black')
  await act(async () => { fireEvent.click(graphite) })
  expect(document.documentElement.dataset.theme).toBe('graphite')
})

it('восстанавливает белую или стеклянную тему из localStorage и игнорирует мусор', async () => {
  localStorage.setItem('mango.theme', 'white')
  await mount()
  expect(document.documentElement.dataset.theme).toBe('white')
  cleanup()

  localStorage.setItem('mango.theme', 'glass')
  await mount()
  expect(document.documentElement.dataset.theme).toBe('glass')
  cleanup()

  localStorage.setItem('mango.theme', 'unknown-theme')
  await mount()
  expect(document.documentElement.dataset.theme).toBe('graphite')
})

it('CSS: белая тема объявляет светлые токены, стеклянная — полупрозрачные поверхности с размытием', () => {
  const css = readFileSync('src/mango/tokens.css', 'utf8')
  const whiteBlock = css.match(/:root\[data-theme="white"\]\s*\{([^}]*)\}/)?.[1] || ''
  expect(whiteBlock).toContain('color-scheme: light')
  expect(whiteBlock).toMatch(/--bg:\s*#[fF][0-9a-fA-F]/)
  expect(whiteBlock).not.toContain('#fff7ed')
  expect(css).toMatch(/\[data-theme="glass"\]\s+body\s*\{/)
  expect(css).toMatch(/\[data-theme="glass"\][^{}]*\{[^}]*backdrop-filter:\s*blur/)
  expect(css).toMatch(/\[data-theme="glass"\][^{}]*\{[^}]*backdrop-filter:\s*blur/)
})

it('стеклянная тема сохраняет видимость рабочего стола сквозь фон', () => {
  const css = readFileSync('src/mango/tokens.css', 'utf8')
  const rust = readFileSync('src-tauri/src/lib.rs', 'utf8')
  const glassRoot = css.match(/:root\[data-theme="glass"\]\s*\{([^}]*)\}/)?.[1] || ''
  expect(glassRoot).toMatch(/background-color:\s*rgba\([^)]*,\s*0\.\d*[1-9]\d*\)/)
  expect(rust).toMatch(/WebviewWindowBuilder::new\(app, "main"[\s\S]{0,500}?\.transparent\(true\)/)
})

it('поиск, включение и полосы эквалайзера имеют доступные имена', async () => {
  await mount()
  expect(screen.getByRole('textbox', { name: 'Поиск музыки' })).toBeTruthy()
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Эквалайзер' })) })
  const toggle = screen.getByRole('switch', { name: 'Эквалайзер' })
  expect(toggle.tagName).toBe('BUTTON')
  const before = toggle.getAttribute('aria-checked')
  await act(async () => { fireEvent.click(toggle) })
  expect(toggle.getAttribute('aria-checked')).not.toBe(before)
  expect(screen.getByRole('slider', { name: 'Уровень предусиления' })).toBeTruthy()
  expect(screen.getAllByRole('slider', { name: /Гц$/ }).length).toBeGreaterThan(1)
})

it('CSS: обложки без картинки не складывают две ноты из разных фонов (чистый fallback без default-cover.jpg)', () => {
  const css = readFileSync('src/mango/tokens.css', 'utf8')
  expect(css).not.toContain('default-cover.jpg')
  const fb = css.match(/\.cover-fallback\s*\{([^}]*)\}/)?.[1] || ''
  expect(fb).toMatch(/background:\s*var\(--card\)/)
  expect(fb).toMatch(/border-radius:\s*inherit/)
  expect(fb).not.toContain('color-mix')
})

it('CSS: в белой теме переключатели кнопок, активная вкладка импорта и поля ввода контрастны (не #0003 на белом)', () => {
  const css = readFileSync('src/mango/tokens.css', 'utf8')
  const ytc = readFileSync('src/mango/YouTubeImport.css', 'utf8')
  expect(ytc).toContain('.yt-tabs')
  // Тёмные rgba-заливки #0003/#0002 на белой теме должны быть перекрыты явными светлыми фонами.
  expect(css).toMatch(/\[data-theme="white"\]\s+\.seg\s*\{[^}]*background:\s*#e/i)
  const segOn = css.match(/\[data-theme="white"\]\s+\.seg-btn\.on,[^{]*\{([^}]*)\}/)?.[1] || ''
  expect(segOn).toMatch(/box-shadow/)
  const ytTabs = css.match(/\[data-theme="white"\]\s+\.yt-tabs\s*\{([^}]*)\}/)?.[1] || ''
  expect(ytTabs).toMatch(/background:\s*#e/i)
  expect(ytTabs).not.toContain('#0003')
  const ytOn = css.match(/\[data-theme="white"\]\s+\.yt-import\s+\.yt-tabs\s+button\[aria-pressed="true"\]\s*\{([^}]*)\}/)?.[1] || ''
  expect(ytOn).toMatch(/background:\s*#ffffff/i)
  expect(ytOn).toMatch(/font-weight:/)
  const ytInput = css.match(/\[data-theme="white"\]\s+\.yt-import\s+input:not\(\[type=checkbox\]\)\s*\{([^}]*)\}/)?.[1] || ''
  expect(ytInput).toMatch(/background:\s*#ffffff/i)
  expect(ytInput).toMatch(/color-scheme:\s*light/)
  const aiSwitch = css.match(/\[data-theme="white"\]\s+\.ai-switch\s*\{([^}]*)\}/)?.[1] || ''
  expect(aiSwitch).toBeTruthy()
})
