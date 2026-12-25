import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import Updates from './Updates'

it('keeps a single download across settings close, receives background progress and allows retry after failure', async () => {
  let fail!: (reason: string) => void
  const download = new Promise<void>((_, reject) => { fail = reject })
  let emit!: (bytes: number) => void
  const stop = vi.fn()
  const invoke = vi.fn(async (name: string) => {
    if (name === 'installed_build') return { version: '2.0.6', platform: 'windows', arch: 'x86_64', updatesEnabled: true }
    if (name === 'check_mango_update') return {status: 'available', version: '2.0.7', offerId: 'test', notes: '', size: 100}
    if (name === 'prepare_mango_update') return download
    throw Error(name)
  })
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  vi.stubGlobal('__TAURI__', { event: { listen: async (_: string, cb: (event: unknown) => void) => {
    emit = bytes => cb({ payload: { offerId: 'test', stage: 'update', bytes, total: 100 } })
    return stop
  } } })
  const open = async () => {
    const panel = render(<Updates />)
    fireEvent.click(screen.getByText('Обновления'))
    await screen.findByText(/Установлена версия/)
    return panel
  }
  try {
    const first = await open()
    fireEvent.click(screen.getByText('Проверить обновления'))
    fireEvent.click(await screen.findByText('Скачать и установить'))
    act(() => emit(20))
    first.unmount()
    act(() => emit(72))
    await open()
    expect(screen.getByRole('progressbar').getAttribute('value')).toBe('72')
    fireEvent.click(screen.getByText('Проверить обновления'))
    expect(invoke.mock.calls.filter(([name]) => name === 'check_mango_update')).toHaveLength(1)
    expect(invoke.mock.calls.filter(([name]) => name === 'prepare_mango_update')).toHaveLength(1)
    await act(async () => fail('download_failed'))
    expect(stop).toHaveBeenCalledTimes(1)
    fireEvent.click(await screen.findByText('Проверить снова'))
    await screen.findByText('Скачать и установить')
  } finally { vi.unstubAllGlobals() }
})
