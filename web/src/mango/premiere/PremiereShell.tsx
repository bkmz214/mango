import { useId, useMemo, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, Music2, Search, X } from 'lucide-react'
import { hubImg } from '../../api'

export type PremiereStep = 1 | 2 | 3 | null
export type WaveVariant = 'hero' | 'quiet' | 'center'
export type CoverLayout = 'hero' | 'finale'
export type Chip = { key: string | number; label: string }

type WaveLine = { d: string; opacity: number; width: string }

function buildWaves(variant: WaveVariant): WaveLine[] {
  const center = variant === 'center'
  const quiet = variant === 'quiet'
  const count = quiet ? 22 : 32
  const lines: WaveLine[] = []
  for (let i = 0; i < count; i += 1) {
    const f = i / (count - 1)
    let d: string
    let op: number
    if (center) {
      const y = 470 + i * 11
      const amp = 54 + i * 1.6
      d = `M 90 ${(y + 70).toFixed(0)} C 300 ${(y - amp).toFixed(0)}, 450 ${(y + amp * 0.9).toFixed(0)}, 660 ${(y + 8).toFixed(0)} S 930 ${(y - amp * 0.9).toFixed(0)}, 1070 ${(y + 12).toFixed(0)} S 1210 ${(y - amp * 0.5).toFixed(0)}, 1320 ${(y + 48).toFixed(0)}`
      op = (0.035 + 0.20 * (1 - Math.abs(f - 0.42) * 1.7)) * 0.9
    } else {
      const y = 420 + f * 340
      const amp = 32 + f * 22
      d = `M 450 ${(y + 130).toFixed(0)} C 610 ${(y - amp * 1.35).toFixed(0)}, 700 ${(y + amp * 1.25).toFixed(0)}, 840 ${(y + 18).toFixed(0)} S 1010 ${(y - amp * 0.95).toFixed(0)}, 1110 ${(y + 14).toFixed(0)} S 1270 ${(y - amp * 0.65).toFixed(0)}, 1420 ${(y + 58).toFixed(0)}`
      op = (0.045 + 0.23 * (1 - Math.abs(f - 0.45) * 1.5)) * (quiet ? 0.42 : 0.86)
    }
    if (op <= 0.004) continue
    lines.push({ d, opacity: op, width: i % 7 === 0 ? '1.6' : '1' })
  }
  return lines
}

/** Фон сцены: тёплый свет, SVG-волны, зерно и виньетка. Только декор. */
export function PremiereBackdrop({ variant = 'quiet' }: { variant?: WaveVariant }) {
  const rawId = useId()
  const gradId = `pr-wave-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`
  const waves = useMemo(() => buildWaves(variant), [variant])
  const center = variant === 'center'
  return (
    <>
      <div className="pr-atmo" aria-hidden="true" />
      <svg className="pr-waves" viewBox="0 0 1320 860" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="var(--accent)" stopOpacity="0" />
            <stop offset=".42" stopColor="var(--accent-2, var(--accent))" stopOpacity={center ? '.55' : '.78'} />
            <stop offset=".78" stopColor="var(--accent)" stopOpacity={center ? '.55' : '.34'} />
            <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <g fill="none" stroke={`url(#${gradId})`}>
          {waves.map((line, i) => (
            <path key={i} d={line.d} strokeWidth={line.width} opacity={line.opacity} />
          ))}
        </g>
      </svg>
      {variant === 'hero' && <div className="pr-flare" aria-hidden="true" />}
      {center && (
        <>
          <div className="pr-finale-vinyl" aria-hidden="true" />
          <div className="pr-finale-halo" aria-hidden="true" />
        </>
      )}
      <div className="pr-grain" aria-hidden="true" />
      <div className="pr-vignette" aria-hidden="true" />
    </>
  )
}

export function PremiereBrand() {
  return (
    <div className="pr-brand">
      <img src="/logo.png" alt="" width={32} height={32} />
      <div className="pr-brand-word"><b>MANGO</b><span>MUSIC</span></div>
    </div>
  )
}

function PremiereStepper({ step }: { step: 1 | 2 | 3 }) {
  const items = [
    { n: 1 as const, label: 'Жанры' },
    { n: 2 as const, label: 'Артисты' },
    { n: 3 as const, label: 'Песни' },
  ]
  return (
    <ol className="pr-stepper" aria-label="Шаги мастера">
      {items.map(({ n, label }) => (
        <li key={n} className={step === n ? 'on' : undefined} aria-current={step === n ? 'step' : undefined}>
          <i>{String(n).padStart(2, '0')}</i>{label}
        </li>
      ))}
    </ol>
  )
}

export function PremiereTopbar({
  step = null,
  onSkip,
}: {
  step?: PremiereStep
  onSkip?: () => void
}) {
  return (
    <header className="pr-topbar">
      <PremiereBrand />
      {step ? <PremiereStepper step={step} /> : <span aria-hidden="true" />}
      {onSkip ? (
        <button type="button" className="pr-top-link" onClick={onSkip}>
          Пропустить и слушать <ArrowRight size={14} strokeWidth={1.7} aria-hidden="true" />
        </button>
      ) : <span aria-hidden="true" />}
    </header>
  )
}

