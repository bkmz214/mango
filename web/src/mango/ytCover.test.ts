import { expect, it, vi } from 'vitest'
import { trackYtId, ytCoverUrl, ytHasMaxres, ytIdFromPath, ytIdFromUrl } from './ytCover'

it('достаёт YouTube ID из hex-суффикса имени скачанного файла', () => {
  expect(ytIdFromPath('Import/RONI_2Edits - Khalouni n3ich [yt-4c72627358437857514677].mp3')).toBe('LrbsXCxWQFw')
  expect(ytIdFromPath('D:\\Music\\x [yt-6162636465666768696a6b].mp3')).toBe('abcdefghijk')
  expect(ytIdFromPath('music [yt-zzzz].mp3')).toBe('')
  expect(ytIdFromPath('music [yt-4141].mp3')).toBe('')
  expect(ytIdFromPath('music [ym-123456].mp3')).toBe('')
  expect(ytIdFromPath(undefined)).toBe('')
})

it('достаёт YouTube ID из прямых и проксированных обложек, ссылок и ключа трека', () => {
  const id = 'LrbsXCxWQFw'
  expect(ytIdFromUrl(`https://i.ytimg.com/vi/${id}/mqdefault.jpg?sqp=xyz`)).toBe(id)
  expect(ytIdFromUrl(`https://i9.ytimg.com/vi_webp/${id}/hqdefault.webp`)).toBe(id)
  expect(ytIdFromUrl('http://127.0.0.1:4540/img?u=' + encodeURIComponent(`https://i.ytimg.com/vi/${id}/hqdefault.jpg`))).toBe(id)
  expect(ytIdFromUrl(`https://www.youtube.com/watch?v=${id}`)).toBe(id)
  expect(ytIdFromUrl(`https://youtu.be/${id}`)).toBe(id)
  expect(ytIdFromUrl(`https://i.ytimg.com.evil.com/vi/${id}/mqdefault.jpg`)).toBe('')
  expect(ytIdFromUrl('http://127.0.0.1:4533/rest/getCoverArt?p=secret&id=abc')).toBe('')

  expect(trackYtId({ key: 'yt:' + id })).toBe(id)
  expect(trackYtId({ key: 's:42', ytId: 'abcdefghijk' })).toBe('abcdefghijk')
  expect(trackYtId({ key: 's:42', path: `Import/x [yt-4c72627358437857514677].mp3` })).toBe(id)
  expect(trackYtId({ key: 's:42', cover: `https://i.ytimg.com/vi/${id}/mqdefault.jpg` })).toBe(id)
  expect(trackYtId({ key: 's:42' })).toBe('')
})

it('строит канонический URL YouTube без query и проверяет maxres через HEAD', () => {
  expect(ytCoverUrl('LrbsXCxWQFw', 'maxresdefault')).toBe('https://i.ytimg.com/vi/LrbsXCxWQFw/maxresdefault.jpg')
  expect(ytCoverUrl('LrbsXCxWQFw', 'hqdefault')).toBe('https://i.ytimg.com/vi/LrbsXCxWQFw/hqdefault.jpg')
})

it('ytHasMaxres кэширует ответ в ограниченной памяти (не больше 200 записей) и повторно проверяет вытесненные', async () => {
  const f = vi.fn(async (_url: unknown, init?: { method?: string }) => {
    expect(init?.method).toBe('HEAD')
    return { ok: true }
  })
  const fetcher = f as unknown as typeof fetch
  const first = 'caaaaaaaaaa'
  expect(await ytHasMaxres(first, fetcher)).toBe(true)
  expect(await ytHasMaxres(first, fetcher)).toBe(true)
  expect(f).toHaveBeenCalledTimes(1)
  expect(f.mock.calls[0][0]).toBe(`https://i.ytimg.com/vi/${first}/maxresdefault.jpg`)

  for (let i = 0; i < 205; i++) {
    const id = 'z' + i.toString(36).padStart(10, '0')
    await ytHasMaxres(id, fetcher)
  }
  await ytHasMaxres(first, fetcher)
  expect(f.mock.calls.length).toBeGreaterThanOrEqual(207)

  const fail = vi.fn(async () => { throw new Error('network') })
  expect(await ytHasMaxres('fbbbbbbbbb1', fail as unknown as typeof fetch)).toBe(false)
})
