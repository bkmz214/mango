import { useId, useState } from 'react'

export default function SettingHint({ label, children }: { label: string; children: string }) {
  const id = useId()
  const [open, show] = useState(false)
  return <span className="setting-hint" onMouseEnter={() => show(true)} onMouseLeave={() => show(false)}>
    {label}
    <button type="button" aria-label={`${label}: подсказка`} aria-describedby={open ? id : undefined}
      onFocus={() => show(true)} onBlur={() => show(false)} onClick={() => show(true)}
      onKeyDown={e => { if (open && e.key === 'Escape') { e.stopPropagation(); show(false) } }}>i</button>
    {open && <span id={id} role="tooltip">{children}</span>}
  </span>
}
