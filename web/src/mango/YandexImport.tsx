import { useEffect, useRef, useState } from 'react'
import { controlYandex, previewYandex, transferYandex, yandexStatus } from './yandexTransfer'
import './YandexImport.css'

type Preview = Awaited<ReturnType<typeof previewYandex>>
type Job = Awaited<ReturnType<typeof yandexStatus>>
type Mode = 'online' | 'download'
const modeKey = 'mango.yandex.import.mode'
const labels = { idle: '', running: 'Загрузка', paused: 'На паузе', done: 'Загрузка завершена', error: 'Ошибка загрузки' }
const message = (e: unknown) => e instanceof Error ? e.message : String(e)

function savedMode(): Mode | null {
  try {
    const value = localStorage.getItem(modeKey)
    return value === 'online' || value === 'download' ? value : null
  } catch { return null }
}

export function YandexImport({ onRefresh, notify }: { onRefresh: () => void; notify: (text: string) => void }) {
  const [link, setLink] = useState('')
  const [song, setSong] = useState('')
  const [saved, setSaved] = useState(savedMode)
  const [preview, setPreview] = useState<Preview | null>(null)
  const kind = preview?.kind ?? 'playlist'
  const [mode, setMode] = useState<Mode>('online')
  const [remember, setRemember] = useState(false)
  const [copy, setCopy] = useState(false)
  const [amount, setAmount] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [job, setJob] = useState<Job | null>(null)
  const [statusError, setStatusError] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const refresh = useRef(onRefresh)
  refresh.current = onRefresh
  const active = job?.status === 'running' || job?.status === 'paused'
  const total = (preview?.count ?? 0) + (preview?.missing?.length ?? 0)
  const max = total
  const valid = mode === 'online' || (/^\d+$/.test(amount) && Number(amount) >= 1 && Number(amount) <= max)

  useEffect(() => {
    if (busy) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    async function update() {
      try {
        const next = await yandexStatus()
        if (stopped) return
        setStatusError('')
        setJob(next)
        if (active && next.status === 'done') refresh.current()
        if (next.status !== 'running') return
      } catch (e) {
        if (stopped) return
        setStatusError(message(e))
      }
      timer = setTimeout(update, 1500)
    }
    void update()
    return () => { stopped = true; clearTimeout(timer) }
  }, [busy, active])

  useEffect(() => {
    if (preview && dialog.current && !dialog.current.open) {
      if (dialog.current.showModal) dialog.current.showModal()
      else dialog.current.open = true
    }
  }, [preview])

  function save(value: Mode | null) {
    try {
      if (value) localStorage.setItem(modeKey, value)
      else localStorage.removeItem(modeKey)
      setSaved(value)
    } catch { notify('Не удалось сохранить настройку импорта') }
  }

  async function run(action: () => Promise<void>) {
    if (busy) return
    setBusy(true); setError('')
    try { await action() } catch (e) { setError(message(e)) } finally { setBusy(false) }
  }

  async function start(list: Preview, choice: Mode, duplicate: boolean, persist: boolean) {
    const kind = list.kind ?? 'playlist'
    const added = choice === 'download' ? await transferYandex(link.trim(), list, choice, duplicate, Number(amount))
      : await transferYandex((kind === 'song' ? song : link).trim(), list, choice, duplicate)
    if (kind === 'playlist') save(persist ? choice : null)
    setPreview(null); if (kind === 'song') setSong(''); else setLink('')
    const missed = (list.omitted ?? 0) + (list.missing?.length ?? 0)
    const repeated = list.count - (added ?? list.count)
    if (kind === 'song') notify(added === 0 ? 'Песня уже есть в Mango' : 'Песня добавлена в Mango')
    else if (missed || repeated) notify(`Добавлено: ${added ?? list.count} · Пропущено: ${missed} · Уже в списке: ${repeated}${choice === 'download' ? ' · Загрузка началась' : ''}`)
    else notify(choice === 'download' ? 'Плейлист добавлен, загрузка началась' : 'Плейлист добавлен в Mango')
    onRefresh()
  }

  async function inspect(type: 'playlist'|'song') {
    const list = type === 'song' ? await previewYandex(song.trim(), false, 'song') : await previewYandex(link.trim())
    if (!list.count) throw new Error('В плейлисте нет доступных треков')
    if (type === 'playlist' && saved === 'online' && !list.existingId && !list.missing?.length && !list.omitted) return start(list, saved, false, true)
    setMode(type === 'song' ? 'online' : saved ?? 'online'); setRemember(type === 'playlist' && !!saved); setCopy(false)
    setAmount(String(list.count + (list.missing?.length ?? 0))); setPreview(list)
  }

  function close() {
    if (!busy) { setPreview(null); setError('') }
  }

  return <div className="ym-transfer">
    <form className="ym-row" onSubmit={e => {
      e.preventDefault()
      if (link.trim() && !active && !preview) void run(() => inspect('playlist'))
    }}>
      <input className="field" aria-label="Ссылка на плейлист Яндекс Музыки" value={link} disabled={busy || !!preview}
        placeholder="https://music.yandex.ru/users/.../playlists/1001" onChange={e => setLink(e.target.value)} />
      <button className="btn btn-primary" disabled={busy || active || !!preview || !link.trim()}>Импортировать</button>
    </form>
    <form className="ym-row" onSubmit={e => { e.preventDefault(); if (song.trim() && !preview) void run(() => inspect('song')) }}>
      <input className="field" aria-label="Ссылка на песню Яндекс Музыки" value={song} disabled={busy || !!preview}
        placeholder="https://music.yandex.ru/album/…/track/…" onChange={e => setSong(e.target.value)} />
      <button className="btn btn-primary" disabled={busy || !!preview || !song.trim()}>Проверить песню</button>
    </form>
    {saved && <div className="ym-row ym-caption">Режим: {saved === 'online' ? 'онлайн' : 'добавить и скачать'}
      <button disabled={busy} onClick={() => save(null)}>Сбросить выбор</button></div>}
    {!preview && error && <div role="alert">{error}</div>}
    {statusError && <div role="status">Не удалось проверить загрузку: {statusError}</div>}
    {job && job.status !== 'idle' && <section className="ym-progress">
      <strong>{labels[job.status]} · {job.title}</strong>
      <progress aria-label="Обработано треков" value={job.done} max={job.total || 1} />
      <div className="ym-caption">Обработано: {job.done} / {job.total} · Загружено: {Math.max(0, job.done - job.skipped - job.failed)} · Пропущено: {job.skipped} · Ошибок: {job.failed}</div>
      {job.error && <div role="alert">{job.error}</div>}
      {job.errors.length > 0 && <details><summary>Не удалось скачать</summary>
        {job.errors.map((text, i) => <div key={i}>{text}</div>)}</details>}
      <div className="ym-row">
        {active && <>
          <button className="btn" disabled={busy} onClick={() => run(() => controlYandex(job.status === 'paused' ? 'resume' : 'pause'))}>{job.status === 'paused' ? 'Продолжить' : 'Пауза'}</button>
          <button className="btn" disabled={busy} onClick={() => run(() => controlYandex('cancel'))}>Отменить</button>
        </>}
        {!active && (job.failed > 0 || job.status === 'error') && <button className="btn" disabled={busy} onClick={() => run(() => controlYandex('retry'))}>Повторить ошибки</button>}
      </div>
    </section>}
    {preview && <dialog ref={dialog} aria-labelledby="ym-question" onCancel={e => { e.preventDefault(); close() }} onKeyDown={e => e.stopPropagation()}>
      <form onSubmit={e => {
        e.preventDefault()
        if (valid && !active) void run(() => start(preview, mode, copy, remember))
      }}>
        <h2 id="ym-question">{kind === 'song' ? 'Добавить песню?' : 'Как перенести плейлист?'}</h2>
        <p className="ym-caption">{kind === 'song' ? `${preview.tracks[0]?.artist} — ${preview.tracks[0]?.title}` : `${preview.title} · Треков: ${(total + (preview.omitted ?? 0)).toLocaleString('ru-RU')}`}</p>
        {!!preview.omitted && <div role="status">Яндекс не вернул {preview.omitted} треков. К переносу: {preview.count}.</div>}
        {!!preview.missing?.length && <div role="status">
          <div style={{maxHeight:80,overflowY:'auto'}}>Без данных: {preview.missing.length} · {preview.missing.map(n => `№${n}`).join(', ')}</div>
          <small>К переносу: {preview.count}. Пропуски не заменятся следующими треками.</small>
        </div>}
        <fieldset disabled={busy}>
          <label className="ym-choice"><input type="radio" name="ym-mode" checked={mode === 'online'} onChange={() => setMode('online')} />
            <span>Добавить в Mango<small>Слушать онлайн без скачивания файлов</small></span></label>
          {kind === 'playlist' && <label className="ym-choice"><input type="radio" name="ym-mode" checked={mode === 'download'} onChange={() => setMode('download')} />
            <span>Добавить и скачать<small>Весь плейлист будет доступен онлайн. Скачайте первые треки для прослушивания без сети.</small></span></label>}
          {mode === 'download' && <div>
            <label className="ym-row">Сколько первых треков скачать?
              <input className="field" type="number" inputMode="numeric" required min={1} max={max} step={1} value={amount}
                aria-invalid={!valid} aria-describedby="ym-limit" onChange={e => setAmount(e.target.value)} />
            </label>
            <div className="ym-row ym-caption">
              <small id="ym-limit" aria-live="polite">{Number(amount) > max
                ? `В плейлисте только ${max}. Укажите число от 1 до ${max}.`
                : `Введите целое число от 1 до ${max}`}</small>
              {Number(amount) !== max && <button type="button" onClick={() => setAmount(String(max))}>
                {`Все ${max}`}</button>}
            </div>
          </div>}
          {kind === 'playlist' && preview.existingId && <fieldset><legend>Этот плейлист уже есть в Mango</legend>
            <label><input type="radio" name="ym-repeat" checked={!copy} onChange={() => setCopy(false)} /> Обновить плейлист</label>
            <label><input type="radio" name="ym-repeat" checked={copy} onChange={() => setCopy(true)} /> Создать копию</label>
          </fieldset>}
          {kind === 'playlist' && <label><input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} /> Запомнить мой выбор</label>}
        </fieldset>
        {error && <div role="alert">{error}</div>}
        <div className="ym-row"><button type="button" className="btn" disabled={busy} onClick={close}>Отмена</button>
          <button className="btn btn-primary" disabled={!valid || active || busy}>{busy ? 'Добавляем…' : 'Импортировать'}</button></div>
      </form>
    </dialog>}
  </div>
}
