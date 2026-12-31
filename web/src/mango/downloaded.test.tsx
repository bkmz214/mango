import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import * as api from '../api'
import App2, { downloadedForItem, downloadedSong } from './App2'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

type LibSong = { id: string; title: string; artist: string; path?: string; duration?: number; songId?: string }

function setupBase(opts: { lib?: LibSong[]; hist?: any[] } = {}) {
  const libStore = { rows: (opts.lib || []) as any[], hist: (opts.hist || []) as any[] }
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
  vi.spyOn(api, 'ping').mockResolvedValue(true)
  vi.spyOn(api, 'hubHealth').mockResolvedValue(true)
  vi.spyOn(api, 'ymStatus').mockResolvedValue({ authed: true, state: 'ok' } as any)
  vi.spyOn(api, 'getAllSongs').mockImplementation(async () => libStore.rows as any)
  vi.spyOn(api, 'getStarred').mockResolvedValue([] as any)
  vi.spyOn(api, 'albumList').mockResolvedValue([] as any)
  vi.spyOn(api, 'playlists').mockResolvedValue([] as any)
  vi.spyOn(api, 'hubHistory').mockImplementation(async () => libStore.hist as any)
  vi.spyOn(api, 'hubGain').mockResolvedValue({ db: 0, factor: 1, lufs: null } as any)
  vi.spyOn(api, 'hubWarm').mockResolvedValue(true as any)
  const dlSpy = vi.spyOn(api, 'hubDownload').mockResolvedValue('job-1' as any)
  return { libStore, dlSpy }
}

const axel = { id: 'cat:66', artist: 'Axeldbp', title: 'Hardstyle', source: 'catalog', preview: 'https://audio-ssl.itunes.apple.com/p66.m4a' }

it('downloadedSong / downloadedForItem находят файл по суффиксу или паре артист+название, но не по чужому артисту', () => {
  const all = [
    { id: 's1', title: 'Hardstyle', artist: 'Axeldbp', path: 'Axeldbp - Hardstyle [ym-555].mp3' },
    { id: 's2', title: 'Tech House (Radio Edit)', artist: '808 Beatz', path: '808 Beatz - Tech House (Radio Edit).mp3' },
    { id: 's3', title: 'Remix', artist: 'Axeldbp - Topic', path: 'Import/Remix [yt-61626364].mp3' },
    { id: 'other', title: 'Hardstyle', artist: 'Другой', path: 'Другой - Hardstyle.mp3' },
  ] as any

  // Скачан с Яндекса — узнаётся с карточки каталога cat:66 и с YM-карточки.
  expect(downloadedForItem(all, { key: 'cat:66', title: 'Hardstyle', artist: 'Axeldbp' })?.id).toBe('s1')
  expect(downloadedSong(all, 'Hardstyle', 'ym:555')?.id).toBe('s1')
  // Скачан через YouTube ([yt-...]) — узнаётся по паре с карточки Яндекса с тем же artist+title.
  expect(downloadedSong(all, 'Remix', 'ym:999', 'Axeldbp - Topic')?.id).toBe('s3')
  // Чужой артист с тем же названием НЕ засчитывается как скачанный трек Axeldbp.
  expect(downloadedSong(all, 'Hardstyle', 'dz:123', 'Another Artist')).toBeUndefined()
  expect(downloadedForItem(all, { key: 'cat:99', title: 'Hardstyle', artist: 'Another Artist' })).toBeUndefined()
  // Совпадение artist+title работает и без суффикса.
  expect(downloadedForItem(all, { key: 'cat:648', title: 'Tech House (Radio Edit)', artist: '808 Beatz' })?.id).toBe('s2')
  // Трек плейлиста Яндекса (cat:ym:...) и файл в библиотеке: путь в Navidrome без [ym-ID], артист в тегах только первый из дуэта.
  const nevLib = [{ id: 'nev-local', title: 'Не виновен', artist: 'ICEGERGERT', path: 'ICEGERGERT, A-THIS 52/Не виновен/Не виновен.mp3', duration: 164 }] as any
  const nevItem = { key: 'cat:ym:158143476', mediaId: 'cat:ym:158143476', ymId: '158143476', title: 'Не виновен', artist: 'ICEGERGERT, A-THIS 52', source: 'catalog' }
  expect(downloadedForItem(nevLib, nevItem)?.id).toBe('nev-local')
  expect(downloadedForItem([{ ...nevLib[0], artist: 'ICEGERGERT, A-THIS 52' }], { ...nevItem, artist: 'A-THIS 52' })?.id).toBe('nev-local')
  expect(downloadedForItem(nevLib, { ...nevItem, artist: 'Другой Артист' })).toBeUndefined()
  // Удалённый из библиотеки трек снова становится нескачанным.
  const after = all.filter((s: any) => s.id !== 's1')
  expect(downloadedForItem(after, { key: 'cat:66', title: 'Hardstyle', artist: 'Axeldbp' })).toBeUndefined()
})

