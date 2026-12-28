import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { YandexImport } from './YandexImport'
import * as api from './yandexTransfer'

vi.mock('./yandexTransfer', () => ({
  previewYandex: vi.fn(), transferYandex: vi.fn(), controlYandex: vi.fn(), yandexStatus: vi.fn(),
}))
const url = 'https://music.yandex.ru/users/example/playlists/42'
const preview = { title: 'В дорогу', count: 1500, sourceId: 'ym:42', tracks: Array.from({ length: 1500 }, (_, i) => ({ id: String(i + 1), title: `Трек ${i + 1}` })) }
const job = { title: preview.title, total: 1500, done: 750, skipped: 12, failed: 1, errors: ['Группа — Песня'] }
const notify = vi.fn(), refresh = vi.fn()
async function mount() {
  await act(async () => { render(<YandexImport notify={notify} onRefresh={refresh} />) })
}
async function click(name: string, scope = screen as Pick<typeof screen, 'getByRole'>) {
  await act(async () => { fireEvent.click(scope.getByRole('button', { name })) })
}
async function open() {
  fireEvent.change(screen.getByRole('textbox', {name: /Ссылка на плейлист/}), { target: { value: ` ${url} ` } })
  await click('Импортировать')
}
beforeEach(() => {
  vi.mocked(api.yandexStatus).mockResolvedValue({ ...job, status: 'idle' })
  vi.mocked(api.previewYandex).mockResolvedValue(preview)
  vi.mocked(api.transferYandex).mockResolvedValue(undefined)
  vi.mocked(api.controlYandex).mockResolvedValue(undefined)
})
afterEach(() => { cleanup(); localStorage.clear(); vi.resetAllMocks() })

it('недоступная песня не записывается и не открывает подтверждение', async () => {
  await mount()
  vi.mocked(api.previewYandex).mockRejectedValueOnce(new Error('Песня недоступна'))
  fireEvent.change(screen.getByLabelText(/Ссылка на песню/), {target:{value:'https://music.yandex.ru/track/42'}})
  await click('Проверить песню')
  expect(screen.getByRole('alert').textContent).toContain('Песня недоступна')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(api.transferYandex).not.toHaveBeenCalled()
})

it('показывает пропуски по исходным позициям', async () => {
  vi.mocked(api.previewYandex).mockResolvedValue({...preview, missing:[27,50]})
  await mount(); await open()
  expect(screen.getByRole('dialog').textContent).toContain('Без данных: 2 · №27, №50')
})

it('показывает размер плейлиста и не начинает перенос без подтверждения', async () => {
  await mount(); await open()
  const dialog = within(screen.getByRole('dialog'))
  expect(dialog.getByText(/В дорогу/).textContent?.replace(/\s/g, '')).toContain('1500')
  expect(api.transferYandex).not.toHaveBeenCalled()
  await click('Отмена', dialog)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(api.transferYandex).not.toHaveBeenCalled()
  await open(); await click('Импортировать', within(screen.getByRole('dialog')))
  expect(api.transferYandex).toHaveBeenCalledWith(url, preview, 'online', false)
  expect(refresh).toHaveBeenCalled()
})

