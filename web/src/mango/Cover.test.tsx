import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Cover } from './Cover'
import { CollectionMosaic } from './CollectionMosaic'
import * as api from '../api'

const playlist = 'http://127.0.0.1:4540/playlist-cover?id=demo&v=3'
afterEach(() => {
  cleanup()
  localStorage.removeItem('mango.customPlaylistCover.demo')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('после отказа Navidrome показывает сохранённый JPG по ID трека', async () => {
  const songId = 'A'.repeat(22)
  const fetch = vi.fn().mockResolvedValue({ok:false})
  vi.stubGlobal('fetch', fetch)
  const {container} = render(<Cover songId={songId} src={api.coverUrl('album')} fallback={<span>Нет обложки</span>} />)
  await waitFor(() => expect(container.querySelector('img')?.src).toBe(`${api.HUB_BASE}/import-art?id=${songId}`))
  expect(fetch.mock.calls.map(call=>call[0])).toEqual([api.coverUrl('album'),api.coverUrl('mf-'+songId)])
  fireEvent.error(container.querySelector('img')!)
  expect(container.textContent).toBe('Нет обложки')
})

it('увеличивает только крупную обложку из истории и откатывается к исходной', () => {
  const medium = 'https://cdn-images.dzcdn.net/images/cover/abc/250x250-000000-80-0-0.jpg'
  const src = api.hubImg(medium)
  const { container, rerender } = render(<Cover src={src} />)
  const img = () => container.querySelector('img')!
  expect(img().src).toBe(src)
  rerender(<Cover large src={src} />)
  expect(img().src).toBe(api.hubImg(medium.replace('250x250','1000x1000')))
  fireEvent.error(img())
  expect(img().src).toBe(api.hubImg(medium.replace('250x250','500x500')))
  fireEvent.error(img())
  expect(img().src).toBe(src)
})

it('просит у локальной библиотеки 1000 вместо 300, не меняя другие параметры', () => {
  const fetch = vi.fn().mockResolvedValue({ok:false})
  vi.stubGlobal('fetch', fetch)
  render(<Cover large src="http://localhost:4533/rest/getCoverArt?id=abc&size=300&v=2" />)
  expect(fetch.mock.calls[0][0]).toBe('http://localhost:4533/rest/getCoverArt?id=abc&size=1000&v=2')
})

it('не скачивает локальную обложку до появления карточки во вьюпорте', async () => {
  let trigger: ((entries: Array<{ isIntersecting: boolean }>) => void) | null = null
  class FakeIO {
    constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) { trigger = cb }
    observe() {}
    disconnect() {}
  }
  vi.stubGlobal('IntersectionObserver', FakeIO)
  const fetch = vi.fn().mockResolvedValue({ ok: true, blob: async () => ({ size: 123, arrayBuffer: async () => new ArrayBuffer(0) }) })
  vi.stubGlobal('fetch', fetch)
  const src = api.coverUrl('lazy-album')
  const { container } = render(<Cover src={src} fallback={<span>Ждём</span>} />)
  expect(container.querySelector('.cover-lazy')).toBeTruthy()
  expect(fetch).not.toHaveBeenCalled()
  await waitFor(() => expect(trigger).toBeTypeOf('function'))
  trigger!([{ isIntersecting: true }])
  await waitFor(() => expect(fetch).toHaveBeenCalledWith(src, expect.anything()))
})

it('старый импорт Яндекса: первая обложка, затем новая при обновлении', () => {
  const songs = [{id:'cat:ym:1', title:'New', cover:'first.jpg'}, {id:'cat:ym:2',title:'Old',cover:'last.jpg'}]
  const {container,rerender} = render(<Cover src={playlist} songs={songs} />)
  expect(container.querySelector('img')?.getAttribute('src')).toBe('first.jpg')
  rerender(<Cover src={playlist} songs={[...songs,{id:'cat:ym:3',title:'Latest',cover:'latest.jpg',autoCover:true}]} />)
  expect(container.querySelector('img')?.getAttribute('src')).toBe('latest.jpg')
  fireEvent.error(container.querySelector('img')!)
  expect(container.querySelector('img')?.getAttribute('src')).toBe('first.jpg')
})

it('выбирает обложку с конца, пропуская пустые, битые и заглушки с HTTP 200', async () => {
  const hex = '273a4dbd61dfbb0a12d5d8ffe780eb7a3d4d000bc9771c5411cc70ae4dfa8a1f'
  vi.stubGlobal('crypto', { subtle: { digest: async () => Uint8Array.from(hex.match(/../g)!, h => parseInt(h, 16)).buffer } })
  const fetch = vi.fn().mockResolvedValue({ ok: true, blob: async () => ({ size: 69228, arrayBuffer: async () => new ArrayBuffer(0) }) })
  vi.stubGlobal('fetch', fetch)
  vi.spyOn(api, 'playlistSongs').mockResolvedValue([{ id: 'first', title: 'First', cover: 'valid.jpg' }, { id: 'broken', title: 'Broken', cover: 'bad.jpg' }, { id: 'nd', title: 'Fake', coverArt: 'fake' }, { id: 'empty', title: 'Empty' }])
  const { container } = render(<Cover src={playlist} />)
  const img = () => container.querySelector('img')!
  await waitFor(() => expect(img()?.getAttribute('src')).toBe('bad.jpg'))
  fireEvent.error(img())
  expect(img().getAttribute('src')).toBe('valid.jpg')
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('оставляет ноты на местах заглушки Navidrome, пустой и битой обложки', async () => {
  const hex = '521259c652af6d43cb124876106258d93b6b6f7fbe7ad2c73e8345875afe4dcf'
  vi.stubGlobal('crypto', { subtle: { digest: async () => Uint8Array.from(hex.match(/../g)!, h => parseInt(h, 16)).buffer } })
  vi.stubGlobal('fetch', async () => ({ ok: true, blob: async () => ({ size: 546, arrayBuffer: async () => new ArrayBuffer(546) }) }))
  const covers = [api.coverUrl('fake'), 'a.jpg', '', 'c.jpg', 'd.jpg']
  const { container } = render(<CollectionMosaic covers={covers}>{s => <Cover src={s}/>}</CollectionMosaic>)
  const images = () => Array.from(container.querySelectorAll('.collection-art-cell.cover'), cell => cell.querySelector('img')?.getAttribute('src') ?? null)
  await waitFor(() => expect(images()).toEqual([null, 'a.jpg', null, 'c.jpg']))
  fireEvent.error(container.querySelector('img')!)
  expect(images()).toEqual([null, null, null, 'c.jpg'])
  expect(Array.from(container.querySelectorAll('.collection-art-cell'), cell => !!cell.querySelector('.cover-fallback svg'))).toEqual([true, true, true, false])
})

it('учитывает порядок лайков и не показывает устаревший кэш после удаления треков', () => {
  const src = 'http://127.0.0.1:4540/playlist-cover?liked=1'
  const { container, rerender } = render(<Cover src={src} songs={[{ id: 'a', title: 'New', cover: 'new.jpg' }, { id: 'b', title: 'Old', cover: 'old.jpg' }]} />)
  expect(container.querySelector('img')?.getAttribute('src')).toBe('new.jpg')
  rerender(<Cover src={src} songs={[]} fallback="♥" />)
  expect(container.textContent).toBe('♥')
})

it('начинает с собственной обложки, при сбросе возвращается к автоматической', async () => {
  const fetch = vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(['custom']) })
  vi.stubGlobal('fetch', fetch)
  const songs = [{ id: 'a', title: 'A', cover: 'song.jpg' }]
  await api.setPlaylistCover('demo', 'https://example.com/custom.jpg')
  const { container, rerender } = render(<Cover src={playlist} songs={songs} />)
  await waitFor(() => expect(container.querySelector('img')?.getAttribute('src')).not.toBe('song.jpg'))
  expect(fetch.mock.calls[1][0]).toBe(playlist)
  await api.setPlaylistCover('demo', '')
  rerender(<Cover src={playlist + '4'} songs={songs} />)
  expect(container.querySelector('img')?.getAttribute('src')).toBe('song.jpg')
})

it('забывает ошибку при смене A → B → A', () => {
  const { container, rerender } = render(<Cover src="a.jpg" fallback="AA" />)
  fireEvent.error(container.querySelector('img')!)
  expect(container.textContent).toBe('AA')
  rerender(<Cover src="b.jpg" />)
  rerender(<Cover src="a.jpg" />)
  expect(container.querySelector('img')?.getAttribute('src')).toBe('a.jpg')
})

it('без явного fallback показывает аккуратную заглушку с иконкой, а не пустой квадрат', () => {
  const empty = render(<Cover src="" />)
  expect(empty.container.querySelector('.cover-fallback')).not.toBeNull()
  expect(empty.container.querySelector('img')).toBeNull()
  cleanup()

  const broken = render(<Cover src="https://example.org/broken.jpg" />)
  const img = broken.container.querySelector('img')!
  expect(img).not.toBeNull()
  fireEvent.error(img)
  expect(broken.container.querySelector('img')).toBeNull()
  expect(broken.container.querySelector('.cover-fallback')).not.toBeNull()
  broken.rerender(<Cover src="https://example.org/next.jpg" />)
  expect(broken.container.querySelector('img')?.getAttribute('src')).toBe('https://example.org/next.jpg')
})


it('крупная YouTube-обложка берёт maxres только при наличии, иначе hqdefault с фолбэком на исходник', async () => {
  const id = 'YtTestMax01'
  const orig = api.hubImg(`https://i.ytimg.com/vi/${id}/mqdefault.jpg`)
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true })))
  const { container, rerender } = render(<Cover large src={orig} />)
  await waitFor(() => expect(container.querySelector('img')?.getAttribute('src')).toBe(api.hubImg(`https://i.ytimg.com/vi/${id}/maxresdefault.jpg`)))

  const noMaxId = 'YtNoMax0002'
  const origNoMax = api.hubImg(`https://i.ytimg.com/vi/${noMaxId}/mqdefault.jpg`)
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false })))
  rerender(<Cover large src={origNoMax} />)
  await waitFor(() => expect(container.querySelector('img')?.getAttribute('src')).toBe(api.hubImg(`https://i.ytimg.com/vi/${noMaxId}/hqdefault.jpg`)))
  fireEvent.error(container.querySelector('img')!)
  expect(container.querySelector('img')?.getAttribute('src')).toBe(origNoMax)
})

it('крупная обложка скачанного трека с явным ytId тоже получает maxres', async () => {
  const id = 'YtPropId003'
  const local = 'http://127.0.0.1:4533/rest/getCoverArt?id=mf-1&size=300'
  vi.stubGlobal('fetch', vi.fn(async (u: unknown) => String(u).includes('/getCoverArt') ? { ok: false } : { ok: true }))
  const { container } = render(<Cover large src={local} ytId={id} />)
  await waitFor(() => expect(container.querySelector('img')?.getAttribute('src')).toBe(api.hubImg(`https://i.ytimg.com/vi/${id}/maxresdefault.jpg`)))
})
