import { useRef, useState, type PointerEvent } from 'react'
import './AccentPicker.css'

type HSV = { h: number; s: number; v: number }
const degree = Math.PI / 180

function fromHex(hex: string): HSV {
  const rgb = parseInt(hex.replace(/^#/, ''), 16)
  const r = rgb >> 16, g = (rgb >> 8) & 255, b = rgb & 255
  const max = Math.max(r, g, b), delta = max - Math.min(r, g, b)
  const sector = !delta ? 0 : max === r ? (g - b) / delta : max === g ? 2 + (b - r) / delta : 4 + (r - g) / delta
  return { h: (360 + sector * 60) % 360, s: max ? delta / max : 0, v: max / 255 }
}

function toHex({ h, s, v }: HSV) {
  return '#' + [5, 3, 1].map(offset => {
    const k = (offset + h / 60) % 6
    const channel = v * (1 - s * Math.max(0, Math.min(k, 4 - k, 1)))
    return Math.round(channel * 255).toString(16).padStart(2, '0')
  }).join('')
}

export default function AccentPicker({ value, onChange }: { value: string; onChange: (color: string) => void }) {
  // Храним координаты отдельно: при нулевой яркости HEX теряет оттенок и насыщенность.
  const [position, setPosition] = useState(() => fromHex(value))
  const [draft, setDraft] = useState<string | null>(null)
  const dragging = useRef<number | null>(null)
  const hsv = toHex(position) === value.toLowerCase() ? position : fromHex(value)
  const { h, s, v } = hsv
  const brightness = Math.round(v * 100)
  function apply(next: HSV) {
    setPosition(next)
    onChange(toHex(next))
  }
  function point(e: PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect()
    const x = (e.clientX - rect.left) * 2 / rect.width - 1
    const y = (e.clientY - rect.top) * 2 / rect.height - 1
    apply({ h: (360 + Math.atan2(x, -y) / degree) % 360, s: Math.min(1, Math.hypot(x, y)), v })
  }
  return <div className="accent-picker">
    <div className="accent-wheel" tabIndex={0} role="slider" aria-label="Цветовой круг"
      aria-valuemin={0} aria-valuemax={360} aria-valuenow={Math.round(h)}
      aria-valuetext={`Оттенок ${Math.round(h)}°, насыщенность ${Math.round(s * 100)}%`}
      title="← → Оттенок · ↑ ↓ Насыщенность"
      onPointerDown={e => {
        if (e.button !== 0) return
        dragging.current = e.pointerId
        e.currentTarget.setPointerCapture?.(e.pointerId)
        point(e)
      }}
      onPointerMove={e => { if (dragging.current === e.pointerId) point(e) }}
      onLostPointerCapture={() => { dragging.current = null }}
      onPointerUp={() => { dragging.current = null }}
      onPointerCancel={() => { dragging.current = null }}
      onKeyDown={e => {
        const step = e.shiftKey ? 10 : 1
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') apply({ ...hsv, h: (h + 360 + (e.key === 'ArrowLeft' ? -step : step)) % 360 })
        else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') apply({ ...hsv, s: Math.max(0, Math.min(1, s + (e.key === 'ArrowUp' ? step : -step) / 100)) })
        else return
        e.preventDefault()
        e.stopPropagation()
      }}>
      <span style={{ left: `${50 + 50 * s * Math.sin(h * degree)}%`, top: `${50 - 50 * s * Math.cos(h * degree)}%`, background: value }} />
    </div>
    <div className="accent-controls">
      <label>Яркость <span>{brightness}%</span>
        <input type="range" aria-label="Яркость" min={0} max={100} value={brightness}
          style={{ background: `linear-gradient(to right, black, ${toHex({ ...hsv, v: 1 })})` }}
          onChange={e => apply({ ...hsv, v: e.target.valueAsNumber / 100 })} />
      </label>
      <label>HEX
        <span className="accent-code">
          <i style={{ background: value }} />
          <input type="text" aria-label="HEX" spellCheck={false} autoComplete="off" placeholder="#a78bfa"
            value={draft ?? value} onFocus={e => e.target.select()} onBlur={() => setDraft(null)}
            onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
            onChange={e => {
              const text = e.target.value.trim()
              setDraft(text)
              if (/^#?[\da-f]{6}$/i.test(text)) apply(fromHex(text))
            }} />
        </span>
      </label>
    </div>
  </div>
}
