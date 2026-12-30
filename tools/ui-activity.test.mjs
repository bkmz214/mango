import { test } from 'node:test'
import assert from 'node:assert/strict'
import { uiPlaybackAllowed, uiPresent, uiIdleForBackground, UI_FRESH_MS } from './ui-activity.mjs'

const at = 1_000_000
const report = (patch = {}) => ({ reported: true, hidden: false, playing: false, active: true, at, ...patch })

test('без отчёта ведём себя как раньше: приложение считается активным', () => {
  assert.equal(uiPresent(undefined, at), true)
  assert.equal(uiPlaybackAllowed(undefined, at), true)
  assert.equal(uiIdleForBackground(undefined, at), false)
  assert.equal(uiIdleForBackground({ reported: false }, at), false)
})

test('пауза — треки не готовим; свёрнутое окно — эмбеддер на паузе', () => {
  const paused = report({ playing: false })
  assert.equal(uiPlaybackAllowed(paused, at + 1), false)
  assert.equal(uiIdleForBackground(paused, at + 1), false, 'человек открыто листает приложение — не простой')
  // Человек ещё в окне и двигает мышью — каталог считать можно, но не греть треки.
  assert.equal(uiPresent(paused, at + 1), true)

  const hidden = report({ hidden: true, playing: true })
  assert.equal(uiIdleForBackground(hidden, at + 1), true)
  assert.equal(uiPresent(hidden, at + 1), false)
  // Музыка играет в свёрнутом окне — готовить следующие треки можно, иначе
  // после текущего будет пауза на yt-dlp.
  assert.equal(uiPlaybackAllowed(hidden, at + 1), true)
})

test('простой без действий и пропавший отчёт считаются простоем', () => {
  const idle = report({ active: false, playing: false })
  assert.equal(uiPresent(idle, at + 1), false)
  assert.equal(uiIdleForBackground(idle, at + 1), true)
  const playing = report({ playing: true, active: false })
  // Слушает музыку, не трогая мышь: играет — не простой по эмбеддеру.
  assert.equal(uiIdleForBackground(playing, at + 1), false)

  const stale = at + UI_FRESH_MS + 1
  assert.equal(uiPresent(playing, stale), false, 'пропавший отчёт — окна для хаба больше нет')
  assert.equal(uiPlaybackAllowed(playing, stale), false, 'и треки готовить тоже нельзя')
  assert.equal(uiIdleForBackground(playing, stale), true)
})
