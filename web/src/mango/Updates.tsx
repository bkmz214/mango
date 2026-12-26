import { useEffect, useState, useSyncExternalStore } from 'react'
import { hubCall, nd } from '../api'
import { collectProfile, collectUpdateProfile } from './profileExport'

type Progress = { offerId: string, stage: 'rollback' | 'update' | 'snapshot', bytes: number, total?: number }

type Build = { version: string, platform: string, arch: string, updatesEnabled?: boolean,
  rollback?: { version: string, size: number } | null }
type Update = { status: 'available', offerId: string, version: string, notes: string, size: number | null }
  | { status: 'current' | 'disabled' | 'checking' | 'error' | 'unsigned' }

function invoke<T>(command: string, ...args: [Record<string, string | boolean>?]): Promise<T> {
  const native = window as unknown as { __TAURI_INTERNALS__: { invoke(command: string, args?: Record<string, string | boolean>): Promise<T> } }
  return native.__TAURI_INTERNALS__.invoke(command, ...args)
}

const readProfile = () => collectProfile(localStorage, nd, () => hubCall('/profile/snapshot', '{}'))

export async function confirmHealthyUpdate(read = readProfile) {
  try {
    const build = await invoke<Build>('installed_build')
    if (!build.rollback) return
    await read()
    await invoke<void>('confirm_mango_update')
  } catch { /* Keep the rollback package until a healthy launch. */ }
}

export async function prepareUpdate(offerId: string, version: string,
  collect = () => collectUpdateProfile(localStorage, nd, () => hubCall('/profile/snapshot', '{}')), saveRollback = true) {
  await invoke<void>('prepare_mango_update', { offerId, version, saveRollback })
  try {
    // A profile change during the consistency check invalidates only that read.
    const { web, hub } = await collect().catch(() => collect())
    await invoke<void>('snapshot_mango_update', { offerId, web: JSON.stringify(web), hub: JSON.stringify(hub) })
    await invoke<void>('install_mango_update', { offerId })
  } catch (error) {
    await invoke<void>('discard_mango_update', { offerId }).catch(() => {})
    throw error
  }
}

// A download belongs to the WebView, not to the settings dialog that started it.
function createSession() {
  let state = { update: null as Update | null, installing: false, installError: '',
    saveRollback: true, rollbackFailed: false, progress: null as Progress | null, origin: 'settings' as 'startup' | 'settings', lastCheck: 0 }
  const listeners = new Set<() => void>()
  return {
    read: () => state,
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn) } },
    patch(change: Partial<typeof state>) {
      state = { ...state, ...change }
      listeners.forEach(fn => fn())
    },
  }
}
const sessions = new WeakMap<object, ReturnType<typeof createSession>>()
function updateSession() {
  const host = (window as Window & { __TAURI_INTERNALS__?: object }).__TAURI_INTERNALS__ ?? window
  let session = sessions.get(host)
  if (!session) { session = createSession(); sessions.set(host, session) }
  return session
}

function readDismissedVersion() {
  try { return localStorage.getItem('mango.updateDismissed') } catch { return null }
}