it('библиотека из 105 треков сначала показывает 100 и догружает остаток по кнопке', async () => {
  const lib = Array.from({ length: 105 }, (_, i) => ({
    id: 'lib-' + i, title: 'Track ' + String(i + 1).padStart(3, '0'), artist: 'Artist ' + i,
    path: 'Artist - Track ' + i + '.mp3', duration: 180,
  }))
  setupBase({ lib })
  await act(async () => { render(<App2 />) })
  await act(async () => { fireEvent.click(screen.getByLabelText('Библиотека')) })
  const main = document.querySelector('main') as HTMLElement
  await waitFor(() => expect(main.querySelectorAll('.track').length).toBe(100))
  const more = screen.getByRole('button', { name: 'Показать ещё 5' })
  await act(async () => { fireEvent.click(more) })
  expect(main.querySelectorAll('.track').length).toBe(105)
  expect(screen.queryByRole('button', { name: /Показать ещё/ })).toBeNull()
})

it('история: для скачанного трека в меню «…» нет «Скачать», есть «Скачано» и «Удалить с диска»; удаление убирает метку', async () => {
  const { libStore, dlSpy } = setupBase({
    lib: [{ id: 's-local-1', title: 'Hardstyle', artist: 'Axeldbp', path: 'Axeldbp - Hardstyle [ym-555].mp3' }],
    hist: [axel],
  })
  const delSpy = vi.spyOn(api, 'deleteLocalFile').mockImplementation(async (sid: string) => {
    libStore.rows = libStore.rows.filter(r => r.id !== sid)
    return true
  })
  await act(async () => { render(<App2 />) })
  await screen.findByRole('button', { name: 'Hardstyle — Axeldbp' })
  // Метка «Скачано» видна на карточке истории и в нижнем плеере после старта.
  expect(screen.getAllByText('Скачано').length).toBeGreaterThan(0)

  await act(async () => { fireEvent.click(screen.getByLabelText('Действия: Hardstyle')) })
  const menu = screen.getByRole('menu')
  const statusBtn = within(menu).getByRole('button', { name: 'Скачано' })
  expect(statusBtn).toBeDisabled()
  expect(within(menu).queryByText('Скачать в библиотеку')).toBeNull()

  await act(async () => { fireEvent.click(within(menu).getByRole('menuitem', { name: /Удалить с диска/ })) })
  const dialog = screen.getByRole('alertdialog')
  await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Удалить' })) })

  await waitFor(() => expect(delSpy).toHaveBeenCalledWith('s-local-1'))
  await waitFor(() => expect(screen.queryByText('Скачано')).toBeNull())
  expect(dlSpy).not.toHaveBeenCalled()
  expect(libStore.rows).toHaveLength(0)
})

it('история: у нескачанного трека «Скачано» нет, в меню есть «Скачать в библиотеку»', async () => {
  setupBase({ lib: [], hist: [axel] })
  await act(async () => { render(<App2 />) })
  await screen.findByRole('button', { name: 'Hardstyle — Axeldbp' })
  expect(screen.queryByText('Скачано')).toBeNull()
  await act(async () => { fireEvent.click(screen.getByLabelText('Действия: Hardstyle')) })
  const menu = screen.getByRole('menu')
  expect(within(menu).queryByRole('button', { name: 'Скачано' })).toBeNull()
  expect(within(menu).getByRole('menuitem', { name: /Скачать в библиотеку/ })).toBeTruthy()
})

