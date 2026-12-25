import { memo, useEffect, useMemo, useRef, type RefObject } from 'react'
import { readWaveSpectrum } from './waveSpectrum'

export const waveTones = [
  ['#ff913d', '#cb1636', 9.5, 84, 1, 48],
  ['#70e9f8', '#05429c', 6.5, 72, .24, 31],
  ['#ffafd0', '#842c5f', 5.6, 86, .43, 36],
  ['#ff6643', '#291936', 6.8, 42, .85, 36],
  ['#bcf37e', '#06654c', 3.4, 108, 0, 29],
  ['#ddd9ff', '#3a3477', 4.9, 49, .1, 25],
] as const

const cycle = 3

function waveClock() {
  return { last: -1, phase: 0, rate: 1, target: 1, bass: 0, attack: -Infinity, interval: 0, locked: -Infinity,
    energy: 0, tilt: 0, pulse: 0, baseline: 0 }
}

function advance(clock: ReturnType<typeof waveClock>, time: number, bass: number | null) {
  const dt = time - clock.last
  if (clock.last < 0 || dt < 0 || dt > .25) {
    // Seek or a gap in rendering: never interpret it as a beat.
    Object.assign(clock, waveClock(), { phase: time % cycle })
  } else {
    const gap = time - clock.attack
    if (bass === null) {
      clock.attack = clock.locked = -Infinity
      clock.interval = 0
    } else if (bass - clock.bass > .045 && gap >= .27) {
      // Require two similar intervals before following six beats per cycle.
      if (gap <= 1.1 && Math.abs(gap - clock.interval) < gap * .2) {
        const period = Math.max(2, Math.min(4, 3 * (gap + clock.interval)))
        clock.target = cycle / period
        clock.locked = time
      }
      clock.interval = gap
      clock.attack = time
    }
    if (time - clock.locked > 1.6) clock.target = 1
    clock.rate += (clock.target - clock.rate) * (1 - Math.exp(-dt / .7))
    const flow = bass === null ? 1 : Math.min(1, .85 + clock.energy * .45)
    clock.phase = (clock.phase + dt * clock.rate * flow) % cycle
  }
  clock.last = time
  clock.bass = bass ?? 0
  return clock.phase
}

// Precompute a closed cycle. The initial frame is visible even when audio is idle.
function line(row: number, phase: number, tone: typeof waveTones[number]) {
  const [, , freq, amplitude, edge] = tone
  const points = []
  for (let x = 0; x <= 960; x += 12) {
    const f = x / 960
    const u = f * freq + phase + row * (edge === 1 ? 2.9 : 1.85)
    const crest = Math.sin(u)
    const sharp = Math.sign(crest) * Math.abs(crest) ** .45
    const y = 166 + row * 250 + Math.sin(f * Math.PI) ** .88 * ((crest * (1 - edge) + sharp * edge) * amplitude + Math.sin(u * 2 + row * 4) * (7 + edge * 24))
    points.push(`${x},${y.toFixed(1)}`)
  }
  return points.join(' ')
}

type WaveProps = {
  playing: boolean
  tone: typeof waveTones[number]
  audio: RefObject<HTMLAudioElement | null>
  meter: RefObject<AnalyserNode | null>
}