export default function Updates({ startup = false, hidden = false }: { startup?: boolean; hidden?: boolean }) {
  const [build, setBuild] = useState<Build | null>(null)
  const [failed, setFailed] = useState(false)
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(null)
  const session = updateSession()
  const { update, installing, installError, saveRollback, rollbackFailed, progress, origin } = useSyncExternalStore(session.subscribe, session.read)
  const [expanded, setExpanded] = useState(!startup)
  const setInstalling = (value: boolean) => session.patch({ installing: value })
  const setSaveRollback = (value: boolean) => session.patch({ saveRollback: value })
  const percent = progress?.total ? Math.min(100, Math.floor(100 * progress.bytes / progress.total)) : undefined
  const [action, setAction] = useState<'rollback' | 'delete' | null>(null)
  const [actionError, setActionError] = useState(false)
  async function manageRollback() {
    if (!action || installing) return
    setInstalling(true)
    setActionError(false)
    try {
      if (action === 'rollback') await invoke<void>('rollback_mango_update')
      else {
        await invoke<void>('remove_mango_rollback')
        setAction(null)
        await load()
      }
    } catch { setActionError(true) }
    finally { setInstalling(false) }
  }
  async function install(rollback: boolean) {
    if (session.read().installing || update?.status !== 'available' || session.read().update !== update || !update.offerId) return
    session.patch({ installing: true, installError: '', saveRollback: rollback, rollbackFailed: false, progress: null, origin: startup ? 'startup' : 'settings' })
    const events = (window as unknown as { __TAURI__?: { event?: {
      listen(name: string, cb: (e: {payload: Progress}) => void): Promise<() => void>
    } } }).__TAURI__?.event
    const off = events?.listen('mango-progress', ({ payload }) => {
      if (payload.offerId === update.offerId && session.read().installing) session.patch({ progress: payload })
    }).catch(() => undefined)
    try {
      const readUpdateProfile = async () => {
        try {
          return await collectUpdateProfile(localStorage, nd, () => hubCall('/profile/snapshot', '{}'))
        } catch (cause) {
          throw new Error('profile_read_failed', { cause })
        }
      }
      await prepareUpdate(update.offerId, update.version, readUpdateProfile, rollback)
    } catch (error) {
      const rollbackFailed = rollback && (error === 'rollback_unavailable' || error === 'rollback_no_space')
      const installError = error === 'invalid_signature' ? 'Не удалось подтвердить подпись. Установка заблокирована.'
        : error instanceof Error && error.message === 'profile_read_failed' ? 'Не удалось прочитать профиль для резервной копии. Установка остановлена.'
        : error === 'rollback_no_space' ? 'Недостаточно места для сохранения предыдущей версии.'
        : error === 'download_failed' ? 'Не удалось скачать обновление. Проверьте подключение к интернету.'
        : error === 'invalid_installation' ? 'Обновление доступно только для установленного приложения.'
        : error === 'invalid_release' ? 'Файл обновления повреждён. Установка заблокирована.'
        : error === 'release_changed' ? 'Версия изменилась. Проверьте обновления ещё раз.'
        : error === 'busy' ? 'Другая операция обновления ещё выполняется.'
        : error === 'install_failed' ? 'Не удалось запустить установщик. Проверьте обновления ещё раз.'
        : error === 'no_space' ? 'Недостаточно места для безопасного обновления.'
        : error === 'rollback_unavailable' ? 'Не удалось сохранить предыдущую версию. Обновление остановлено.'
        : error === 'snapshot_failed' ? 'Не удалось сохранить копию профиля. Обновление остановлено.'
        : 'Не удалось обновить Mango Music. Проверьте обновления ещё раз.'
      session.patch({ installing: false, installError, rollbackFailed })
    } finally {
      void off?.then(stop => stop?.()).catch(() => {})
    }
  }
  useEffect(() => {
    if (!startup) return
    let active = true
    let pending = false
    async function onOnline() {
      if (!active || pending || session.read().installing || session.read().update || navigator.onLine === false) return
      const now = Date.now()
      if (session.read().lastCheck > 0 && now - session.read().lastCheck < 86_400_000) return
      pending = true
      try {
        const result = await invoke<Update>('check_mango_update')
        session.patch({ lastCheck: now })
        if (!active || result.status === 'disabled') return
        if (result.status === 'available' && result.version !== readDismissedVersion() && !session.read().update && !session.read().installing) session.patch({ update: result, origin: 'startup' })
        window.removeEventListener('online', onOnline)
      } catch {
        // Network failures stay silent and can retry on reconnect.
      } finally { pending = false }
    }
    // Check local services independently of network availability and daily update checks.
    const healthTimer = window.setTimeout(() => void confirmHealthyUpdate(), 30_000)
    window.addEventListener('online', onOnline)
    queueMicrotask(() => void onOnline())
    return () => {
      active = false
      window.clearTimeout(healthTimer)
      window.removeEventListener('online', onOnline)
    }
  }, [startup])
  async function check() {
    if (session.read().installing || session.read().update?.status === 'checking') return
    session.patch({ update: { status: 'checking' }, installError: '', saveRollback: true, rollbackFailed: false, progress: null, origin: startup ? 'startup' : 'settings' })
    try {
      session.patch({ update: await invoke<Update>('check_mango_update') })
    } catch (error) {
      session.patch({ update: { status: error === 'missing_signature' ? 'unsigned' : 'error' } })
    }
  }
  async function load() {
    setFailed(false)
    try {
      const info = await invoke<Build>('installed_build')
      if (!info.version || !info.platform || !info.arch) throw Error()
      setBuild(info)
    } catch {
      setFailed(true)
    }
  }
  const notice = update?.status === 'available' && <div className="set-update-notice" role="status">
    <p>Доступна версия {update.version}{update.size && update.size > 0 ? ` · ${Math.ceil(update.size / 1048576)} МБ` : ''}</p>
    {!expanded ? <button type="button" className="btn btn-primary" onClick={() => setExpanded(true)}>Перейти к обновлению</button> : <>
    <p style={{ whiteSpace: 'pre-wrap' }}>{update.notes}</p>
    {installError ? <>
      <p role="alert">{installError}</p>
      {rollbackFailed ? <>
        <button type="button" onClick={() => install(true)}>Повторить</button>
        <button type="button" onClick={() => install(false)}>Продолжить без отката</button>
      </> : <button type="button" onClick={check}>Проверить снова</button>}
    </> : update.offerId && <>
      <p>Перед установкой Mango сохранит копию профиля и закроется.</p>
      <label><input type="checkbox" checked={saveRollback} disabled={installing} onChange={e => setSaveRollback(e.target.checked)} /> Сохранить предыдущую версию для отката (≈ 1,3 ГБ)</label>
      {installing && <div>
        <span>{progress?.stage === 'snapshot' ? 'Сохраняем профиль' : progress?.stage === 'update' && percent === 100 ? 'Проверяем подпись обновления' : progress?.stage === 'update' || !saveRollback ? 'Загружаем обновление' : 'Готовим версию для отката'}{percent !== undefined && percent < 100 ? ` · ${percent}%` : !progress?.total && progress?.bytes ? ` · ${Math.floor(progress.bytes / 1048576)} МБ` : ''}</span>
        <progress aria-label="Подготовка обновления" max={100} value={percent} />
      </div>}
      <button type="button" className="btn btn-primary" disabled={installing} onClick={() => install(saveRollback)}>
        {installing ? 'Подготавливаем обновление…' : 'Скачать и установить'}
      </button>
    </>}
    </>}
    <button type="button" disabled={installing} onClick={() => session.patch({ update: null, installError: '', progress: null, rollbackFailed: false, saveRollback: true })}>Позже</button>
  </div>
  function dismiss() {
    if (!update || update.status !== 'available' || session.read().installing) return
    setDismissedVersion(update.version)
    try { localStorage.setItem('mango.updateDismissed', update.version) } catch { /* ignore */ }
  }
  if (startup) {
    if (hidden || origin !== 'startup' || update?.status !== 'available' || !update.offerId) return null
    if (!installing && (dismissedVersion === update.version || readDismissedVersion() === update.version)) return null
    const stageLabel = progress?.stage === 'snapshot' ? 'Сохраняем профиль'
      : progress?.stage === 'update' && percent === 100 ? 'Проверяем подпись'
        : progress?.stage === 'update' || !saveRollback ? 'Загружаем обновление' : 'Готовим откат'
    return <aside className={'update-pill' + (installError ? ' update-pill-err' : '')} role="status" aria-label="Обновление Mango Music">
      <div className="update-pill-row">
        <span className="update-pill-text">
          {installError
            ? <span className="update-pill-errmsg" role="alert" title={installError}>{installError}</span>
            : installing
              ? <span className="update-pill-msg">{stageLabel}{percent !== undefined && percent < 100 ? ` · ${percent}%` : ''}</span>
              : <span className="update-pill-msg">Новая версия <b>{update.version}</b>{update.size && update.size > 0 ? <small> · {Math.ceil(update.size / 1048576)} МБ</small> : null}</span>}
        </span>
        {installError ? <>
          {rollbackFailed && <button type="button" className="update-pill-alt" disabled={installing} onClick={() => install(true)}>С откатом</button>}
          <button type="button" className="update-pill-btn" disabled={installing} onClick={() => install(rollbackFailed ? false : saveRollback)}>{rollbackFailed ? 'Без отката' : 'Повторить'}</button>
        </> : <button type="button" className="update-pill-btn" disabled={installing} onClick={() => install(saveRollback)}>{installing ? 'Обновляем…' : 'Обновить'}</button>}
        <button type="button" className="update-pill-close" aria-label="Закрыть уведомление об обновлении" title="Скрыть до следующей версии" disabled={installing} onClick={dismiss}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>
        </button>
      </div>
      {installing && <progress className="update-pill-bar" aria-label="Подготовка обновления" max={100} value={percent} />}
    </aside>
  }
  return <details className="set-fold set-updates" onToggle={event => {
    if (event.currentTarget.open && !build) void load()
  }}>
    <summary>Обновления</summary>
    {failed ? <p role="alert">Не удалось определить версию Mango Music.</p> : build ? <>
      <div className="set-row">
        <span>Установлена версия {build.version}</span>
        <span>{build.platform === 'windows' ? 'Windows' : build.platform} · {build.arch === 'x86_64' ? 'x64' : build.arch}</span>
      </div>
      {build.rollback && <div className="set-rollback">
        <p>Предыдущая версия · {Math.ceil(build.rollback.size / 1048576)} МБ</p>
        <button type="button" disabled={installing} onClick={() => setAction('rollback')}>Вернуться к версии {build.rollback.version}</button>
        <button type="button" disabled={installing} onClick={() => setAction('delete')}>Освободить место</button>
        {action && <>
          <p>{action === 'rollback' ? 'Плеер закроется. Текущий профиль останется без изменений.' : 'Удалить установщик предыдущей версии? Локальный откат станет недоступен.'}</p>
          <button type="button" disabled={installing} onClick={manageRollback}>{action === 'rollback' ? 'Подтвердить откат' : 'Удалить установщик'}</button>
          <button type="button" disabled={installing} onClick={() => { setAction(null); setActionError(false) }}>Отмена</button>
        </>}
        {actionError && <p role="alert">Не удалось проверить или использовать предыдущий установщик.</p>}
      </div>}
      {!build.updatesEnabled || update?.status === 'disabled' ? <p>Автоматические обновления в этой сборке не настроены.</p> : <>
        <button type="button" disabled={installing || update?.status === 'checking'} onClick={check}>
          {update?.status === 'checking' ? 'Проверяем…' : 'Проверить обновления'}
        </button>
        {update?.status === 'current' && <p role="status">Установлена последняя версия.</p>}
        {update?.status === 'error' && <p role="alert">Не удалось проверить обновления. Попробуйте позже.</p>}
        {update?.status === 'unsigned' && <p role="alert">У обновления нет подписи. Установка заблокирована.</p>}
        {notice}
      </>}
    </> : <p role="status">Проверяем версию приложения…</p>}
  </details>
}
