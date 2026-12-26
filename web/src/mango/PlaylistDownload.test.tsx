import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { hubCall } from '../api'
import { controlYandex, yandexStatus } from './yandexTransfer'
import { PlaylistDownload } from './PlaylistDownload'

vi.mock('../api', () => ({ hubCall: vi.fn() }))
vi.mock('./yandexTransfer', () => ({ controlYandex: vi.fn(), yandexStatus: vi.fn() }))
const props = { playlistId: 'p1', title: 'Дорога', trackIds: ['ym:1', 'dz:12'], notify: vi.fn(), onRefresh: vi.fn() }
const job = { playlistId: props.playlistId, title: props.title, total: 2, done: 1, skipped: 0, failed: 0, errors: [] }
const status = vi.mocked(yandexStatus)
async function mount(trackIds = props.trackIds) {
  await act(async () => { render(<PlaylistDownload {...props} trackIds={trackIds} />) })
}
async function click(name: string) {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name })) })
}
beforeEach(() => {
  status.mockResolvedValue({ ...job, status: 'idle' })
  vi.mocked(hubCall).mockResolvedValue(JSON.stringify({ jobId: '77', count: 2 }))
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.resetAllMocks() })

it('подтверждает число треков, отмена не запускает скачивание, отправляет только переданные ID', async () => {
  await mount(); await click('Скачать всё')
  expect(screen.getByRole('dialog').textContent).toContain('Треков: 2')
  await click('Отмена')
  expect(hubCall).not.toHaveBeenCalled()
  await click('Скачать всё'); await click('Скачать')
  expect(hubCall).toHaveBeenCalledTimes(1)
  expect(hubCall).toHaveBeenCalledWith('/playlist-download', JSON.stringify({ playlistId: 'p1', title: 'Дорога', trackIds: props.trackIds }))
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('не запускает пустой плейлист', async () => {
  await mount([]); await click('Скачать всё')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(hubCall).not.toHaveBeenCalled()
})

it('после запуска показывает текущую очередь и не предлагает повторный запуск', async () => {
  vi.mocked(hubCall).mockImplementationOnce(async () => {
    status.mockResolvedValue({ ...job, status: 'running' })
    return JSON.stringify({ jobId: '88', count: 2 })
  })
  await mount(); await click('Скачать всё'); await click('Скачать')
  expect(screen.getByRole('progressbar')).toBeTruthy()
  expect((screen.getByRole('button', { name: 'Скачать всё' }) as HTMLButtonElement).disabled).toBe(true)
  status.mockResolvedValue({ ...job, status: 'idle' })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Отменить' })) })
  expect(controlYandex).not.toHaveBeenCalled()
})

it('не управляет чужой очередью и сообщает её название', async () => {
  const other = { ...job, playlistId: 'p2', title: 'Вечер', status: 'paused' as const }
  status.mockResolvedValue(other)
  await mount()
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Скачать всё' })) })
  expect(props.notify).toHaveBeenCalledWith(expect.stringContaining('Вечер'))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.queryByText('Продолжить')).toBeNull()
  expect(controlYandex).not.toHaveBeenCalled()
})

it('проверяет владельца очереди повторно перед командой', async () => {
  status.mockResolvedValue({ ...job, status: 'running' })
  await mount()
  const other = { ...job, playlistId: 'p2', title: 'Утро', status: 'running' as const }
  status.mockResolvedValue(other); await click('Пауза')
  expect(controlYandex).not.toHaveBeenCalled()
  expect(props.notify).toHaveBeenCalledWith(expect.stringContaining('Утро'))
})

it('показывает прогресс, ставит на паузу и продолжает свою очередь, обновляет библиотеку по завершении', async () => {
  vi.useFakeTimers()
  let current: Awaited<ReturnType<typeof yandexStatus>> = { ...job, status: 'running' }
  status.mockImplementation(async () => current)
  vi.mocked(controlYandex).mockImplementation(async action => { current = { ...job, status: action === 'pause' ? 'paused' : 'running' } })
  await mount()
  expect(screen.getByText(/1 \/ 2/)).toBeTruthy()
  await click('Пауза'); await click('Продолжить')
  expect(vi.mocked(controlYandex).mock.calls).toEqual([['pause', 'p1'], ['resume', 'p1']])
  current = { ...job, status: 'done', done: 2 }
  await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
  expect(props.onRefresh).toHaveBeenCalledTimes(1)
})

it('сообщает об ошибке Hub и оставляет возможность повторить', async () => {
  vi.mocked(hubCall).mockResolvedValueOnce(JSON.stringify({ error: 'Нет места' }))
  await mount(); await click('Скачать всё'); await click('Скачать')
  expect(screen.getByRole('alert').textContent).toContain('Нет места')
  await click('Скачать')
  expect(hubCall).toHaveBeenCalledTimes(2)
})

it('после завершения с ошибками показывает причины и «Повторить», «Отменить» больше не предлагает', async () => {
  status.mockResolvedValue({ ...job, status: 'done', done: 2, failed: 1, errors: ['A — Песня — HTTP 403 при загрузке'] })
  await mount()
  expect((await screen.findByText(/HTTP 403 при загрузке/)).textContent).toContain('A — Песня')
  expect(screen.queryByRole('button', { name: 'Отменить' })).toBeNull()
  await click('Повторить')
  expect(controlYandex).toHaveBeenCalledWith('retry', 'p1')
})

it('не предлагает «Повторить» для ошибок чужого плейлиста', async () => {
  status.mockResolvedValue({ ...job, playlistId: 'p2', status: 'done', done: 2, failed: 1, errors: ['B — Чужой трек — сбой'] })
  await mount()
  await act(async () => { await Promise.resolve() })
  expect(screen.queryByRole('button', { name: 'Повторить' })).toBeNull()
})
