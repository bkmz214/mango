import { useCallback, useEffect, useState } from 'react'
import { hubInstallStart, hubInstallState, type HardwareReport } from '../api'

/**
 * Карточка «что за машина и что она потянет» для мастера первого запуска.
 *
 * Правило показа: про быстрый режим говорим ТОЛЬКО если на машине есть карта,
 * которая его потянет. На встроенной графике предложение «поставь torch» —
 * это обещание, которое нельзя выполнить, поэтому там его просто нет.
 *
 * Все числа — оценка по замерам на i5-13400F и RTX 5070, поэтому подписаны
 * как «примерно». Установка не запускается сама: только по нажатию.
 */
/** Минуты по-человечески: «~13 мин», «~1 ч 40 мин». */
function fmtMin(min: number): string {
  if (min < 1) return 'меньше минуты'
  if (min < 60) return '~' + Math.round(min) + ' мин'
  const h = Math.floor(min / 60)
  const m = Math.round(min % 60)
  return '~' + h + ' ч' + (m ? ' ' + m + ' мин' : '')
}

export default function HardwareCard({ hw }: { hw: HardwareReport }) {
  const { hardware, recommendation, options } = hw
  const gpu = hardware.gpus[0]
  const torch = options.find((o) => o.id === 'torch')
  // Показываем блок установки только когда есть подходящая карта и режима нет.
  const offer = Boolean(torch && torch.available && !torch.installed)

  const [install, setInstall] = useState<{ running: boolean; error: string; done: boolean; needsRestart: boolean; tail: string[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  // Пока идёт скачивание — опрашиваем прогресс. Останавливаемся, как только
  // процесс закончился: иначе таймер живёт до конца сессии.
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

  const start = useCallback(async () => {
    setBusy(true)
    setErr('')
    const r = await hubInstallStart('torch')
    setBusy(false)
    if (!r.ok) { setErr(r.error || 'не удалось начать установку'); return }
    setInstall({ running: true, error: '', done: false, needsRestart: false, tail: [] })
  }, [])

  const backendLabel = recommendation.backend === 'torch'
    ? 'Видеокарта, полный разбор трека'
    : recommendation.backend === 'onnx'
      ? 'Процессор, ускоренный режим'
      : 'Эмбеддинг недоступен'

  return (
    <div className="setup-hw">
      <div className="setup-hw-head">
        <span className="setup-hw-label">Твоё железо</span>
        <span className={'setup-hw-badge' + (recommendation.backend === 'none' ? ' bad' : '')}>
          {backendLabel}
        </span>
      </div>

      <div className="setup-hw-specs">
        <span title={hardware.cpu}>{shortCpu(hardware.cpu)}</span>
        <span>{hardware.cores} потоков</span>
        <span>{hardware.ramGb} ГБ памяти</span>
        {gpu
          ? <span>{gpu.name.replace(/^NVIDIA\s+/i, '')} · {Math.round(gpu.vramMb / 1024)} ГБ</span>
          : <span>без видеокарты</span>}
      </div>

      <div className="setup-hw-why">{recommendation.why}</div>

      {recommendation.backend !== 'none' && (
        <div className="setup-hw-eta">
          {/* Сначала первый проход: он делает приложение рабочим. Полный каталог
              добирается в фоне, и пугать человека двухчасовой цифрой незачем. */}
          {recommendation.firstPassTracks && recommendation.firstPassSec ? (
            <>
              <div>
                <b>{recommendation.firstPassTracks}</b> треков —{' '}
                {fmtMin(recommendation.firstPassSec / 60)}, и волна уже работает
              </div>
              <div className="setup-hw-dim">
                Полный каталог ({recommendation.seedTracks} треков) доберётся в фоне
              </div>
            </>
          ) : (
            <div>
              <b>{recommendation.seedTracks}</b> треков в каталог —{' '}
              {recommendation.eta.split(', ')[0].replace(/^каталог \d+ треков ≈ /, '')}
            </div>
          )}
          <div className="setup-hw-dim">
            Свои файлы: {recommendation.clips === 0
              ? 'разбираются целиком'
              : `первые ${recommendation.clips * 10} секунд каждого`}
            {' · '}
            {recommendation.threads} потоков на расчёт
          </div>
          <div className="setup-hw-dim">
            Всё считается в фоне: слушать можно сразу, векторы догоняются по ходу.
          </div>
        </div>
      )}

      {offer && torch && (
        <div className="setup-hw-offer">
          <div className="setup-hw-offer-head">
            <b>Можно быстрее</b>
            <span className="setup-hw-dim">{fmtSize(torch.downloadMb)} скачать</span>
          </div>
          <div className="setup-hw-dim">
            {torch.reason}. Анализ станет в разы быстрее, но займёт {fmtSize(torch.installedMb)} на диске.
          </div>

          {install?.running ? (
            <div className="setup-hw-progress">
              <div className="setup-hw-dim">Скачиваю… {torch.downloadMb > 0 ? 'это займёт несколько минут' : ''}</div>
              {install.tail.slice(-2).map((line, i) => (
                <div key={i} className="setup-hw-log">{line}</div>
              ))}
            </div>
          ) : install?.needsRestart ? (
            <div className="setup-hw-done">
              Готово. Перезапусти приложение — быстрый режим включится сам.
            </div>
          ) : (
            <button className="setup-hw-btn" onClick={start} disabled={busy}>
              {busy ? 'Начинаю…' : 'Установить быстрый режим'}
            </button>
          )}

          {(err || install?.error) && <div className="setup-hw-err">{err || install?.error}</div>}
          <div className="setup-hw-dim">VPN не нужен: файлы качаются с download.pytorch.org.</div>
        </div>
      )}
    </div>
  )
}

/** «2730» → «2.7 ГБ». */
export function fmtSize(mb: number): string {
  if (!mb) return '0 МБ'
  if (mb < 1024) return `${Math.round(mb)} МБ`
  return `${Math.round((mb / 1024) * 10) / 10} ГБ`
}

/** «13th Gen Intel(R) Core(TM) i5-13400F» → «Intel i5-13400F». */
function shortCpu(cpu: string): string {
  return cpu
    .replace(/\d+(st|nd|rd|th)\s+Gen\s+/i, '')
    .replace(/\(R\)|\(TM\)|CPU|Core/gi, '')
    .replace(/\s+/g, ' ')
    .trim() || 'процессор'
}
