import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import Updates, { confirmHealthyUpdate, prepareUpdate } from './Updates'

it('recovers from a transient profile read failure without downloading again', async () => {
  const invoke = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  const collect = vi.fn().mockRejectedValueOnce(Error('profile changed')).mockResolvedValue({ web: {}, hub: { events: [] } })
  await prepareUpdate('id', '2.0.6', collect)
  expect(collect).toHaveBeenCalledTimes(2)
  expect(invoke.mock.calls.map(([cmd]) => cmd)).toEqual(['prepare_mango_update', 'snapshot_mango_update', 'install_mango_update'])
  expect(invoke).toHaveBeenCalledWith('snapshot_mango_update', { offerId: 'id', web: '{}', hub: '{"events":[]}' })
})

it('collects a fresh profile after verification and releases the package on failure', async () => {
  const steps: string[] = []
  const invoke = vi.fn(async (command: string) => { steps.push(command) })
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  const collect = async () => { steps.push('collect'); throw Error('offline') }
  await expect(prepareUpdate('offer', '0.2.0', collect)).rejects.toThrow('offline')
  expect(steps).toEqual(['prepare_mango_update', 'collect', 'collect', 'discard_mango_update'])
  expect(invoke).toHaveBeenLastCalledWith('discard_mango_update', { offerId: 'offer' })
})

it('never reads the profile if verification fails', async () => {
  const invoke = vi.fn().mockRejectedValue('invalid_signature')
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  const collect = vi.fn()
  await expect(prepareUpdate('offer', '0.2.0', collect)).rejects.toBe('invalid_signature')
  expect(collect).not.toHaveBeenCalled()
  expect(invoke.mock.calls).toEqual([['prepare_mango_update', { offerId: 'offer', version: '0.2.0', saveRollback: true }]])
})

afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.removeItem('mango.lastUpdateCheck'); localStorage.removeItem('mango.updateDismissed') })

it('confirms launch only after a successful local profile and library read', async () => {
  const invoke = vi.fn().mockResolvedValue({ rollback: null })
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  const read = vi.fn().mockRejectedValueOnce(Error('Hub offline')).mockResolvedValue(undefined)
  await confirmHealthyUpdate(read)
  expect(read).not.toHaveBeenCalled()
  invoke.mockResolvedValue({ rollback: { version: '0.1.0', size: 42 } })
  await confirmHealthyUpdate(read)
  expect(invoke).not.toHaveBeenCalledWith('confirm_mango_update')
  await confirmHealthyUpdate(read)
  expect(invoke).toHaveBeenLastCalledWith('confirm_mango_update')
})

it('shows the local rollback size and never sends a path or version to install', async () => {
  const invoke = vi.fn(async (command: string) => {
    if (command === 'installed_build') return { version: '0.2.0', platform: 'windows', arch: 'x86_64', rollback: { version: '0.1.0', size: 2097152 } }
    if (command === 'rollback_mango_update') throw 'invalid_signature'
  })
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  render(<Updates />)
  fireEvent.click(screen.getByText('Обновления'))
  fireEvent.click(await screen.findByRole('button', { name: 'Вернуться к версии 0.1.0' }))
  expect(screen.getByText(/2 МБ/)).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Освободить место' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Подтвердить откат' }))
  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(invoke).toHaveBeenLastCalledWith('rollback_mango_update')
})

it('installs only after snapshot and releases the attempt when rollback is unavailable', async () => {
  const invoke = vi.fn(async (command: string) => {
    if (command === 'install_mango_update') throw 'rollback_unavailable'
  })
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  const collect = vi.fn().mockResolvedValue({ web: {}, hub: {} })
  await expect(prepareUpdate('offer', '0.2.0', collect)).rejects.toBe('rollback_unavailable')
  expect(invoke.mock.calls).toEqual([
    ['prepare_mango_update', { offerId: 'offer', version: '0.2.0', saveRollback: true }],
    ['snapshot_mango_update', { offerId: 'offer', web: '{}', hub: '{}' }],
    ['install_mango_update', { offerId: 'offer' }],
    ['discard_mango_update', { offerId: 'offer' }],
  ])
})