it('запоминает скачивание только по запросу, позволяет сбросить режим и спрашивает про копию', async () => {
  await mount(); await open()
  fireEvent.click(screen.getByLabelText(/Добавить и скачать/))
  fireEvent.click(screen.getByLabelText('Запомнить мой выбор'))
  const amount = screen.getByRole('spinbutton') as HTMLInputElement
  const confirm = within(screen.getByRole('dialog')).getByRole('button', { name: 'Импортировать' }) as HTMLButtonElement
  expect(amount.value).toBe('1500')
  for (const value of ['', '0', '-1', '1.5', '1501']) {
    fireEvent.change(amount, { target: { value } })
    expect(confirm.disabled).toBe(true)
  }
  fireEvent.change(amount, { target: { value: '1500' } })
  await click('Импортировать', within(screen.getByRole('dialog')))
  expect(api.transferYandex).toHaveBeenCalledWith(url, preview, 'download', false, 1500)
  cleanup(); await mount(); await open()
  expect(api.transferYandex).toHaveBeenCalledTimes(1)
  expect((screen.getByRole('spinbutton') as HTMLInputElement).value).toBe('1500')
  await click('Отмена')
  const existing = { ...preview, existingId: 'local' }
  vi.mocked(api.previewYandex).mockResolvedValueOnce(existing)
  await open()
  expect(api.transferYandex).toHaveBeenCalledTimes(1)
  fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '1' } })
  fireEvent.click(screen.getByLabelText(/Создать копию/))
  await click('Импортировать', within(screen.getByRole('dialog')))
  expect(api.transferYandex).toHaveBeenLastCalledWith(url, existing, 'download', true, 1)
  await click('Сбросить выбор'); cleanup(); await mount(); await open()
  expect(screen.getByRole('dialog')).toBeTruthy()
})

it('ограничивает скачивание размером короткого списка и не урезает онлайн-перенос', async () => {
  const small = { ...preview, count: 12, tracks: preview.tracks.slice(0, 12) }
  vi.mocked(api.previewYandex).mockResolvedValue(small)
  await mount(); await open()
  fireEvent.click(screen.getByLabelText(/Добавить и скачать/))
  const amount = screen.getByRole('spinbutton') as HTMLInputElement
  expect(amount.max).toBe('12')
  expect(amount.value).toBe('12')
  fireEvent.change(amount, { target: { value: '13' } })
  await click('Импортировать', within(screen.getByRole('dialog')))
  expect(api.transferYandex).not.toHaveBeenCalled()
  expect(screen.getByText(/В плейлисте только 12/)).toBeTruthy()
  fireEvent.change(amount, { target: { value: '5' } })
  await click('Импортировать', within(screen.getByRole('dialog')))
  expect(api.transferYandex).toHaveBeenCalledWith(url, small, 'download', false, 5)
})

it('объясняет, что плейлист пуст, и не открывает скачивание', async () => {
  vi.mocked(api.previewYandex).mockResolvedValue({ ...preview, count: 0, tracks: [] })
  await mount(); await open()
  expect(screen.getByRole('alert').textContent).toContain('нет доступных треков')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(api.transferYandex).not.toHaveBeenCalled()
})

it('обновляет существующий плейлист по умолчанию и позволяет повторить после ошибки', async () => {
  const existing = { ...preview, existingId: 'local' }
  vi.mocked(api.previewYandex).mockResolvedValue(existing)
  vi.mocked(api.transferYandex).mockRejectedValueOnce(new Error('Нет связи'))
  await mount(); await open()
  const dialog = within(screen.getByRole('dialog'))
  await click('Импортировать', dialog)
  expect(dialog.getByText('Нет связи')).toBeTruthy()
  await click('Импортировать', dialog)
  expect(api.transferYandex).toHaveBeenLastCalledWith(url, existing, 'online', false)
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('восстанавливает ход загрузки, управляет паузой, отменой и повтором ошибок', async () => {
  const status = vi.mocked(api.yandexStatus)
  status.mockResolvedValue({ ...job, status: 'running' })
  await mount()
  expect((screen.getByRole('progressbar') as HTMLProgressElement).value).toBe(750)
  expect((screen.getByRole('button', { name: 'Импортировать' }) as HTMLButtonElement).disabled).toBe(true)
  status.mockResolvedValue({ ...job, status: 'paused' }); await click('Пауза')
  status.mockResolvedValue({ ...job, status: 'running' }); await click('Продолжить')
  status.mockResolvedValue({ ...job, status: 'done', done: 1500 }); await click('Отменить')
  expect(screen.getByText(job.errors[0])).toBeTruthy()
  await click('Повторить ошибки')
  expect(vi.mocked(api.controlYandex).mock.calls).toEqual([['pause'], ['resume'], ['cancel'], ['retry']])
})