it('поиск: для уже скачанного cat:-трека показан бейдж «Скачано», а скачивание и удаление — в контекстном меню', async () => {
  const { dlSpy } = setupBase({
    lib: [{ id: 's-local-1', title: 'Hardstyle', artist: 'Axeldbp', path: 'Axeldbp - Hardstyle [ym-555].mp3', duration: 180 }],
    hist: [],
  })
  vi.spyOn(api, 'hubSearch').mockResolvedValue([{ ...axel, duration: 180 }] as any)
  vi.spyOn(api, 'hubSearchYT').mockResolvedValue([])
  vi.spyOn(api, 'searchSongsDeep').mockResolvedValue([] as any)
  vi.spyOn(api, 'hubSearches').mockResolvedValue([])
  vi.spyOn(api, 'hubSuggest').mockResolvedValue([])
  await act(async () => { render(<App2 />) })
  const input = screen.getByPlaceholderText('Трек, исполнитель, настроение…') as HTMLInputElement
  fireEvent.focus(input)
  fireEvent.change(input, { target: { value: 'Axeldbp Hardstyle' } })
  await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }) })

  const row = (await screen.findByText('Hardstyle', { selector: '.track-title' })).closest('.search-result') as HTMLElement
  expect(row).toBeTruthy()
  expect(within(row).getByText('Скачано')).toBeTruthy()
  expect(within(row).queryByRole('button', { name: 'Скачать' })).toBeNull()
  expect(within(row).queryByLabelText('Удалить скачанное: Hardstyle')).toBeNull()
  await act(async () => { fireEvent.contextMenu(within(row).getByText('Hardstyle', { selector: '.track-title' })) })
  expect(screen.getByRole('menu')).toBeTruthy()
  fireEvent.keyDown(document, { key: 'Escape' })
  await act(async () => { fireEvent.click(within(row).getByRole('button', { name: 'Действия: Hardstyle' })) })
  const menu = screen.getByRole('menu')
  expect(within(menu).getByRole('button', { name: 'Скачано' })).toBeDisabled()
  await act(async () => { fireEvent.click(within(menu).getByRole('menuitem', { name: /Удалить с диска/ })) })
  expect(dlSpy).not.toHaveBeenCalled()
  expect(screen.getByRole('alertdialog')).toBeTruthy()
})

it('плеер: cat: при preview-ответе хаба не играет 30-с превью, а берёт полную версию YouTube (/yt-audio)', async () => {
  setupBase({ lib: [], hist: [axel] })
  const streamSpy = vi.spyOn(api, 'hubStreamResolve').mockResolvedValue({
    url: 'http://127.0.0.1:4540/audio?u=' + encodeURIComponent(axel.preview),
    preview: true,
    source: 'preview',
  })
  await act(async () => { render(<App2 />) })
  await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Hardstyle — Axeldbp' })) })
  const audio = document.querySelector('audio') as HTMLAudioElement
  await waitFor(() => expect(audio.src).toContain('/yt-audio'))
  expect(audio.src).not.toContain(encodeURIComponent(axel.preview))
  expect(streamSpy).toHaveBeenCalled()
  expect(screen.getByText(/Ищу полную версию на YouTube/)).toBeTruthy()
})

it('плеер: если /stream-url не смог (CAT_NO_SOURCE и др.), cat: идёт в полную версию YouTube, а не в превью из карточки', async () => {
  setupBase({ lib: [], hist: [axel] })
  vi.spyOn(api, 'hubStreamResolve').mockRejectedValue(Object.assign(new Error('нет источника'), { code: 'CAT_NO_SOURCE' }))
  await act(async () => { render(<App2 />) })
  await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Hardstyle — Axeldbp' })) })
  const audio = document.querySelector('audio') as HTMLAudioElement
  await waitFor(() => expect(audio.src).toContain('/yt-audio'))
  expect(audio.src).not.toContain(encodeURIComponent(axel.preview))
})

it('плеер: cat: с точным потоком Яндекса от /stream-url играет его, а не /yt-audio', async () => {
  setupBase({ lib: [], hist: [axel] })
  vi.spyOn(api, 'hubStreamResolve').mockResolvedValue({
    url: 'http://127.0.0.1:4540/audio?u=' + encodeURIComponent('https://music.yandex.example/track.mp3'),
    preview: false,
    source: 'yandex',
    ymId: '555',
  })
  await act(async () => { render(<App2 />) })
  await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Hardstyle — Axeldbp' })) })
  const audio = document.querySelector('audio') as HTMLAudioElement
  await waitFor(() => expect(audio.src).toContain(encodeURIComponent('https://music.yandex.example/track.mp3')))
  expect(audio.src).not.toContain('/yt-audio')
})

it('плеер: если у cat: нет ни превью, ни Яндекса — пробует полную версию YouTube (/yt-audio)', async () => {
  setupBase({ lib: [], hist: [] })
  vi.spyOn(api, 'playlists').mockResolvedValue([{ id: 'pl1', name: 'Mix', songCount: 1 }] as any)
  vi.spyOn(api, 'playlistSongs').mockResolvedValue([{ id: 'cat:999', title: 'NoSource', artist: 'Nobody', duration: 120 }] as any)
  vi.spyOn(api, 'hubStreamResolve').mockRejectedValue(Object.assign(new Error('нет источника'), { code: 'CAT_NO_SOURCE' }))
  await act(async () => { render(<App2 />) })
  for (const label of ['Плейлисты', 'Mix', 'NoSource']) await act(async () => { fireEvent.click(screen.getAllByText(label)[0]) })
  await waitFor(() => expect((document.querySelector('audio') as HTMLAudioElement).src).toContain('/yt-audio'))
})
