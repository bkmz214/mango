import { useEffect, useRef, useState } from 'react'
import { hubHardware, hubInstallStart, hubInstallState, type HardwareReport } from '../api'
import { setAnalysisMode } from './analysisMode'
import './FirstRunHardware.css'

const size = (mb: number) => `${(mb / 1024).toLocaleString('ru-RU', {maximumFractionDigits:1})} ГБ`

export default function FirstRunHardware({onContinue}: {onContinue:()=>void}) {
  const [hw, setHw] = useState<HardwareReport | null>()
  const [gpu, setGpu] = useState(false)
  const [running, setRunning] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    Promise.all([hubHardware(),hubInstallState()]).then(([report, state]) => {
      if (!live) return
      if (report?.recommendation?.backend === 'onnx' && report.recommendation.gpu === '' &&
          report.options.some(o => o.id === 'torch' && !o.available)) {
        complete()
        return
      }
      setHw(report); setRunning(!!state?.running)
    }).catch(() => { if (live) setHw(null) })
    return () => { live = false }
  }, [])

  const option = hw?.options.find(o => o.id === 'torch')
  const free = hw?.hardware.disk.freeGb
  const cpu = hw?.options.find(o => o.id === 'onnx')
  const model = option?.weights || option?.installed ? 0 : 2560
  const download = (option?.torchInstalled ? 0 : option?.downloadMb ?? 2730) + model
  const disk = (option?.torchInstalled ? 0 : option?.installedMb ?? 5100) + model
  const noSpace = !option?.installed && free != null && free * 1024 < disk
  const unavailable = running ? 'Установка уже идёт. Прогресс — в настройках.'
    : !option?.available ? option?.reason || (hw === undefined ? 'Проверяем видеокарту…' : 'Проверить видеокарту можно позже в настройках.')
    : noSpace ? `Недостаточно места: потребуется около ${size(disk)}.` : ''

  const completed = useRef(false)
  function complete() {
    if (completed.current) return
    completed.current = true
    onContinue()
  }

  async function proceed() {
    if (!gpu && !option?.installed) { complete(); return }
    setBusy(true)
    try {
      if (gpu && !option?.installed) {
        const result = await hubInstallStart('torch')
        if (!result.ok) throw new Error(result.error || 'Не удалось начать установку')
      } else await setAnalysisMode(gpu ? 'torch' : 'onnx')
    } catch (e) {
      setGpu(false); setBusy(false); setError(e instanceof Error ? e.message : String(e))
      return
    }
    complete()
  }

  if (hw === undefined) return <div className="first-hw" role="status">
    <h1 id="onb-title" className="onb-title">Проверяем видеокарту…</h1>
    <button className="onb-link" onClick={complete}>Продолжить на процессоре</button>
  </div>
  return <div className="first-hw">
    <h1 id="onb-title" className="onb-title">Как анализировать музыку?</h1>
    <p className="onb-sub">Это влияет на скорость подбора рекомендаций, но не на качество звука.</p>
    <div className="first-hw-options" role="group" aria-labelledby="onb-title">
      <div className="first-cpu"><span><b>Процессор{cpu?.installed === false ? '' : ' — установлен'}</b>
        <small>{cpu?.installed === false ? cpu.reason : `Модель занимает ≈ ${size(cpu?.installedMb ?? 1212)}. Скачивать ничего не нужно.`}</small></span>
      </div>
      <label><input type="checkbox" checked={gpu} disabled={busy || !!unavailable} onChange={e=>{setError('');setGpu(e.target.checked)}}/>
        <span><b>{option?.installed ? 'Использовать NVIDIA' : 'Установить ускорение NVIDIA'}</b>
          {option?.installed ? <small>Уже установлено. Изменение вступит в силу после перезапуска.</small> : <>
            <small>Скачать ≈ {size(download)}</small>
            <small>Дополнительно на диске ≈ {size(disk)}</small>
          </>}
          {unavailable && <small>{unavailable}</small>}
        </span>
      </label>
    </div>
    {free != null && <p className="onb-sub">Свободно на диске: {free} ГБ</p>}
    {(running || (gpu && !option?.installed)) && <p className="onb-sub">Можно слушать музыку во время загрузки. После установки открой «Настройки → Анализ музыки», нажми «Использовать» у видеокарты и перезапусти Mango.</p>}
    {error && <p role="alert">{error}. Ускорение можно настроить позже.</p>}
    <div className="onb-row"><button className="onb-btn onb-btn-primary" disabled={busy} onClick={proceed}>
      {busy ? 'Подождите…' : gpu && !option?.installed ? 'Скачать в фоне и продолжить' : 'Продолжить'}
    </button>
    {(busy || error) && <button className="onb-link" onClick={complete}>Пропустить</button>}</div>
  </div>
}
