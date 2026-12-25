import { render } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { WaveLandscape, waveTones } from './WaveLandscape'

it('останавливает кадры вне экрана и возвращается к текущей позиции без смены геометрии', () => {
  const audio = { current: { paused: false, currentTime: 1 } as HTMLAudioElement }
  const meter = { current: null }
  const wave = (playing: boolean) => <WaveLandscape playing={playing} audio={audio} meter={meter} tone={waveTones[0]} />
  const view = render(wave(false))
  const svg = view.container.querySelector('svg')!
  const seek = vi.fn()
  svg.pauseAnimations = vi.fn()
  svg.setCurrentTime = seek
  let visible = (_value: boolean) => {}
  const disconnect = vi.fn()
  const frame = vi.fn(() => 123)
  const cancel = vi.fn()
  vi.stubGlobal('IntersectionObserver', class {
    constructor(cb: (items: { isIntersecting: boolean }[]) => void) { visible = value => cb([{ isIntersecting: value }]) }
    observe() {}
    disconnect = disconnect
  })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('requestAnimationFrame', frame)
  vi.stubGlobal('cancelAnimationFrame', cancel)
  const sin = vi.spyOn(Math, 'sin')
  try {
    view.rerender(wave(true))
    const calculations = sin.mock.calls.length
    sin.mockRestore()
    expect(calculations).toBe(0)
    visible(false)
    expect(cancel).toHaveBeenCalledWith(123)
    audio.current.currentTime = 2
    visible(true)
    expect(seek).toHaveBeenLastCalledWith(2)
    view.rerender(wave(false))
    expect(disconnect).toHaveBeenCalled()
    expect(cancel).toHaveBeenLastCalledWith(123)
  } finally {
    sin.mockRestore()
    view.unmount()
    vi.unstubAllGlobals()
  }
})

it('меняет скорость по интервалам ударов, сохраняет фазу и возвращается к базовой скорости', () => {
  const audio = { current: { paused: false, currentTime: 0 } as HTMLAudioElement }
  let level = 0
  const node = { getByteFrequencyData(data: Uint8Array) { data.fill(level) } } as AnalyserNode
  const meter: { current: AnalyserNode | null } = { current: node }
  const wave = (playing: boolean) => <WaveLandscape playing={playing} audio={audio} meter={meter} tone={waveTones[5]} />
  const view = render(wave(false))
  const svg = view.container.querySelector('svg')!
  const duration = parseFloat(svg.querySelector('animate')!.getAttribute('dur')!)
  let phase = 0
  svg.pauseAnimations = vi.fn()
  svg.setCurrentTime = time => { phase = time / duration }
  let draw = () => {}
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => { draw = callback; return 1 })
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  const motion = { matches: false, addEventListener() {}, removeEventListener() {} }
  vi.stubGlobal('matchMedia', () => motion)
  // Sample at 20 Hz; measure cycles travelled in the last second.
  function run(interval: number) {
    let cycles = 0
    for (let i = 0; i < 160; i++) {
      level = i % interval < 2 ? 225 : 90
      audio.current.currentTime += .05
      const before = phase
      draw()
      const step = (phase - before + 1) % 1
      expect(step).toBeGreaterThanOrEqual(.01249)
      expect(step).toBeLessThanOrEqual(.02501)
      if (i >= 140) cycles += step
    }
    return cycles
  }
  try {
    view.rerender(wave(true))
    expect(run(16)).toBeCloseTo(.25, 2)
    expect(run(8)).toBeCloseTo(1 / 2.4, 2)
    const paused = phase
    view.rerender(wave(false))
    view.rerender(wave(true))
    expect(phase).toBeCloseTo(paused)
    expect(run(1)).toBeCloseTo(1 / 3, 2)
    expect(svg.style.transform).toContain('scaleY')
    audio.current.currentTime = 31
    draw()
    expect(phase).toBeCloseTo(1 / 3)
    meter.current = null
    expect(run(8)).toBeCloseTo(1 / 3, 2)
    expect(svg.style.transform).toBe('')
    motion.matches = true
    document.dispatchEvent(new Event('visibilitychange'))
    expect(phase).toBe(0)
  } finally {
    view.unmount()
    vi.unstubAllGlobals()
  }
})

it('различает полосы, ускоряет отрисовку на дропе и плавно успокаивается на паузе', () => {
  const element = { paused: false, currentTime: 0 }
  const audio = { current: element as HTMLAudioElement }
  const bins = new Uint8Array(256)
  const meter = { current: { context: { sampleRate: 48000 }, fftSize: 512, frequencyBinCount: 256,
    getByteFrequencyData(data: Uint8Array) { data.set(bins) } } as AnalyserNode }
  const wave = (playing: boolean) => <WaveLandscape playing={playing} audio={audio} meter={meter} tone={waveTones[5]} />
  const view = render(wave(false))
  const svg = view.container.querySelector('svg')!
  const seek = vi.fn()
  svg.pauseAnimations = vi.fn()
  svg.setCurrentTime = seek
  let draw: FrameRequestCallback | undefined
  let now = 0
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { draw = cb; return 1 })
  vi.stubGlobal('cancelAnimationFrame', () => { draw = undefined })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  function tick(frames: number) {
    seek.mockClear()
    for (let i = 0; i < frames; i++) {
      if (!audio.current.paused) audio.current.currentTime += 1 / 120
      now += 1000 / 120
      const callback = draw
      draw = undefined
      callback?.(now)
    }
    return seek.mock.calls.length
  }
  try {
    view.rerender(wave(true))
    const quiet = tick(120)
    draw?.(now += 40)
    const beforeBuffer = seek.mock.calls[seek.mock.calls.length - 1][0]
    for (let i = 0; i < 30; i++) draw?.(now += 40)
    expect(seek.mock.calls[seek.mock.calls.length - 1][0]).toBeGreaterThan(beforeBuffer)
    // During a track change App2 pauses the previous, fully buffered source.
    Object.assign(element, { paused: true, readyState: 4 })
    tick(120)
    element.paused = false
    expect(tick(120)).toBeGreaterThan(0)
    Object.assign(element, { seeking: true })
    expect(tick(120)).toBeGreaterThan(0)
    Object.assign(element, { seeking: false })
    bins.fill(220, 4, 20)
    tick(120)
    const mids = svg.style.transform
    bins.fill(0).fill(220, 50, 120)
    tick(120)
    expect(svg.style.transform).not.toBe(mids)
    bins.fill(0)
    tick(240)
    bins.fill(250)
    const active = tick(120)
    expect(active).toBeGreaterThan(quiet)
    expect(active).toBeGreaterThan(50)
    expect(active).toBeLessThanOrEqual(60)
    const peak = svg.style.transform
    element.paused = true
    view.rerender(wave(false))
    expect(tick(12)).toBe(0)
    expect(svg.style.transform).not.toBe(peak)
    expect(svg.style.transform).not.toBe('')
    tick(240)
    expect(svg.style.transform).toBe('')
    expect(draw).toBeUndefined()
  } finally {
    view.unmount()
    vi.unstubAllGlobals()
  }
})
