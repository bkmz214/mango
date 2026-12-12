import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import Setup from './Setup'
import type { SetupConfig } from '../api'

/**
 * Мастер первого запуска.
 *
 * Главное, что здесь проверяется, — не вёрстка, а выход из мастера. В чате №30
 * был баг: save() упирался в «осталось заполнить», других кнопок на экране нет,
 * и человек оказывался заперт на экране навсегда. Поэтому «Продолжить без …»
 * обязан появляться ровно в одном случае — когда не хватает только
 * необязательного (ffmpeg/python) — и обязан вызывать onDone.
 *
 * Сеть и хаб полностью замоканы: мастер не должен зависеть от запущенных
 * сервисов, иначе тест зелёный только на машине разработчика.
 */

vi.mock('../api', () => ({
  hubSetupConfig: vi.fn(),
  hubSetupSave: vi.fn(),
  hubHardware: vi.fn(async () => null),
  hubSeedStart: vi.fn(async () => ({ ok: true })),
  hubSeedState: vi.fn(async () => null),
  hubRuntime: vi.fn(async () => null),
  hubRuntimeFetch: vi.fn(async () => ({ ok: true })),
}))

const api = await import('../api')

function cfg(missing: string[], over: Partial<SetupConfig> = {}): SetupConfig {
  return {
    navidrome: { base: 'http://127.0.0.1:4533', user: 'admin', password: '', client: 'MangoMusic', version: '1.16.1' },
    paths: { library: 'C:\\Music\\MangoLibrary', ffmpeg: '', ffprobe: '', python: '' },
    missing,
    suggest: [],
    library: 'C:\\Music\\MangoLibrary',
    ...over,
  }
}

beforeEach(() => {
  vi.mocked(api.hubSetupConfig).mockResolvedValue(cfg([]))
})

describe('Setup — поля по списку missing', () => {
  it('папка с музыкой показывается всегда, необязательные пути — нет', async () => {
    vi.mocked(api.hubSetupConfig).mockResolvedValue(cfg([]))
    render(<Setup onDone={() => {}} />)

    expect(await screen.findByLabelText(/Папка с музыкой/i)).toBeInTheDocument()
    // ffmpeg/Python уже в комплекте — спрашивать о них незачем.
    expect(screen.queryByLabelText(/^ffmpeg/i)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/^Python/i)).not.toBeInTheDocument()
    // Пароль уже сохранён — пустое поле значило бы «не менять», спрашивать нечего.
    expect(screen.queryByLabelText(/Пароль Navidrome/i)).not.toBeInTheDocument()
  })

  it('нехватка ffmpeg добавляет поле ffmpeg, но не Python', async () => {
    vi.mocked(api.hubSetupConfig).mockResolvedValue(cfg(['paths.ffmpeg']))
    render(<Setup onDone={() => {}} />)

    expect(await screen.findByLabelText(/^ffmpeg/i)).toBeInTheDocument()
    expect(screen.queryByLabelText(/^Python/i)).not.toBeInTheDocument()
  })

  it('пути из конфига подставляются в поля, пароль намеренно пустой', async () => {
    vi.mocked(api.hubSetupConfig).mockResolvedValue(cfg(['navidrome.password']))
    render(<Setup onDone={() => {}} />)

    const lib = await screen.findByLabelText(/Папка с музыкой/i) as HTMLInputElement
    expect(lib.value).toBe('C:\\Music\\MangoLibrary')

    const pass = screen.getByLabelText(/Пароль Navidrome/i) as HTMLInputElement
    expect(pass.value).toBe('')
    expect(pass.type).toBe('password')
  })
})

describe('Setup — «Не хватает» и сообщение об ошибке', () => {
  it('чипы «не хватает» переводятся на человеческий язык', async () => {
    vi.mocked(api.hubSetupConfig).mockResolvedValue(cfg(['paths.ffmpeg', 'paths.python']))
    render(<Setup onDone={() => {}} />)

    const label = await screen.findByText('Не хватает')
    // Внутри блока чипов, а не всё окно: «ffmpeg» есть ещё и в подписи поля.
    const todo = within(label.closest('.setup-todo') as HTMLElement)
    expect(todo.getByText('ffmpeg')).toBeInTheDocument()
    expect(todo.getByText('Python')).toBeInTheDocument()
  })

  it('хаб не ответил — видно причину, а не пустой экран', async () => {
    vi.mocked(api.hubSetupConfig).mockResolvedValue(null)
    render(<Setup onDone={() => {}} />)

    expect(await screen.findByText(/Hub не отвечает/i)).toBeInTheDocument()
  })
})

