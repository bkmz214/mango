import { useCallback, useEffect, useState } from 'react'
import { hubHardware, hubInstallStart, hubInstallRemove, hubInstallState, type HardwareReport } from '../api'
import { fmtSize } from './HardwareCard'
import SettingHint from './SettingHint'
import { getAnalysisMode, setAnalysisMode } from './analysisMode'
import './hardware.css'

// Панель размонтируется при закрытии, а выбор применяется при следующем запуске.
let pendingMode: 'onnx' | 'torch' | null = null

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
  const [removeWeights, setRemoveWeights] = useState(false)
  const [active, setActive] = useState<'onnx' | 'torch' | null>(null)
  const [pending, showPending] = useState<'onnx' | 'torch' | null>(pendingMode)
  function setPending(mode: 'onnx' | 'torch' | null) {
    pendingMode = mode
    showPending(mode)
  }

  const load = useCallback(() => {
    hubHardware().then(setHw).catch(() => {})
    getAnalysisMode().then(setActive)
  }, [])
  useEffect(load, [load])
  useEffect(() => {
    let live = true
    void hubInstallState().then(state => {
      if (live && (state?.running || state?.error)) setInstall(previous => previous ?? state)
    })
    return () => { live = false }
  }, [])
  async function choose(mode: 'onnx' | 'torch') {
    setBusy(true); setErr(''); setOk('')
    try {
      await setAnalysisMode(mode)
      setPending(mode === active ? null : mode)
    } catch (error) { setErr(String(error)) }
    finally { setBusy(false) }
  }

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
  const {gpuMb, weightsMb} = hw.cleanup ?? {gpuMb:0,weightsMb:0}
  const removeModel = weightsMb > 0 && removeWeights
  const reclaim = gpuMb + (removeModel ? weightsMb : 0)
  const canRemove = (gpuMb > 0 || weightsMb > 0) && !install?.running

  return (
    <div className="set-hw">
      <div className="set-taste-head"><SettingHint label="Анализ музыки">Режим влияет на скорость анализа треков для рекомендаций. Качество звучания не меняется.</SettingHint></div>

      {hw.options.map((o) => {
        const gpu = o.id === 'torch'
        const canInstall = gpu && o.available && !o.installed
        const current = active === o.id && o.installed
        const canChoose = o.installed && o.available && (pending ? pending !== o.id : !current)
        return (
          <div key={o.id} className={'set-hw-opt' + (current ? ' on' : '') + (o.available ? '' : ' off')}>
            <div className="set-hw-opt-head">
              <span>{gpu ? 'Видеокарта NVIDIA' : o.title}</span>
              <span className="set-hw-opt-size">
                {current ? 'Используется' : o.installed ? 'Установлено' : canInstall ? (o.torchInstalled && !o.weights ? 'скачать 2,5 ГБ' : `скачать ${fmtSize(o.downloadMb)}`) : 'Недоступно'}
              </span>
            </div>
            <div className="set-hw-opt-sub">{gpu ? 'Ускоренный анализ на NVIDIA' : 'Стандартный режим'}</div>
            {(!o.available || (!gpu && !o.installed)) && <div className="set-hw-opt-reason">{o.reason}</div>}
            {pending === o.id && <div className="set-hw-opt-on">Включится после перезапуска</div>}

            {canInstall && (
              install?.running
                ? <div className="set-hw-opt-progress">
                    {/* Прогресс по байтам на диске: pip процент не отдаёт, а размер
                        папки установки растёт честно. */}
                    {install.phase === 'weights' ? (
                      <span>
                        Загружаю модель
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
                    ) : <span role="status">Скачиваю…</span>}
                  </div>
                : install?.needsRestart && !install.error
                  ? <div className="set-hw-opt-done">
                      {install.verified ? 'Установлено и проверено. Перезапусти приложение.' : 'Установлено. Перезапусти приложение.'}
                    </div>
                  : <button className="btn" disabled={busy} onClick={() => start('torch')}>
                      {/* torch уже стоит, а весов нет — 2.7 ГБ заново не качаем. */}
                      {busy ? 'Подождите…' : install?.error ? 'Повторить' : o.torchInstalled && o.weights === false ? 'Продолжить установку' : 'Установить'}
                    </button>
            )}
            {gpu && install?.error && <div className="set-hw-failure">
              <div className="set-hw-err" role="alert">Не удалось установить модуль NVIDIA</div>
              <details className="set-note">
                <summary>Подробности ошибки</summary>
                <pre className="set-hw-log">{[install.error, ...install.tail].join('\n')}</pre>
              </details>
            </div>}
            {(canChoose || (gpu && canRemove)) && (
              <div className="set-hw-opt-on">
                {canChoose && <button className="btn" disabled={busy || install?.running} onClick={() => choose(o.id)}>{current ? 'Отменить выбор' : 'Использовать'}</button>}
                {gpu && canRemove && <div style={{display:'grid',gap:8,justifyItems:'start'}}>
                  {weightsMb > 0 && <label>
                    <input type="checkbox" checked={removeModel} disabled={busy} onChange={e=>setRemoveWeights(e.target.checked)}/> {gpuMb ? 'Также удалить модель ИИ MuQ' : 'Удалить модель ИИ MuQ'} ({fmtSize(weightsMb)})
                  </label>}
                  <span>Освободится примерно {fmtSize(reclaim)}</span>
                  <button
                    className="set-hw-remove"
                    disabled={busy || !reclaim || active !== 'onnx' || !hw.options.some(item => item.id === 'onnx' && item.installed)}
                    onClick={async () => {
                      const what = gpuMb ? (removeModel ? 'ускорение NVIDIA и модель MuQ' : 'ускорение NVIDIA') : 'модель MuQ'
                      if (!window.confirm(`Удалить ${what} (около ${fmtSize(reclaim)})? Музыка и результаты анализа сохранятся.`)) return
                      setBusy(true); setErr(''); setOk('')
                      try { await setAnalysisMode('onnx') } catch (error) { setBusy(false); setErr(String(error)); return }
                      setPending(active === 'onnx' ? null : 'onnx')
                      const r = await hubInstallRemove(removeModel)
                      setBusy(false)
                      if (!r.ok) { setErr(r.error || 'не удалось удалить'); load(); return }
                      setInstall(null); setRemoveWeights(false)
                      setOk(`Удалено ${fmtSize(r.removedMb ?? 0)}. Перезапусти приложение.`)
                      load()
                    }}
                  >Удалить</button>
                </div>}
                {gpu && current && <span className="set-hw-opt-reason">Для удаления выберите процессор и перезапустите приложение.</span>}
              </div>
            )}
          </div>
        )
      })}

      {err && <div className="set-hw-err" role="alert">{err}</div>}
      {!!ok && <div className="set-hw-ok">{ok}</div>}
      <details className="set-note"><summary>Подробнее</summary>
        <p>{hw.hardware.cpu} · {hw.hardware.cores} потоков{free !== null ? ` · свободно ${free} ГБ` : ''}</p>
        {hw.options.map(o => <p key={o.id}>{o.title}: {o.reason}</p>)}
        Быстрый режим требует NVIDIA. torch (2.7 ГБ) идёт с download.pytorch.org,
        веса модели (2.5 ГБ) — с Hugging Face; если HF закрыт, задайте зеркало
        в HF_ENDPOINT.
        Ставится в отдельную папку рядом с эмбеддером: если загрузка оборвётся,
        приложение продолжит работать как раньше. Уже посчитанные векторы остаются годными.
      </details>
    </div>
  )
}
