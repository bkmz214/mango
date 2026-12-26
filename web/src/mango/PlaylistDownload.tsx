import { useEffect, useRef, useState } from 'react'
import { Download } from 'lucide-react'
import { hubCall } from '../api'
import { controlYandex, yandexStatus } from './yandexTransfer'
import './PlaylistDownload.css'

type Job = Awaited<ReturnType<typeof yandexStatus>> & { playlistId?: string }
type Props = { playlistId: string; title: string; trackIds: string[]; onRefresh: () => void; notify: (text: string) => void }
const textOf = (error: unknown) => error instanceof Error ? error.message : String(error)

export function PlaylistDownload({ playlistId, title, trackIds, onRefresh, notify }: Props) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [job, setJob] = useState<Job | null>(null)
  const [statusError, setStatusError] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const refresh = useRef(onRefresh)
  refresh.current = onRefresh
  const notifiedForeign = useRef('')
  const announce = useRef(notify)
  announce.current = notify
  const active = job?.status === 'running' || job?.status === 'paused'
  const ownsJob = !!job?.playlistId && job.playlistId === playlistId

  useEffect(() => {
    if (busy) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      try {
        const next = await yandexStatus() as Job
        if (stopped) return
        const wasOwned = job?.playlistId === playlistId && job.status === 'running'
        if ((next.status === 'running' || next.status === 'paused') && next.playlistId !== playlistId) {
          const key = `${next.playlistId ?? ''}:${next.title}`
          if (notifiedForeign.current !== key) {
            notifiedForeign.current = key
            announce.current(`В очереди другой плейлист: ${next.title || 'без названия'}`)
          }
        } else notifiedForeign.current = ''
        setJob(next)
        setStatusError('')
        if (wasOwned && next.playlistId === playlistId && next.status === 'done') refresh.current()
        if (next.status === 'running' || next.status === 'paused') timer = setTimeout(poll, 1200)
      } catch (e) {
        if (stopped) return
        setStatusError(textOf(e))
        timer = setTimeout(poll, 2000)
      }
    }
    void poll()
    return () => { stopped = true; clearTimeout(timer) }
  }, [playlistId, job?.playlistId, job?.status, busy])

  useEffect(() => {
    const element = dialog.current
    if (!element) return
    if (open && !element.open) {
      if (element.showModal) element.showModal()
      else element.open = true
    } else if (!open && element.open) {
      if (element.close) element.close()
      else element.open = false
    }
  }, [open])

  function showForeign(next: Job) {
    if ((next.status === 'running' || next.status === 'paused') && next.playlistId !== playlistId) {
      notifiedForeign.current = `${next.playlistId ?? ''}:${next.title}`
      notify(`В очереди другой плейлист: ${next.title || 'без названия'}`)
      return true
    }
    return false
  }

  async function start() {
    setBusy(true); setError('')
    try {
      const current = await yandexStatus() as Job
      setJob(current)
      if (current.status === 'running' || current.status === 'paused') { showForeign(current); setOpen(false); return }
      const response = JSON.parse(await hubCall('/playlist-download', JSON.stringify({ playlistId, title, trackIds }))) as { jobId?: string; count?: number; error?: string }
      if (response.error) throw new Error(response.error)
      if (!response.jobId) throw new Error('Hub не подтвердил запуск загрузки')
      setOpen(false)
      const total = response.count ?? trackIds.length
      setJob({ playlistId, title, total, done: 0, skipped: 0, failed: 0, errors: [], status: 'running' })
      notify(`Загрузка началась. В очереди треков: ${total}`)
    } catch (e) { setError(textOf(e)) } finally { setBusy(false) }
  }

  async function control(action: 'pause' | 'resume' | 'cancel' | 'retry') {
    if (busy) return
    setBusy(true); setError('')
    try {
      const current = await yandexStatus() as Job
      setJob(current)
      if (showForeign(current) || current.playlistId !== playlistId) return
      if (action === 'retry') {
        if (current.status !== 'done' && current.status !== 'error') return
      } else if (current.status !== 'running' && current.status !== 'paused') return
      await controlYandex(action, playlistId)
      const updated = await yandexStatus() as Job
      setJob(updated)
      if (updated.playlistId !== playlistId) showForeign(updated)
      if (updated.status === 'done' || action === 'cancel') refresh.current()
    } catch (e) { setError(textOf(e)) } finally { setBusy(false) }
  }

  const isForeign = active && !ownsJob
  const displayed = ownsJob && (job.status === 'running' || job.status === 'paused')
  const hasFailed = ownsJob && (job.status === 'done' || job.status === 'error') && job.failed > 0
  return <div className="pl-download">
    <button className="btn pl-download-trigger" disabled={!trackIds.length || busy || active} onClick={async () => {
      setError('')
      try {
        const current = await yandexStatus() as Job
        setJob(current)
        if (showForeign(current) || current.status === 'running' || current.status === 'paused') return
        setOpen(true)
      } catch (e) { setStatusError(textOf(e)) }
    }} aria-label="Скачать всё" title={isForeign ? `Загружается «${job.title}»` : 'Скачать всё'}>
      <Download size={15} strokeWidth={1.75} /><span>Скачать всё</span>
    </button>
    {statusError && <span className="pl-download-note" role="status">{statusError}</span>}
    {!open && error && <span role="alert">{error}</span>}
    {ownsJob && !active && !hasFailed && (job.error || job.failed > 0) && <span role="status">{job.error || `Не скачано: ${job.failed}`}</span>}
    {hasFailed && (
      <div className="pl-download-errors" role="status">
        {(job.errors || []).map((e, i) => <div key={i}>{e}</div>)}
        {!job.errors?.length && <div>{job.error || `Не скачано: ${job.failed}`}</div>}
        <button className="btn" disabled={busy} onClick={() => void control('retry')}>Повторить</button>
      </div>
    )}
    {displayed && <section className="pl-download-progress" aria-label={`Загрузка ${title}`}>
      <strong>{job.title}</strong>
      <progress aria-label="Скачано треков" value={job.done} max={job.total || 1} />
      <span>{job.done} / {job.total} · Пропущено: {job.skipped} · Ошибок: {job.failed}</span>
      {job.error && <span role="alert">{job.error}</span>}
      <div className="pl-download-controls">
        {job.status === 'running' && <button className="btn" disabled={busy} onClick={() => void control('pause')}>Пауза</button>}
        {job.status === 'paused' && <button className="btn" disabled={busy} onClick={() => void control('resume')}>Продолжить</button>}
        <button className="btn" disabled={busy} onClick={() => void control('cancel')}>Отменить</button>
      </div>
    </section>}
    {open && <dialog ref={dialog} aria-labelledby="playlist-download-title" onKeyDown={e => e.stopPropagation()} onCancel={e => { e.preventDefault(); if (!busy) setOpen(false) }}>
      <form onSubmit={e => { e.preventDefault(); if (!busy && trackIds.length) void start() }}>
        <h2 id="playlist-download-title">Скачать плейлист?</h2>
        <p>«{title}» · Треков: {trackIds.length}</p>
        {error && <div role="alert">{error}</div>}
        <div className="pl-download-controls">
          <button type="button" className="btn" disabled={busy} onClick={() => setOpen(false)}>Отмена</button>
          <button className="btn btn-primary" disabled={busy || !trackIds.length}>{busy ? 'Запускаем…' : 'Скачать'}</button>
        </div>
      </form>
    </dialog>}
  </div>
}