export const WaveLandscape = memo(function WaveLandscape({ playing, tone, audio, meter }: WaveProps) {
  const svg = useRef<SVGSVGElement>(null)
  const clock = useRef(waveClock())
  useEffect(() => {
    const scene = svg.current
    if (!scene?.pauseAnimations) return
    scene.pauseAnimations()
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    let bands = new Uint8Array(256)
    let frame: number | undefined
    const state = clock.current
    let lastFrame = -Infinity
    let still = 0
    const draw = (now = NaN) => {
      frame = undefined
      const el = audio.current
      if (!el) return
      // Switching sources pauses the old element without changing playback intent.
      const paused = !playing
      if (paused && state.energy + state.pulse + Math.abs(state.tilt) < .002) {
        scene.style.transform = ''
        state.energy = state.pulse = state.tilt = state.baseline = 0
        return
      }
      frame = requestAnimationFrame(draw)
      const time = el.currentTime
      const fps = state.energy + state.pulse > .08 ? 60 : 30
      const elapsed = (now - lastFrame) / 1000
      if (elapsed + .0001 < 1 / fps) return
      lastFrame = Number.isFinite(now) ? now : -Infinity
      const dt = Number.isFinite(elapsed) ? Math.min(.1, elapsed) : 1 / fps
      still = !paused && (el.seeking || el.paused || time === state.last) ? still + dt : 0
      if (el.seeking) state.last = -1
      if (still && still < .25) return
      const node = paused || still ? null : meter.current
      if (node?.frequencyBinCount && node.frequencyBinCount !== bands.length) bands = new Uint8Array(node.frequencyBinCount)
      node?.getByteFrequencyData(bands)
      const spectrum = node ? readWaveSpectrum(bands, (node.context?.sampleRate ?? 48000) / (node.fftSize || 512)) : null
      const { low, mid, high, intensity } = spectrum ?? { low: 0, mid: 0, high: 0, intensity: 0 }
      const reset = state.last < 0 || time < state.last || time - state.last > .25
      const hit = reset ? 0 : Math.max(0, low - state.bass - .045, intensity - state.baseline - .24)
      if (still) {
        state.phase = (state.phase + dt * .22) % cycle
        scene.setCurrentTime(state.phase)
      } else if (!paused) scene.setCurrentTime(advance(state, time, spectrum ? low : null))
      state.baseline += (intensity - state.baseline) * (reset ? 1 : 1 - Math.exp(-dt / .7))
      state.pulse = Math.max(hit, state.pulse * Math.exp(-dt / .14))
      state.energy += (intensity - state.energy) * (1 - Math.exp(-dt / (intensity > state.energy ? .035 : .23)))
      state.tilt += (mid - high - state.tilt) * (1 - Math.exp(-dt / .12))
      const scale = 1 + state.energy * .13 + state.pulse * .08
      scene.style.transform = !paused && !node ? '' : `scaleY(${scale}) skewY(${state.tilt * 1.2}deg)`
    }
    let visible = true
    let disposed = false
    const sync = () => {
      if (disposed) return
      if (frame !== undefined) cancelAnimationFrame(frame)
      frame = undefined
      if (motion.matches) {
        scene.setCurrentTime(0)
        scene.style.transform = ''
        state.last = -1
      } else if (visible && !document.hidden) draw()
    }
    sync()
    if (!playing && frame === undefined) return
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
      visible = entries[entries.length - 1].isIntersecting
      sync()
    })
    observer?.observe(scene)
    document.addEventListener('visibilitychange', sync)
    motion.addEventListener('change', sync)
    return () => {
      disposed = true
      if (frame !== undefined) cancelAnimationFrame(frame)
      observer?.disconnect()
      document.removeEventListener('visibilitychange', sync)
      motion.removeEventListener('change', sync)
    }
  }, [playing, tone, audio, meter])
  const lines = useMemo(() => Array.from({length: tone[5]}, (_, i) => {
    const row = i / (tone[5] - 1)
    const frames = Array.from({length: 16}, (_, n) => line(row, Math.PI * n / 8, tone))
    frames.push(frames[0])
    return <polyline key={i} points={frames[0]} strokeWidth={i % 5 ? 1 : 2} opacity={i % 5 ? .31 : .73}>
      <animate attributeName="points" dur={`${cycle}s`} repeatCount="indefinite" values={frames.join(';')} />
    </polyline>
  }), [tone])
  return <svg ref={svg} className="landscape-lines" viewBox="0 0 960 520" preserveAspectRatio="none" fill="none" stroke={`var(--cover-line, ${tone[0]})`} style={{ transition: 'stroke 450ms ease' }}>
    <defs>
      <filter id="wave-palette-blur" colorInterpolationFilters="sRGB">
        <feGaussianBlur stdDeviation="44" edgeMode="duplicate" />
        <feColorMatrix type="saturate" values="1.8" />
        <feComponentTransfer>
          <feFuncR type="gamma" amplitude="0.62" exponent="0.72" offset="0.22" />
          <feFuncG type="gamma" amplitude="0.62" exponent="0.72" offset="0.22" />
          <feFuncB type="gamma" amplitude="0.62" exponent="0.72" offset="0.22" />
        </feComponentTransfer>
      </filter>
      <pattern id="wave-cover-palette" patternUnits="userSpaceOnUse" width="960" height="520">
        <rect width="960" height="520" fill="var(--cover-line, #999)" stroke="none" />
        <image className="wave-palette-source" x="-100" y="-100" width="1160" height="720" preserveAspectRatio="none" filter="url(#wave-palette-blur)" />
      </pattern>
    </defs>
    {lines}
  </svg>
})
