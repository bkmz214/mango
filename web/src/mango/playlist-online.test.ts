import { expect, it } from 'vitest'
import { downloadIdOf, songToItem, videoOf } from './App2'

it('онлайн-ссылка из плейлиста сохраняет источник и играется без скачивания', () => {
  const sc = songToItem({ id: 'cat:sc:42', title: 'SARRA', artist: 'nashi', scUrl: 'https://soundcloud.com/nashi/sarra' })
  expect(sc.source).toBe('soundcloud')
  expect(sc.scUrl).toBe('https://soundcloud.com/nashi/sarra')
  expect(downloadIdOf(sc as any)).toBe('sc:42')

  const yt = songToItem({ id: 'cat:yt:oZrpyzO8zuI', title: 'COSMO', artist: 'nashi' })
  expect(yt.source).toBe('youtube')
  expect(yt.ytId).toBe('oZrpyzO8zuI')
  expect(videoOf(yt)).toBe('oZrpyzO8zuI')
  expect(downloadIdOf(yt as any)).toBe('yt:oZrpyzO8zuI')

  const ym = songToItem({ id: 'cat:ym:123', title: 'Трек', artist: 'Артист' })
  expect(ym.ymId).toBe('123')
  expect(ym.source).toBe('catalog')

  const online = songToItem({ id: 'cat:online:x', title: 'Трек', artist: 'Артист', source: 'deezer' })
  expect(online.source).toBe('deezer')
  expect(online.key).toBe('cat:online:x')
})

it('локальный трек из каталожного плейлиста играет из библиотеки, но удаляется через каталог', () => {
  const local = songToItem({ id: 'cat:local:IW8ryIZZyXtjnIMJy2KkJK', title: 'STRUCT', artist: 'UdieNnx', source: 'local' })
  expect(local.key).toBe('cat:local:IW8ryIZZyXtjnIMJy2KkJK')
  expect(local.songId).toBe('IW8ryIZZyXtjnIMJy2KkJK')
  expect(local.source).toBeUndefined()
})
