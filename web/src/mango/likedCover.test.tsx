import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import * as api from '../api'
import App2, { likedCover, onlineId, onlineLikedSong, tasteLikePayload } from './App2'

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('онлайн-лайк сохраняет обложку и идентификаторы для воспроизведения', () => {
  const cover = 'https://avatars.yandex.net/get-music-content/14183125/19b6d8be.a.33576320-1/600x600'
  const song = onlineLikedSong({
    key: 'ym:131855426:33576320', ymId: '131855426', source: 'yandex', duration: 144, cover,
    artist: 'Илья Содеролов, Samik, Eightsight, Intuicia', title: 'Всем девчонкам нужен',
  })
  expect(song.id).toBe(onlineId(song))
  expect(song.cover).toContain('/img?u=')
  expect(song.cover).toContain(encodeURIComponent('avatars.yandex.net'))
  expect(song.ymId).toBe('131855426')
  expect(song.source).toBe('yandex')
  expect(song.duration).toBe(144)
  expect(song.sourceKey).toBe('ym:131855426:33576320')
  expect(likedCover(song)).toBe(song.cover)
  expect(likedCover({ coverArt: 'mf-123' })).toContain('/getCoverArt?')
  expect(likedCover({})).toBeUndefined()
  // Лайк каталожного яндекс-трека сохраняет и ключ, и ymId — иначе он
  // выпадает из истории и вектора ищутся только по artist|title.
  expect(tasteLikePayload(onlineLikedSong({ key: 'cat:ym:131855426', ymId: '131855426', artist: 'A', title: 'T' })))
    .toEqual({ key: 'cat:ym:131855426', ymId: '131855426' })
  expect(tasteLikePayload(onlineLikedSong({ key: 'cat:123', artist: 'A', title: 'T' })))
    .toEqual({ key: 'cat:123' })
  expect(tasteLikePayload({ id: 'library-1', artist: 'A', title: 'T' }))
    .toEqual({ key: 'library-1', songId: 'library-1' })
})

it('«Мне нравится» показывает обложку старого онлайн-лайка и добирает её через хаб', async () => {
  const artist = 'Илья Содеролов, Samik, Eightsight, Intuicia'
  const title = 'Всем девчонкам нужен'
  localStorage.setItem('mango.onlineLikes.v1', JSON.stringify([{ id: onlineId({ artist, title }), artist, title, duration: 144 }]))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
  vi.spyOn(api, 'ping').mockResolvedValue(true)
  vi.spyOn(api, 'hubHealth').mockResolvedValue(true)
  vi.spyOn(api, 'ymStatus').mockResolvedValue({ authed: false })
  vi.spyOn(api, 'getAllSongs').mockResolvedValue([])
  vi.spyOn(api, 'getStarred').mockResolvedValue([])
  vi.spyOn(api, 'albumList').mockResolvedValue([])
  vi.spyOn(api, 'playlists').mockResolvedValue([])
  vi.spyOn(api, 'hubHistory').mockResolvedValue([])
  vi.spyOn(api, 'hubGain').mockResolvedValue({ db: 0, factor: 1, lufs: null })
  vi.spyOn(api, 'hubWarm').mockResolvedValue(true)
  const cover = 'https://avatars.yandex.net/get-music-content/14183125/19b6d8be.a.33576320-1/600x600'
  const search = vi.spyOn(api, 'hubSearch').mockResolvedValue([{ id: 'ym:131855426:33576320', artist, title, cover }])

  await act(async () => { render(<App2 />) })
  await act(async () => { fireEvent.click(screen.getByLabelText('Плейлисты')) })
  await act(async () => { fireEvent.click(screen.getByLabelText('Мне нравится')) })
  await waitFor(() => expect(search).toHaveBeenCalled())
  const row = (await screen.findByText(title)).closest('.track') as HTMLElement
  await waitFor(() => {
    const stored = JSON.parse(localStorage.getItem('mango.onlineLikes.v1') || '[]')
    expect(stored[0]?.cover).toContain(encodeURIComponent('avatars.yandex.net'))
    expect(stored[0]?.ymId).toBe('131855426')
    expect(row.querySelector('.cover img')?.getAttribute('src')).toContain('/img?u=')
  })
})

it('старый онлайн-лайк получает обложку и ymId из истории, не дожидаясь поиска', async () => {
  const artist = 'Илья Содеролов, Samik, Eightsight, Intuicia'
  const title = 'Всем девчонкам нужен'
  localStorage.setItem('mango.onlineLikes.v1', JSON.stringify([{ id: onlineId({ artist, title }), artist, title, duration: 144 }]))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
  vi.spyOn(api, 'ping').mockResolvedValue(true)
  vi.spyOn(api, 'hubHealth').mockResolvedValue(true)
  vi.spyOn(api, 'ymStatus').mockResolvedValue({ authed: false })
  vi.spyOn(api, 'getAllSongs').mockResolvedValue([])
  vi.spyOn(api, 'getStarred').mockResolvedValue([])
  vi.spyOn(api, 'albumList').mockResolvedValue([])
  vi.spyOn(api, 'playlists').mockResolvedValue([])
  const cover = 'https://avatars.yandex.net/get-music-content/14183125/19b6d8be.a.33576320-1/600x600'
  vi.spyOn(api, 'hubHistory').mockResolvedValue([{ artist, title, cover, ymId: '131855426' }])
  vi.spyOn(api, 'hubGain').mockResolvedValue({ db: 0, factor: 1, lufs: null })
  vi.spyOn(api, 'hubWarm').mockResolvedValue(true)
  const search = vi.spyOn(api, 'hubSearch')

  await act(async () => { render(<App2 />) })
  await act(async () => { fireEvent.click(screen.getByLabelText('Плейлисты')) })
  await act(async () => { fireEvent.click(screen.getByLabelText('Мне нравится')) })
  const row = (await screen.findByText(title)).closest('.track') as HTMLElement
  await waitFor(() => {
    const stored = JSON.parse(localStorage.getItem('mango.onlineLikes.v1') || '[]')
    expect(stored[0]?.cover).toContain(encodeURIComponent('avatars.yandex.net'))
    expect(stored[0]?.ymId).toBe('131855426')
    expect(row.querySelector('.cover img')?.getAttribute('src')).toContain('/img?u=')
  })
  expect(search).not.toHaveBeenCalled()
})
