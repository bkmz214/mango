import { useState } from 'react'
import { hubCall, nd } from '../api'
import { collectProfile } from './profileExport'
import { listProfileDownloads, scanProfileDownloads } from './profileLibrary'
import { restoreProfile } from './profileRestore'
import { pendingWebRestore } from './profileRecovery'

type Summary = {
  fingerprint: string
  appVersion: string
  createdUnix: number
  profileBytes: number
  webHistory: number
  onlineLikes: number
  playlists: number
  audioBytes: number
  audioCount: number
}

function size(bytes: number) {
  if (bytes < 1048576) return `${bytes.toLocaleString('ru-RU')} байт`
  return `${(bytes / 1048576).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} МиБ`
}

export default function ProfileBackup({ onBack }: { onBack?: () => void }) {
  const [summary, setSummary] = useState<Summary | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [backup, setBackup] = useState('')
  const native = window as unknown as { __TAURI_INTERNALS__: { invoke<T>(command: string, args?: object): Promise<T> } }

  const [includeAudio, setIncludeAudio] = useState(false)
  const [audio, setAudio] = useState<{ downloads: Awaited<ReturnType<typeof listProfileDownloads>>, audioBytes: number } | null>(null)
  async function selectAudio(checked: boolean) {
    setIncludeAudio(checked)
    setAudio(null)
    setError('')
    setSaved(false)
    setSummary(null)
    if (!checked) return
    setBusy(true)
    try {
      const downloads = await listProfileDownloads(nd)
      if (!downloads.length) return setError('Скачанной музыки не найдено. Снимите флажок, чтобы сохранить только профиль.')
      const audioBytes = await native.__TAURI_INTERNALS__.invoke<number>('measure_profile_audio', { downloads })
      if (!Number.isSafeInteger(audioBytes) || audioBytes <= 0) throw Error()
      setAudio({ downloads, audioBytes })
    } catch {
      setError('Не удалось измерить музыку. Проверьте библиотеку и выберите музыку заново.')
    } finally {
      setBusy(false)
    }
  }

  async function run(action: 'export' | 'inspect' | 'restore') {
    setBusy(true)
    setConfirm(false)
    setBackup('')
    setSummary(null)
    setError('')
    setSaved(false)
    try {
      if (action === 'restore' && summary) {
        const current = await collectProfile(localStorage, nd, () => hubCall('/profile/snapshot', '{}'))
        const [web, hub, path, grant, files] = await native.__TAURI_INTERNALS__.invoke<[
          string, string, string, string, { id: string, name: string }[]]>(
          'prepare_profile_restore', { fingerprint: summary.fingerprint, expectedHub: current.expectedHub,
            includeAudio: summary.audioCount > 0, web: JSON.stringify(current.web), hub: JSON.stringify(current.hub) })
        setBackup(path)
        let imported: Map<string, string> | undefined
        if (summary.audioCount > 0) {
          try {
            if (files.length !== summary.audioCount) throw Error()
            imported = await scanProfileDownloads(nd, files)
          } catch {
            return setError('Музыка добавлена, но сканирование не подтверждено. Профиль не заменён. Повторите восстановление после запуска Navidrome.')
          }
        }
        await restoreProfile(localStorage, current, JSON.parse(web), JSON.parse(hub), grant, hubCall, undefined, nd, imported)
        location.reload()
      } else if (action === 'export') {
        const { web, hub } = await collectProfile(localStorage, nd, () => hubCall('/profile/snapshot', '{}'))
        if (includeAudio && (!audio || JSON.stringify(await listProfileDownloads(nd)) !== JSON.stringify(audio.downloads))) {
          setAudio(null)
          return setError('Список загрузок изменился. Выберите музыку заново.')
        }
        setSaved(await native.__TAURI_INTERNALS__.invoke<boolean>('export_profile_archive', {
          web: JSON.stringify(web), hub: JSON.stringify(hub),
          ...(includeAudio ? audio : {}),
        }))
      } else {
        setSummary(await native.__TAURI_INTERNALS__.invoke<Summary | null>('inspect_profile_archive'))
      }
    } catch {
      if (action === 'restore' && pendingWebRestore(localStorage)) {
        location.reload()
        return
      }
      setError(action === 'restore' ? 'Не удалось завершить восстановление. Проверьте, что локальные лайки, плейлисты и версии песен совпадают с копией.'
        : action === 'export' ? 'Не удалось создать копию. Проверьте доступность библиотеки и выберите новое имя файла.'
        : 'Не удалось проверить копию. Выберите доступный файл .mango поддерживаемой версии.')
    } finally {
      setBusy(false)
    }
  }

  const content = <>
    {!onBack && <><label><input type="checkbox" disabled={busy} checked={includeAudio}
      onChange={event => selectAudio(event.target.checked)} /> Включить скачанную музыку</label>
    {audio && <p role="status">Файлов: {audio.downloads.length} · Музыка: {size(audio.audioBytes)}</p>}
    </>}
    <div className="set-row" style={{ flexWrap: 'wrap' }} aria-busy={busy}>
      {!onBack && <button className="btn" disabled={busy || (includeAudio && !audio)} onClick={() => run('export')}>Создать копию</button>}
      <button className={onBack ? 'onb-btn onb-btn-primary' : 'btn'} disabled={busy} onClick={() => run('inspect')}>
        {onBack ? 'Выбрать архив' : 'Проверить архив'}
      </button>
    </div>
    {!onBack && <p>В копию входят настройки, лайки, плейлисты и история. Музыка добавляется только по вашему выбору. Храните копию в личной папке.</p>}
    {busy && <p role="status">Работа с архивом…</p>}
    {saved && <p role="status">Копия сохранена и проверена.</p>}
    {error && <p role="alert">{error}</p>}
    {backup && <p style={{ overflowWrap: 'anywhere' }}>Страховочная копия: {backup}</p>}
    {summary && <div role="status" style={{ overflowWrap: 'anywhere' }}>
      <strong>Mango Music {summary.appVersion}</strong>
      <div>{new Date(summary.createdUnix * 1000).toLocaleString('ru-RU')} · {summary.profileBytes.toLocaleString('ru-RU')} байт</div>
      <div>История плеера: {summary.webHistory}</div>
      <div>Онлайн-лайки: {summary.onlineLikes}</div>
      <div>Плейлисты: {summary.playlists}</div>
      {summary.audioCount > 0 && <div>Музыка: {summary.audioCount} шт. · {size(summary.audioBytes)}</div>}
      {!confirm ? <button className="btn" onClick={() => setConfirm(true)}>Восстановить из файла</button> : <>
        {summary.audioCount > 0 && <p>Недостающие песни будут добавлены без перезаписи. Если затем восстановление профиля прервётся, добавленные песни останутся в библиотеке.</p>}
        <p>Настройки, история, лайки и данные Hub будут заменены. Сначала Mango сохранит страховочную копию. Недостающие плейлисты будут созданы, если песни найдены в библиотеке. После восстановления интерфейс перезапустится.</p>
        <div className="set-row" style={{ flexWrap: 'wrap' }}>
          <button className="btn" onClick={() => setConfirm(false)}>Отмена</button>
          <button className="btn" onClick={() => run('restore')}>Заменить профиль</button>
        </div>
      </>}
    </div>}
  </>
  if (onBack) return <>
    <h1 className="onb-title" id="onb-title">Восстановление профиля</h1>
    <p className="onb-sub">Выберите копию .mango. Сначала покажем её содержимое, не меняя профиль.</p>
    {content}
    <div className="onb-row"><button className="onb-link" disabled={busy} onClick={onBack}>К выбору способа</button></div>
  </>
  return <details className="set-fold">
    <summary>Данные и резервные копии</summary>
    {content}
  </details>
}