it('offers retry or explicit opt-out after a rollback failure upgrading 2.0.5 to 2.0.6', async () => {
  const invoke = vi.fn(async (cmd: string, args?: { saveRollback: boolean }) => {
    if (cmd === 'installed_build') return { version: '2.0.5', platform: 'windows', arch: 'x86_64', updatesEnabled: true }
    if (cmd === 'check_mango_update') return { status: 'available', offerId: 'id', version: '2.0.6', notes: '' }
    throw args?.saveRollback ? 'rollback_unavailable' : 'invalid_signature'
  })
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  render(<Updates />)
  fireEvent.click(screen.getByText('Обновления'))
  fireEvent.click(await screen.findByText('Проверить обновления'))
  expect((await screen.findByRole('checkbox', { name: /Сохранить предыдущую версию для отката.*1,3 ГБ/ }) as HTMLInputElement).checked).toBe(true)
  fireEvent.click(screen.getByText('Скачать и установить'))
  fireEvent.click(await screen.findByText('Повторить'))
  fireEvent.click(await screen.findByText('Продолжить без отката'))
  expect((await screen.findByRole('alert')).textContent).toContain('подпись')
  expect(invoke.mock.calls.filter(([cmd]) => cmd === 'prepare_mango_update').map(([, args]) => args?.saveRollback)).toEqual([true, true, false])
})

it('requires a fresh successful snapshot even without rollback', async () => {
  const invoke = vi.fn(async (cmd: string) => { if (cmd === 'snapshot_mango_update') throw 'snapshot_failed' })
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  await expect(prepareUpdate('id', '2.0.6', vi.fn().mockResolvedValue({ web: {}, hub: {} }), false)).rejects.toBe('snapshot_failed')
  expect(invoke).toHaveBeenCalledWith('prepare_mango_update', { offerId: 'id', version: '2.0.6', saveRollback: false })
  expect(invoke.mock.calls.map(([cmd]) => cmd)).toEqual(['prepare_mango_update', 'snapshot_mango_update', 'discard_mango_update'])
})

