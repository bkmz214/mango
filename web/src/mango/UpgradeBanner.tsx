import { useCallback, useEffect, useState } from 'react'
import { hubHardware, hubInstallStart, hubInstallState, type HardwareReport } from '../api'
import { fmtSize } from './HardwareCard'

/**
 * Плашка сверху «появилась видеокарта — можно быстрее».
 *
 * Показывается только когда отпечаток железа изменился с прошлого запуска
 * (это решает хаб через /hardware → banner). После установки или закрытия
 * человек её больше не увидит: состояние запоминается.
 */
export default function UpgradeBanner() {
  const [hw, setHw] = useState<HardwareReport | null>(null)
  const [hidden, setHidden] = useState(false)
  const [install, setInstall] = useState<{ running: boolean; error: string; needsRestart: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    // Закрытие помним в localStorage: плашка не должна возвращаться на каждый заход.
    try { if (localStorage.getItem('mango.hwBannerDismissed') === '1') setHidden(true) } catch { /* ignore */ }
    hubHardware().then(setHw).catch(() => {})
  }, [])

  useEffect(() => {
    if (!install?.running) return
    const t = setInterval(async () => {
      const st = await hubInstallState()
      if (!st) return
      setInstall(st)
      if (!st.running) clearInterval(t)
    }, 1500)
    return () => clearInterval(t)
  }, [install?.running])

  const dismiss = useCallback(() => {
    setHidden(true)
    try { localStorage.setItem('mango.hwBannerDismissed', '1') } catch { /* ignore */ }
  }, [])

  const start = useCallback(async () => {
    setBusy(true); setErr('')
    const r = await hubInstallStart('torch')
    setBusy(false)
    if (!r.ok) { setErr(r.error || 'не удалось начать установку'); return }
    setInstall({ running: true, error: '', needsRestart: false })
  }, [])

  const b = hw?.banner
  if (!b || hidden) return null

  return (
    <div className="hw-banner" role="status">
      <div className="hw-banner-main">
        <b>{b.text}</b>
        <span className="hw-banner-sub">
          {install?.running
            ? 'Скачиваю… это займёт несколько минут'
            : install?.needsRestart
              ? 'Готово — перезапусти приложение'
              : `${b.detail}. VPN не нужен.`}
        </span>
        {(err || install?.error) && <span className="hw-banner-err">{err || install?.error}</span>}
      </div>
      <div className="hw-banner-actions">
        {!install?.running && !install?.needsRestart && (
          <button className="btn" onClick={start} disabled={busy}>
            {busy ? 'Начинаю…' : `Включить (${fmtSize(b.downloadMb)})`}
          </button>
        )}
        <button className="ghost-btn" onClick={dismiss} aria-label="Скрыть">Скрыть</button>
      </div>
    </div>
  )
}
