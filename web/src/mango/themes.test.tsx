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
})