describe('Setup — выход из мастера', () => {
  it('без необязательного (ffmpeg) кнопка «Продолжить без» есть и работает', async () => {
    vi.mocked(api.hubSetupConfig).mockResolvedValue(cfg(['paths.ffmpeg']))
    const onDone = vi.fn()
    render(<Setup onDone={onDone} />)

    const skip = await screen.findByRole('button', { name: /Продолжить без ffmpeg/i })
    fireEvent.click(skip)
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('нехватка обоих путей перечисляется через «и»', async () => {
    vi.mocked(api.hubSetupConfig).mockResolvedValue(cfg(['paths.ffmpeg', 'paths.python']))
    render(<Setup onDone={() => {}} />)

    expect(await screen.findByRole('button', { name: /Продолжить без ffmpeg и Python/i })).toBeInTheDocument()
  })

  it('не хватает папки — выхода нет, это блокер', async () => {
    vi.mocked(api.hubSetupConfig).mockResolvedValue(cfg(['paths.library']))
    render(<Setup onDone={() => {}} />)

    await screen.findByLabelText(/Папка с музыкой/i)
    expect(screen.queryByRole('button', { name: /Продолжить без/i })).not.toBeInTheDocument()
  })

  it('не хватает пароля — выхода нет, без него библиотека не подключится', async () => {
    vi.mocked(api.hubSetupConfig).mockResolvedValue(cfg(['navidrome.password']))
    render(<Setup onDone={() => {}} />)

    await screen.findByLabelText(/Пароль Navidrome/i)
    expect(screen.queryByRole('button', { name: /Продолжить без/i })).not.toBeInTheDocument()
  })

  it('«Сохранить» заблокировано, пока нужен пароль и он пуст', async () => {
    vi.mocked(api.hubSetupConfig).mockResolvedValue(cfg(['navidrome.password']))
    render(<Setup onDone={() => {}} />)

    const save = await screen.findByRole('button', { name: /Сохранить и проверить/i })
    expect(save).toBeDisabled()

    fireEvent.change(screen.getByLabelText(/Пароль Navidrome/i), { target: { value: 'secret' } })
    await waitFor(() => expect(save).toBeEnabled())
  })

  it('без требования пароля «Сохранить» доступно сразу', async () => {
    vi.mocked(api.hubSetupConfig).mockResolvedValue(cfg(['paths.library']))
    render(<Setup onDone={() => {}} />)

    expect(await screen.findByRole('button', { name: /Сохранить и проверить/i })).toBeEnabled()
  })
})

describe('Setup — сохранение', () => {
  it('успех: пустой пароль не отправляется, onDone вызывается', async () => {
    vi.mocked(api.hubSetupConfig).mockResolvedValue(cfg([]))
    vi.mocked(api.hubSetupSave).mockResolvedValue({ ok: true, missing: [], navidrome: { ok: true } })
    const onDone = vi.fn()
    render(<Setup onDone={onDone} />)

    fireEvent.click(await screen.findByRole('button', { name: /Сохранить и проверить/i }))

    await waitFor(() => expect(api.hubSetupSave).toHaveBeenCalledTimes(1))
    const sent = vi.mocked(api.hubSetupSave).mock.calls[0][0] as Record<string, Record<string, string>>
    // Пустой пароль не шлём: иначе «сохранить» без ввода стёрло бы рабочий.
    // Секция navidrome при пустом пароле не создаётся вовсе.
    expect(JSON.stringify(sent)).not.toContain('password')
    expect(sent.paths.library).toBe('C:\\Music\\MangoLibrary')
    // onDone отложен на 600 мс — ждём его, а не проверяем сразу.
    await waitFor(() => expect(onDone).toHaveBeenCalled(), { timeout: 2000 })
  })

  it('осталось заполнить: показывает, чего не хватает, и не закрывает мастер', async () => {
    vi.mocked(api.hubSetupConfig).mockResolvedValue(cfg(['paths.library']))
    vi.mocked(api.hubSetupSave).mockResolvedValue({ ok: true, missing: ['paths.library'] })
    const onDone = vi.fn()
    render(<Setup onDone={onDone} />)

    fireEvent.click(await screen.findByRole('button', { name: /Сохранить и проверить/i }))

    expect(await screen.findByText(/осталось заполнить: папка с музыкой/i)).toBeInTheDocument()
    expect(onDone).not.toHaveBeenCalled()
  })

  it('ошибка сервера показывается текстом, а не молчанием', async () => {
    vi.mocked(api.hubSetupConfig).mockResolvedValue(cfg(['paths.library']))
    vi.mocked(api.hubSetupSave).mockResolvedValue({ ok: false, error: 'нет доступа к папке', field: 'paths.library' })
    render(<Setup onDone={() => {}} />)

    fireEvent.click(await screen.findByRole('button', { name: /Сохранить и проверить/i }))

    expect(await screen.findByText(/нет доступа к папке/i)).toBeInTheDocument()
  })
})