/** Декоративные обложки: реальные URL из данных или процедурный фон. */
function displayCover(url: string): string {
  if (!/^https?:\/\//i.test(url)) return url
  try {
    const parsed = new URL(url)
    if (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') return url
  } catch { return url }
  return hubImg(url)
}

export function CoverDeck({
  covers,
  limit,
  layout = 'hero',
}: {
  covers: string[]
  limit?: number
  layout?: CoverLayout
}) {
  const slots = layout === 'hero'
    ? ['main', 'f1', 'f2', 'f3', 'f4']
    : ['a', 'b', 'c', 'd']
  const max = Math.max(0, Math.min(slots.length, limit ?? slots.length))
  const [failed, setFailed] = useState<Record<string, boolean>>({})

  return (
    <div className={`pr-deck pr-deck-${layout}`} aria-hidden="true">
      {layout === 'hero' && (
        <>
          <div className="pr-floor-glow" />
          <div className="pr-vinyl" />
        </>
      )}
      {slots.slice(0, max).map((slot, i) => {
        const url = covers[i]
        const showImage = Boolean(url && !failed[url])
        return (
          <div key={slot} className={`pr-cover pr-cover-${slot}`}>
            {showImage && url ? (
              <img
                src={displayCover(url)}
                alt=""
                draggable={false}
                decoding="async"
                onError={() => setFailed((prev) => (prev[url] ? prev : { ...prev, [url]: true }))}
              />
            ) : (
              <span className={`pr-proc pr-proc-${(i % 5) + 1}`}>
                <span className="pr-proc-note" aria-hidden="true"><Music2 strokeWidth={1.35} /></span>
              </span>
            )}
          </div>
        )
      })}
    </div>
  )
}

function ChipButton({
  chip,
  onRemove,
  prefix,
  className,
}: {
  chip: Chip
  onRemove?: (key: string | number) => void
  prefix: string
  className: string
}) {
  if (!onRemove) return <span className={className}>{chip.label}</span>
  return (
    <button
      type="button"
      className={className}
      aria-label={`${prefix} ${chip.label}`}
      onClick={() => onRemove(chip.key)}
    >
      <span>{chip.label}</span>
      <X size={11} strokeWidth={2} aria-hidden="true" />
    </button>
  )
}

export function PremiereChipRow({
  chips,
  onRemove,
  prefix = 'Убрать',
  label,
  className = 'pr-mobile-chips',
}: {
  chips: Chip[]
  onRemove?: (key: string | number) => void
  prefix?: string
  label: string
  className?: string
}) {
  if (!chips.length) return null
  return (
    <div className={className} role="group" aria-label={label}>
      {chips.map((chip) => (
        <ChipButton
          key={String(chip.key)}
          chip={chip}
          onRemove={onRemove}
          prefix={prefix}
          className="pr-chip"
        />
      ))}
    </div>
  )
}

export function PremiereDock({
  onBack,
  backLabel = 'К выбору способа',
  summaryTitle,
  summaryText,
  chips = [],
  onRemoveChip,
  removePrefix = 'Убрать',
  primaryLabel,
  onPrimary,
  primaryDisabled = false,
  finishLabel,
  onFinish,
}: {
  onBack: () => void
  backLabel?: string
  summaryTitle: string
  summaryText: string
  chips?: Chip[]
  onRemoveChip?: (key: string | number) => void
  removePrefix?: string
  primaryLabel: string
  onPrimary: () => void
  primaryDisabled?: boolean
  finishLabel?: string
  onFinish?: () => void
}) {
  return (
    <footer className="pr-dock">
      <div className="pr-dock-left">
        <button type="button" className="pr-dock-back" onClick={onBack}>
          <ArrowLeft size={13} strokeWidth={1.7} aria-hidden="true" />{backLabel}
        </button>
        <span className="pr-dock-divider" aria-hidden="true" />
        <span className="pr-dock-wave" aria-hidden="true">
          <svg viewBox="0 0 24 24"><path d="M2.5 12c2.2-5.6 4.4 5.6 6.6 0s4.4 5.6 6.6 0 4.4-2.8 5.8-2.8" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /></svg>
        </span>
        <div className="pr-dock-stat">
          <b>{summaryTitle}</b>
          <span>{summaryText}</span>
        </div>
        {chips.length > 0 && (
          <div className="pr-dock-chips" role="group" aria-label="Выбранные жанры">
            {chips.map((chip) => (
              <ChipButton
                key={String(chip.key)}
                chip={chip}
                onRemove={onRemoveChip}
                prefix={removePrefix}
                className="pr-dock-chip"
              />
            ))}
          </div>
        )}
      </div>
      <div className="pr-dock-actions">
        {onFinish && finishLabel && (
          <button type="button" className="pr-btn pr-btn-ghost" onClick={onFinish}>{finishLabel}</button>
        )}
        <button type="button" className="pr-btn pr-btn-primary" disabled={primaryDisabled} onClick={onPrimary}>
          {primaryLabel} <ArrowRight size={15} strokeWidth={1.9} aria-hidden="true" />
        </button>
      </div>
    </footer>
  )
}

/** Базовые иконки для шагов, чтобы не дублировать разметку в Onboarding. */
export function PremiereCheckIcon() {
  return <Check size={12} strokeWidth={2.4} aria-hidden="true" />
}

export function PremiereSearchIcon() {
  return <Search size={17} strokeWidth={1.7} aria-hidden="true" />
}

export function PremiereSkipLink({ onSkip }: { onSkip: () => void }) {
  return (
    <button type="button" className="pr-top-link" onClick={onSkip}>
      Пропустить и слушать <ArrowRight size={14} strokeWidth={1.7} aria-hidden="true" />
    </button>
  )
}
