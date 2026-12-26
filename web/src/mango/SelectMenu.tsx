import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronDown, Search } from 'lucide-react'
import './SelectMenu.css'

export type SelectOption = { value: string; label: string; hint?: string }

/**
 * Фирменный селект плеера вместо системного <select>: спокойный каркас,
 * акцент из темы, плавное раскрытие, поиск для длинных списков и клавиатура.
 */
export default function SelectMenu({ value, options, onChange, ariaLabel, placeholder = 'Выберите…', disabled = false, icon, className = '' }: {
  value: string
  options: SelectOption[]
  onChange: (value: string) => void
  ariaLabel?: string
  placeholder?: string
  disabled?: boolean
  icon?: ReactNode
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIdx, setActiveIdx] = useState(0)
  const [dropUp, setDropUp] = useState(false)
  const [alignRight, setAlignRight] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const searchable = options.length > 8

  const current = options.find((o) => o.value === value)
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return options
    return options.filter((o) => o.label.toLowerCase().includes(q) || (o.hint || '').toLowerCase().includes(q))
  }, [options, query])

  const show = () => {
    if (disabled || open) return
    const r = buttonRef.current?.getBoundingClientRect()
    if (r) {
      setDropUp(r.bottom + 286 > window.innerHeight && r.top > 300)
      setAlignRight(r.left + Math.max(r.width, 240) > window.innerWidth - 16)
    }
    setQuery('')
    const idx = options.findIndex((o) => o.value === value)
    setActiveIdx(idx >= 0 ? idx : 0)
    setOpen(true)
  }
  const close = (restoreFocus = false) => {
    setOpen(false)
    if (restoreFocus) buttonRef.current?.focus()
  }
  const pick = (opt?: SelectOption) => {
    if (!opt) return
    onChange(opt.value)
    close(true)
  }

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) close()
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  useEffect(() => {
    if (open && searchable) searchRef.current?.focus()
  }, [open, searchable])

  useEffect(() => {
    if (!open) return
    const idx = Math.min(activeIdx, Math.max(0, filtered.length - 1))
    setActiveIdx(idx)
    menuRef.current?.querySelector<HTMLElement>(`[data-idx="${idx}"]`)?.scrollIntoView?.({ block: 'nearest' })
  }, [activeIdx, filtered.length, open])

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        show()
      }
      return
    }
    if (e.key === 'Escape') { e.preventDefault(); close(true); return }
    if (e.key === 'Tab') { close(); return }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActiveIdx((i) => Math.min(filtered.length - 1, i + 1)); return }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActiveIdx((i) => Math.max(0, i - 1)); return }
    if (e.key === 'Enter') {
      if (e.target === searchRef.current || e.target === buttonRef.current) {
        e.preventDefault()
        pick(filtered[activeIdx] || filtered[0])
      }
    }
  }

  return (
    <div ref={rootRef} className={`sm-select-wrap ${className} ${open ? 'sm-open' : ''}`} onKeyDown={onKeyDown}>
      <button
        ref={buttonRef}
        type="button"
        className="sm-select-btn"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => (open ? close() : show())}
      >
        {icon && <span className="sm-select-icon" aria-hidden="true">{icon}</span>}
        <span className={`sm-select-value ${current ? '' : 'sm-placeholder'}`}>{current ? current.label : value || placeholder}</span>
        <ChevronDown className="sm-chevron" size={16} strokeWidth={1.8} aria-hidden="true" />
      </button>
      {open && (
        <div ref={menuRef} className={`sm-menu ${dropUp ? 'sm-menu-up' : ''} ${alignRight ? 'sm-menu-right' : ''}`} role="listbox" aria-label={ariaLabel}>
          {searchable && (
            <div className="sm-search">
              <Search size={14} strokeWidth={1.8} aria-hidden="true" />
              <input
                ref={searchRef}
                value={query}
                placeholder="Поиск…"
                aria-label={ariaLabel ? `${ariaLabel} — поиск` : 'Поиск по списку'}
                onChange={(e) => { setQuery(e.target.value); setActiveIdx(0) }}
              />
            </div>
          )}
          <div className="sm-options">
            {filtered.map((o, i) => (
              <button
                key={o.value}
                type="button"
                role="option"
                data-idx={i}
                aria-selected={o.value === value}
                className={`sm-option ${o.value === value ? 'sm-selected' : ''} ${i === activeIdx ? 'sm-active' : ''}`}
                onMouseEnter={() => setActiveIdx(i)}
                onClick={() => pick(o)}
              >
                <span className="sm-option-label">{o.label}</span>
                {o.hint && <span className="sm-option-hint">{o.hint}</span>}
                {o.value === value && <Check className="sm-check" size={15} strokeWidth={2.2} aria-hidden="true" />}
              </button>
            ))}
            {!filtered.length && <div className="sm-empty">Ничего не найдено</div>}
          </div>
        </div>
      )}
    </div>
  )
}