it('shows the active download and ignores unrelated progress', async () => {
  let notify!: (event: {payload: object}) => void
  vi.stubGlobal('__TAURI__', { event: { listen: async (_: string, cb: typeof notify) => { notify = cb; return () => {} } } })
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke: async (cmd: string) => cmd === 'check_mango_update'
    ? { status: 'available', offerId: 'id', version: '2.0.4', notes: '' } : new Promise(() => {}) })
  render(<Updates startup />)
  expect((await screen.findByText(/2\.0\.4/)).closest('.update-pill-msg')?.textContent).toMatch(/Новая версия 2\.0\.4/)
  expect(screen.queryByRole('button', { name: 'Обновить' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Обновить' }))
  const bar = await screen.findByRole('progressbar') as HTMLProgressElement
  await act(async () => {
    notify({ payload: { offerId: 'id', stage: 'update', bytes: 40, total: 80 } })
    notify({ payload: { offerId: 'other', stage: 'update', bytes: 60, total: 80 } })
  })
  expect(bar.position).toBe(0.5)
})

it('shows update pill directly and retries bad signature install from the pill', async () => {
  let failOnce = true
  const invoke = vi.fn(async (command: string) => {
    if (command === 'check_mango_update') return { status: 'available', offerId: 'id', version: '0.2.0', notes: '', size: null }
    if (command === 'prepare_mango_update' && failOnce) { failOnce = false; throw 'invalid_signature' }
    return new Promise(() => {})
  })
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  render(<Updates startup />)
  fireEvent.click(await screen.findByRole('button', { name: 'Обновить' }))
  expect((await screen.findByRole('alert')).textContent).toContain('подпись')
  expect(invoke).toHaveBeenCalledWith('prepare_mango_update', { offerId: 'id', version: '0.2.0', saveRollback: true })
  fireEvent.click(screen.getByRole('button', { name: 'Повторить' }))
  expect(await screen.findByRole('button', { name: 'Обновляем…' })).toBeTruthy()
  expect(screen.queryByRole('alert')).toBeNull()
})

it('closes startup pill with cross and remembers dismissed version across restarts', async () => {
  const invoke = vi.fn(async () => ({ status: 'available', offerId: 'o1', version: '0.2.0', notes: 'Поиск', size: null }))
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  vi.stubGlobal('navigator', { onLine: false })
  const first = render(<StrictMode><Updates startup /></StrictMode>)
  expect(invoke).not.toHaveBeenCalled()
  vi.stubGlobal('navigator', { onLine: true })
  await act(async () => { window.dispatchEvent(new Event('online')) })
  expect(screen.getByText(/0\.2\.0/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Закрыть уведомление об обновлении' }))
  expect(screen.queryByText(/0\.2\.0/)).toBeNull()
  expect(localStorage.getItem('mango.updateDismissed')).toBe('0.2.0')
  first.unmount()
  localStorage.removeItem('mango.lastUpdateCheck')
  // Новая сессия и новая проверка: закрытая 0.2.0 снова не показывается.
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  await act(async () => { render(<Updates startup />); window.dispatchEvent(new Event('online')) })
  expect(invoke).toHaveBeenCalledTimes(2)
  expect(screen.queryByRole('button', { name: 'Обновить' })).toBeNull()
})

it('does not lose the startup notification under StrictMode and respects hidden prop', async () => {
  const invoke = vi.fn(async () => ({ status: 'available', offerId: 'id', version: '0.3.0', notes: 'Тест', size: null }))
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  await act(async () => { render(<StrictMode><Updates startup hidden /></StrictMode>) })
  expect(screen.queryByRole('button', { name: 'Обновить' })).toBeNull()
  cleanup()
  await act(async () => { render(<StrictMode><Updates startup /></StrictMode>) })
  expect(screen.getByText(/0\.3\.0/)).toBeTruthy()
})

it('uses the running application version and offers no installer without signed updates', async () => {
  const invoke = vi.fn().mockResolvedValue({ version: '1.3.7', platform: 'windows', arch: 'x86_64' })
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  render(<Updates />)
  fireEvent.click(screen.getByText('Обновления'))
  expect(await screen.findByText(/1\.3\.7/)).toBeTruthy()
  expect(screen.getByText(/Windows · x64/)).toBeTruthy()
  expect(screen.getByText(/не настроены/)).toBeTruthy()
  expect(screen.queryByRole('button')).toBeNull()
  expect(invoke.mock.calls).toEqual([['installed_build']])
})

it('never shows a guessed version or native error details', async () => {
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke: vi.fn().mockRejectedValue(Error('private path')) })
  render(<Updates />)
  fireEvent.click(screen.getByText('Обновления'))
  expect((await screen.findByRole('alert')).textContent).not.toContain('private path')
  expect(screen.queryByRole('button')).toBeNull()
})


it('checks the app release on demand and renders the notes as plain text', async () => {
  const invoke = vi.fn(async (command: string) => {
    if (command === 'installed_build') return { version: '0.1.0', platform: 'windows', arch: 'x86_64', updatesEnabled: true }
    if (command === 'check_mango_update') return { status: 'available', version: '0.2.0', size: 1048576, notes: '<b>Новый поиск</b>' }
    throw Error('unexpected command')
  })
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  render(<Updates />)
  fireEvent.click(screen.getByText('Обновления'))
  fireEvent.click(await screen.findByRole('button', { name: 'Проверить обновления' }))
  expect(await screen.findByText(/0\.2\.0/)).toBeTruthy()
  expect(screen.getByText(/1 МБ/)).toBeTruthy()
  expect(screen.getByText('<b>Новый поиск</b>')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Позже' }))
  expect(screen.queryByText(/0\.2\.0/)).toBeNull()
})
