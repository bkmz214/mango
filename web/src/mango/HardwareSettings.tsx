import { useCallback, useEffect, useState } from 'react'
import { hubHardware, hubInstallStart, hubInstallRemove, hubInstallState, type HardwareReport } from '../api'
import { fmtSize } from './HardwareCard'

/**
 * Секция настроек «Обработка звука»: что стоит сейчас, что можно доустановить,
 * сколько это весит и сколько места на диске.
 *
 * Правило то же, что в мастере: вариант показывается, только если он реально
 * возможен на этой машине. Неподходящий вариант остаётся видимым, но
 * выключенным — так человек понимает, почему «быстрее» недоступно, вместо
 * того чтобы гадать, куда делась настройка.
 */
export default function HardwareSettings() {
  const [hw, setHw] = useState<HardwareReport | null>(null)
  const [install, setInstall] = useState<{ running: boolean; error: string; needsRestart: boolean; verified?: boolean; sizeMb?: number; expectedMb?: number; phase?: string; downloadedMb?: number; tail: string[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [ok, setOk] = useState('')

  const load = useCallback(() => { hubHardware().then(setHw).catch(() => {}) }, [])
  useEffect(load, [load])

  // Опрос только пока идёт установка; по завершении — обновляем состояние,
  // чтобы «установлено» появилось без перезапуска экрана.
  useEffect(() => {
    if (!install?.running) return
    const t = setInterval(async () => {
      const st = await hubInstallState()
      if (!st) return
      setInstall(st)
      if (!st.running) { clearInterval(t); load() }
    }, 1500)
    return () => clearInterval(t)
  }, [install?.running, load])

  const start = useCallback(async (backend: 'torch') => {
    setBusy(true); setErr('')
    const r = await hubInstallStart(backend)
    setBusy(false)
    if (!r.ok) { setErr(r.error || 'не удалось начать установку'); return }
    setInstall({ running: true, error: '', needsRestart: false, tail: [] })
  }, [])

  if (!hw) return <div className="set-taste-sub">Смотрю железо…</div>

  const free = hw.hardware.disk.freeGb

  return (
    <div className="set-hw">
      <div className="set-taste-head">Обработка звука</div>
      <div className="set-taste-sub">
        {hw.hardware.cpu.split(/\s{2,}/)[0]} · {hw.hardware.cores} потоков
        {free !== null ? ` · свободно ${free} ГБ` : ''}
      </div>

      {hw.options.map((o) => {
        const canInstall = o.available && !o.installed
        return (
          <div key={o.id} className={'set-hw-opt' + (o.installed ? ' on' : '') + (o.available ? '' : ' off')}>
            <div className="set-hw-opt-head">
              <span>{o.title}</span>
              <span className="set-hw-opt-size">
                {o.installed ? `занято ${fmtSize(o.installedMb)}` : o.downloadMb ? `скачать ${fmtSize(o.downloadMb)}` : 'в поставке'}
              </span>
            </div>
            <div className="set-hw-opt-sub">{o.subtitle}</div>
            <div className="set-hw-opt-reason">{o.reason}</div>

            {canInstall && (
              install?.running
                ? <div className="set-hw-opt-progress">
                    {/* Прогресс по байтам на диске: pip процент не отдаёт, а размер
                        папки установки растёт честно. */}
                    {install.phase === 'weights' ? (
                      <span>
                        Качаю веса модели
                        {install.downloadedMb ? ` — ${(install.downloadedMb / 1024).toFixed(1)} ГБ` : ''}
                      </span>
                    ) : install.expectedMb ? (
                      <>
                        <div className="set-hw-bar">
                          <i style={{ width: Math.max(2, Math.min(99, Math.round((install.sizeMb || 0) / install.expectedMb * 100))) + '%' }} />
                        </div>
                        <span className="set-hw-pct">
                          {Math.min(99, Math.round((install.sizeMb || 0) / install.expectedMb * 100))}%
                          {' · '}{((install.sizeMb || 0) / 1024).toFixed(1)} из {(install.expectedMb / 1024).toFixed(1)} ГБ
                        </span>
                      </>
                    ) : <span>Скачиваю…</span>}
                    {install.tail.slice(-1).map((l, i) => <span key={i} className="set-hw-log">{l}</span>)}
                  </div>
                : install?.needsRestart && !install.error
                  ? <div className="set-hw-opt-done">
                      {install.verified ? 'Установлено и проверено. Перезапусти приложение.' : 'Установлено. Перезапусти приложение.'}
                    </div>
                  : <button className="btn" disabled={busy} onClick={() => start('torch')}>
                      {/* torch уже стоит, а весов нет — 2.7 ГБ заново не качаем. */}
                      {busy ? 'Начинаю…' : o.torchInstalled && o.weights === false ? 'Доскачать веса' : 'Установить'}
                    </button>
            )}
            {o.installed && (
              <div className="set-hw-opt-on">
                используется
                {/* Удаление необязательного режима: человек поставил и передумал —
                    должен уметь вернуть. Векторы и рабочий venv не трогаются. */}
                {!install?.running && (
                  <button
                    className="set-hw-remove"
                    disabled={busy}
                    onClick={async () => {
                      if (!window.confirm('Удалить быстрый режим? Освободится около 5 ГБ. Векторы и настройки останутся, разбор пойдёт через процессор.')) return
                      setBusy(true); setErr(''); setOk('')
                      const r = await hubInstallRemove()
                      setBusy(false)
                      if (!r.ok) { setErr(r.error || 'не удалось удалить'); return }
                      setOk('Удалено ' + Math.round((r.removedMb || 0) / 1024 * 10) / 10 + ' ГБ. Перезапусти приложение.')
                      load()
                    }}
                  >Удалить</button>
                )}
              </div>
            )}
          </div>
        )
      })}

      {(err || install?.error) && <div className="set-hw-err">{err || install?.error}</div>}
      {!!ok && <div className="set-hw-ok">{ok}</div>}
      <div className="set-note">
        Быстрый режим требует NVIDIA. torch (2.7 ГБ) идёт с download.pytorch.org,
        веса модели (2.5 ГБ) — с Hugging Face; если HF закрыт, задайте зеркало
        в HF_ENDPOINT.
        Ставится в отдельную папку рядом с эмбеддером: если загрузка оборвётся,
        приложение продолжит работать как раньше. Уже посчитанные векторы остаются годными.
      </div>
    </div>
  )
}
