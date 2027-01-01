import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import * as api from '../api'
import App2 from './App2'

const hit = { id: 'ym:44', artist: 'Группа', title: 'So Soo Remix', source: 'ym', duration: 180 }
const withCatalogPlaylists = (list: any[]) => () => {
  vi.spyOn(api, 'ping').mockResolvedValue(true)
  vi.spyOn(api, 'hubHealth').mockResolvedValue(true)
  vi.spyOn(api, 'getAllSongs').mockResolvedValue([])
  vi.spyOn(api, 'getStarred').mockResolvedValue([])
  vi.spyOn(api, 'albumList').mockResolvedValue([])
  vi.spyOn(api, 'playlists').mockResolvedValue(list)
}
async function start(before?: () => void) {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
  vi.spyOn(api, 'hubHealth').mockResolvedValue(false)
  vi.spyOn(api, 'ymStatus').mockResolvedValue({ authed: false })
  vi.spyOn(api, 'hubSuggest').mockResolvedValue([hit])
  vi.spyOn(api, 'hubSearches').mockResolvedValue(['Моя история'])
  vi.spyOn(api, 'searchSongsDeep').mockResolvedValue([{ id: 'local-id', title: 'So Soo', artist: 'Местный' }])
  vi.spyOn(api, 'hubSearch').mockResolvedValue([{ ...hit, id: 'dz:11', title: 'So Funk', source: 'deezer' }, hit])
  vi.spyOn(api, 'hubSearchYT').mockResolvedValue([{ id: 'yt:1', artist: 'Местный', title: 'So Soo' }])
  before?.()
  await act(async () => { render(<App2 />) })
  const input = screen.getByPlaceholderText('Трек, исполнитель, настроение…') as HTMLInputElement
  fireEvent.focus(input)
  fireEvent.change(input, { target: { value: ' So Soo ' } })
  return input
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

it('Популярное: источники зависят от страны и сбрасываются при смене региона', async()=>{
  vi.spyOn(api,'hubChartCountries').mockResolvedValue([
    {code:'us',name:'США',sources:['apple','shazam']},
    {code:'ru',name:'Россия',sources:['apple','yandex','shazam']},
  ])
  vi.spyOn(api,'hubCharts').mockImplementation(async(country,_,source)=>({country,countryName:country,results:[],sources:source==='yandex'?['yandex']:['apple','shazam']}))
  await start()
  await act(async()=>{fireEvent.click(screen.getByText('Популярное'))})
  const country=screen.getByLabelText(/Страна/)
  const source=screen.getByLabelText(/Источник/)
  const openMenu=async(el:HTMLElement)=>{ if(el.getAttribute('aria-expanded')!=='true') await act(async()=>{fireEvent.click(el)}) }
  const closeMenu=async(el:HTMLElement)=>{ if(el.getAttribute('aria-expanded')==='true') await act(async()=>{fireEvent.keyDown(el,{key:'Escape'})}) }
  await openMenu(source)
  expect(screen.queryByRole('option',{name:'Яндекс Музыка'})).toBeNull()
  await closeMenu(source)
  await openMenu(country)
  await act(async()=>{fireEvent.click(screen.getByRole('option',{name:'Россия'}))})
  await openMenu(source)
  expect(screen.getByRole('option',{name:'Яндекс Музыка'})).toBeTruthy()
  await act(async()=>{fireEvent.click(screen.getByRole('option',{name:'Яндекс Музыка'}))})
  expect(document.querySelector('.chart-status')?.textContent).toBe('Яндекс Музыка')
  await openMenu(country)
  await act(async()=>{fireEvent.click(screen.getByRole('option',{name:'США'}))})
  expect(source.textContent).toContain('Общий')
  expect(document.querySelector('.chart-status')?.textContent).toBe('Apple Music, Shazam')
})

it.each([true, false])('поиск по строке проверяет текст, а при сбое сохраняет выдачу: %s', async available => {
  const input = await start()
  const phrase = 'и снится нам не рокот космодрома'
  vi.mocked(api.searchSongsDeep).mockResolvedValue([])
  vi.mocked(api.hubSearch).mockResolvedValue([{ ...hit, title: 'Космодром' }])
  vi.mocked(api.hubSuggest).mockResolvedValue([])
  vi.mocked(api.hubSearchYT).mockResolvedValue([{ id: 'yt:1', artist: 'Канал', title: 'Земляне «Трава у дома» (1983)' }])
  const invoke = vi.fn(async (_cmd, args) => {
    if (!available) throw new Error('offline')
    return JSON.stringify(args.title === 'Трава у дома' ? [{ artistName: 'Земляне', trackName: args.title, syncedLyrics: '[00:12.00]И снится нам,\n[00:14.00]не рокот космодрома' }] : [])
  })
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  fireEvent.change(input, { target: { value: phrase } })
  await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }) })
  expect(invoke).toHaveBeenCalledWith('artist_catalog', expect.objectContaining({ title: 'Трава у дома' }))
  expect(screen.getByText('Космодром')).toBeTruthy()
  if (available) {
    expect(document.querySelector('.search-result .track-title')?.textContent).toBe('Трава у дома')
    expect(document.querySelector('.search-result')?.textContent).toContain('Земляне')
    expect(screen.getByText('По тексту')).toBeTruthy()
  } else expect(screen.queryByText('По тексту')).toBeNull()
})

it('совпадение тегов не скрывает каталожные 1:50 за локальными 6:34', async()=>{
  const input=await start()
  const track={title:'Ты ТАК КРАСИВА',artist:'случайность'}
  vi.mocked(api.searchSongsDeep).mockResolvedValue([{...track,id:'wrong',duration:394}])
  vi.mocked(api.hubSearch).mockResolvedValue([{...track,id:'dz:11',duration:110,source:'deezer'}])
  vi.mocked(api.hubSearchYT).mockResolvedValue([])
  fireEvent.change(input,{target:{value:track.title}})
  await act(async()=>{fireEvent.keyDown(input,{key:'Enter'})})
  expect(document.querySelector('.search-result')?.textContent).toContain('1:50')
})

it('дрифт: открывает готовую подборку без сети и сохраняет её без скачивания',async()=>{
  const input=await start()
  const create=vi.spyOn(api,'createPlaylist').mockResolvedValue({playlist:{id:'copy'}})
  const add=vi.spyOn(api,'addCatalogToPlaylist').mockResolvedValue(undefined)
  vi.spyOn(api,'playlists').mockResolvedValue([])
  fireEvent.change(input,{target:{value:'для дрифта'}})
  await act(async()=>{fireEvent.keyDown(input,{key:'Enter'})})
  fireEvent.click(screen.getByText('Для дрифта'))
  expect(within(screen.getByLabelText('Готовые плейлисты')).getByText('Murder In My Mind')).toBeTruthy()
  await act(async()=>{fireEvent.click(screen.getByText('Добавить к себе'))})
  expect(create).toHaveBeenCalledWith('Для дрифта')
  expect(add.mock.calls.length).toBeGreaterThanOrEqual(6)
  expect(add.mock.calls[0][1].artist).toBe('Kordhell')
})

it('подборки на вкладке поиска строятся из личного микса, а не из общих тем',async()=>{
  const mk=(artist:string,title:string,reason:string,kind:string)=>({artist,title,id:'cat:1',score:1,reason,why:{kind}})
  vi.spyOn(api,'hubMix').mockResolvedValue({ready:true,evidence:1,results:[
    mk('akkiemi','paranoia','похоже на твой вкус','taste'),
    mk('UdieNnx','STRUCT','похоже на твой вкус','taste'),
    mk('Hardx','od1n','рядом с твоим вкусом','taste'),
    mk('Casper','on a mission','похоже на твой вкус','taste'),
    mk('decaying','AVANGARD','новое для тебя','near'),
    mk('nashi','SARRA','новое для тебя','taste'),
    mk('Luke Muzzic','Radio','новое для тебя','near'),
  ]})
  const input=await start()
  fireEvent.change(input,{target:{value:''}})
  await act(async()=>{fireEvent.click(screen.getByText('Поиск'))})
  await waitFor(()=>expect(screen.getByText('Точно в твой вкус')).toBeTruthy())
  const box=screen.getByLabelText('Готовые плейлисты')
  expect(within(box).getByText('Для тебя')).toBeTruthy()
  expect(within(box).getByText('Новое для тебя')).toBeTruthy()
  expect(within(box).queryByText('Для дрифта')).toBeNull()
  expect(within(box).queryByText('Hardstyle')).toBeNull()
  // Личная подборка открывается и играет треки из микса, а не статический seed.
  fireEvent.click(within(box).getByText('Новое для тебя'))
  expect(within(box).getByText('decaying')).toBeTruthy()
  expect(within(box).queryByText('Murder In My Mind')).toBeNull()
})

it('онлайн-плейлист: подгружает вторую страницу и ставит треки в очередь по порядку',async()=>{
  const input=await start()
  const invoke=vi.fn(async(_cmd,args)=>JSON.stringify(args.section==='playlists'?{data:[{id:42,title:'Winter Mix',nb_tracks:2}]}:
    args.section==='playlistTracks'?{data:[{id:1+args.offset,title:args.offset?'Snow':'Ice',artist:{name:'Winter'}}],next:!args.offset}:[]))
  vi.stubGlobal('__TAURI_INTERNALS__',{invoke})
  vi.spyOn(api,'hubGain').mockResolvedValue({db:0,factor:1,lufs:null})
  vi.spyOn(HTMLMediaElement.prototype,'play').mockResolvedValue(undefined)
  fireEvent.change(input,{target:{value:'новый год'}})
  await act(async()=>{fireEvent.keyDown(input,{key:'Enter'})})
  expect(screen.getByText('Новогоднее настроение')).toBeTruthy()
  await act(async()=>{fireEvent.click(screen.getByText('Winter Mix'))})
  expect(Array.from(document.querySelectorAll('.collections .track-title'),x=>x.textContent)).toEqual(['Ice','Snow'])
  await act(async()=>{fireEvent.click(within(document.querySelector('.collections') as HTMLElement).getByText('Слушать'))})
  expect(document.querySelector('audio')?.src).toContain('title=Ice')
  await act(async()=>{fireEvent.click(screen.getByLabelText('Следующий трек'))})
  expect(document.querySelector('audio')?.src).toContain('title=Snow')
})

it('новый год: популярные песни из подборки выше совпадений, без видео и дублей',async()=>{
  const input=await start()
  vi.mocked(api.searchSongsDeep).mockResolvedValue([])
  vi.mocked(api.hubSearch).mockResolvedValue([{id:'dz:1',artist:'Группа',title:'В этот новый год',popularity:200}])
  vi.mocked(api.hubSearchYT).mockResolvedValue([{id:'yt:1',title:'Меню на Новый год',artist:'Канал',duration:2115}])
  const track={id:22,title:'Last Christmas',artist:{name:'Wham!'},duration:262,rank:920000}
  vi.stubGlobal('__TAURI_INTERNALS__',{invoke:async(_:string,args:{section:string})=>JSON.stringify({data:args.section==='playlistTracks'?[{...track,id:21,title:'Snow',rank:100},track,{...track,id:23}]:[]})})
  fireEvent.change(input,{target:{value:'новый год'}})
  await act(async()=>{fireEvent.keyDown(input,{key:'Enter'})})
  const titles=Array.from(document.querySelectorAll('.search-result .track-title'),x=>x.textContent)
  expect(titles).not.toContain('Меню на Новый год')
  expect(titles[0]).toBe('Last Christmas')
  expect(titles.filter(t=>t==='Last Christmas')).toHaveLength(1)
})

it('поиск скрывает даже короткие ролики, оставляет Topic и разные версии песни',async()=>{
  const input=await start()
  vi.mocked(api.hubSearchYT).mockResolvedValue([{id:'yt:2',artist:'Блог',title:'So Soo',duration:180},{id:'yt:3',artist:'DJ - Topic',title:'So Soo',duration:180}])
  vi.mocked(api.hubSearch).mockResolvedValue([hit,{...hit,id:'dz:5'}, {...hit,id:'dz:6',title:'So Soo Remix (Slowed)'}])
  await act(async()=>{fireEvent.keyDown(input,{key:'Enter'})})
  const list=Array.from(document.querySelectorAll('.search-result'),x=>x.textContent).join('|')
  expect(list).not.toContain('Блог')
  expect(list).toContain('DJ - Topic')
  expect(list.match(/Группа/g)).toHaveLength(2)
})

it('контекстное меню подборки закрепляет её и снимает закрепление в боковой панели',async()=>{
  const input=await start()
  fireEvent.change(input,{target:{value:'новый год'}})
  await act(async()=>{fireEvent.keyDown(input,{key:'Enter'})})
  const card=screen.getByText('Новогоднее настроение').closest('.collection-card-wrap')!
  await act(async()=>{fireEvent.click(within(card as HTMLElement).getByLabelText('Действия: Новогоднее настроение'))})
  await act(async()=>{fireEvent.click(screen.getByText('Закрепить в боковой панели'))})
  expect(screen.getByLabelText('Открыть подборку «Новогоднее настроение»')).toBeTruthy()
  await act(async()=>{fireEvent.click(screen.getByLabelText('Открепить «Новогоднее настроение»'))})
  expect(screen.queryByLabelText('Открыть подборку «Новогоднее настроение»')).toBeNull()
})

it('контекстное меню онлайн-плейлиста сохраняет его в мои плейлисты',async()=>{
  const input=await start()
  vi.spyOn(api,'createPlaylist').mockResolvedValue({playlist:{id:'saved'}})
  const add=vi.spyOn(api,'addCatalogToPlaylist').mockResolvedValue(undefined)
  vi.spyOn(api,'playlists').mockResolvedValue([])
  vi.stubGlobal('__TAURI_INTERNALS__',{invoke:async(_:string,args:{section:string})=>JSON.stringify({data:args.section==='playlists'?[{id:42,title:'Winter Mix',nb_tracks:1}]:[{id:1,title:'Snow',artist:{name:'Winter'}}]})})
  fireEvent.change(input,{target:{value:'новый год'}})
  await act(async()=>{fireEvent.keyDown(input,{key:'Enter'})})
  const card=screen.getByText('Winter Mix').closest('.collection-card-wrap')!
  await act(async()=>{fireEvent.click(within(card as HTMLElement).getByLabelText('Действия: Winter Mix'))})
  await act(async()=>{fireEvent.click(screen.getByText('Добавить к себе'))})
  expect(add.mock.calls[0][1].title).toBe('Snow')
})

it('онлайн-трек из поиска добавляется в плейлист ссылкой, без скачивания',async()=>{
  const input=await start()
  vi.mocked(api.searchSongsDeep).mockResolvedValue([])
  vi.mocked(api.hubSearch).mockResolvedValue([{id:'sc:42',artist:'nashi',title:'SARRA',source:'soundcloud',url:'https://soundcloud.com/nashi/sarra',duration:120}])
  vi.mocked(api.hubSearchYT).mockResolvedValue([])
  vi.spyOn(api,'createPlaylist').mockResolvedValue({playlist:{id:'p1'}})
  vi.spyOn(api,'playlists').mockResolvedValue([{id:'p1',name:'Мой плейлист',songCount:0}])
  const add=vi.spyOn(api,'addCatalogToPlaylist').mockResolvedValue(undefined)
  const addLocal=vi.spyOn(api,'addToPlaylist')
  const songs=vi.spyOn(api,'playlistSongs').mockResolvedValueOnce([]).mockResolvedValue([{id:'cat:sc:42',artist:'nashi',title:'SARRA'} as any])
  const dl=vi.spyOn(api,'hubDownload')
  fireEvent.change(input,{target:{value:'nashi'}})
  await act(async()=>{fireEvent.keyDown(input,{key:'Enter'})})
  const row=document.querySelector('.search-result') as HTMLElement
  expect(within(row).getByLabelText('Действия: SARRA')).toBeTruthy()
  await act(async()=>{fireEvent.click(within(row).getByLabelText('Действия: SARRA'))})
  await act(async()=>{fireEvent.click(screen.getByText('В плейлист…'))})
  await act(async()=>{fireEvent.click(screen.getByText('Новый плейлист'))})
  const dlg=screen.getByRole('dialog',{name:'Новый плейлист'})
  fireEvent.change(within(dlg).getByPlaceholderText('Например, «Ночная дорога»'),{target:{value:'Мой плейлист'}})
  await act(async()=>{fireEvent.click(within(dlg).getByText('Создать'))})
  expect(dl).not.toHaveBeenCalled()
  expect(addLocal).not.toHaveBeenCalled()
  expect(add).toHaveBeenCalledWith('p1', expect.objectContaining({
    id:'sc:42', artist:'nashi', title:'SARRA', scUrl:'https://soundcloud.com/nashi/sarra',
  }), 'Мой плейлист')
  expect(songs).toHaveBeenCalledWith('p1')
})

it('повторное добавление трека в плейлист не дублирует его и сообщает, что он уже есть',async()=>{
  const input=await start()
  vi.mocked(api.searchSongsDeep).mockResolvedValue([])
  vi.mocked(api.hubSearch).mockResolvedValue([{id:'ym:44',artist:'Группа',title:'So Soo Remix',source:'ym',duration:180}])
  vi.mocked(api.hubSearchYT).mockResolvedValue([])
  vi.spyOn(api,'createPlaylist').mockResolvedValue({playlist:{id:'p1'}})
  vi.spyOn(api,'playlists').mockResolvedValue([{id:'p1',name:'Мой плейлист',songCount:1}])
  const add=vi.spyOn(api,'addCatalogToPlaylist').mockResolvedValue(undefined)
  const addLocal=vi.spyOn(api,'addToPlaylist')
  vi.spyOn(api,'playlistSongs').mockResolvedValue([{id:'cat:ym:44',artist:'Группа',title:'So Soo Remix'} as any])
  fireEvent.change(input,{target:{value:'So Soo'}})
  await act(async()=>{fireEvent.keyDown(input,{key:'Enter'})})
  const row=document.querySelector('.search-result') as HTMLElement
  await act(async()=>{fireEvent.click(within(row).getByLabelText('Действия: So Soo Remix'))})
  await act(async()=>{fireEvent.click(screen.getByText('В плейлист…'))})
  await act(async()=>{fireEvent.click(screen.getByText('Новый плейлист'))})
  const dlg=screen.getByRole('dialog',{name:'Новый плейлист'})
  fireEvent.change(within(dlg).getByPlaceholderText('Например, «Ночная дорога»'),{target:{value:'Мой плейлист'}})
  await act(async()=>{fireEvent.click(within(dlg).getByText('Создать'))})
  expect(add).not.toHaveBeenCalled()
  expect(addLocal).not.toHaveBeenCalled()
  expect(document.body.textContent).toContain('уже есть в «Мой плейлист»')
})

it('локальный трек добавляется в каталожный плейлист «муз» ссылкой local: без updatePlaylist', async () => {
  const input = await start(withCatalogPlaylists([{ id: 'ymauto-8e', name: 'муз', songCount: 1342, source: 'catalog' }]))
  vi.mocked(api.searchSongsDeep).mockResolvedValue([{ id: 'IW8ryIZZyXtjnIMJy2KkJK', title: 'STRUCT', artist: 'UdieNnx' } as any])
  vi.mocked(api.hubSearch).mockResolvedValue([])
  vi.mocked(api.hubSearchYT).mockResolvedValue([])
  let stored: any[] = []
  const addCatalog = vi.spyOn(api, 'addCatalogToPlaylist').mockImplementation(async (_pl, track) => { stored = [{ ...track }] })
  const addLocal = vi.spyOn(api, 'addToPlaylist')
  vi.spyOn(api, 'playlistSongs').mockImplementation(async () => stored.map((t) => ({ id: 'cat:' + t.id, artist: t.artist, title: t.title, source: t.source } as any)))
  fireEvent.change(input, { target: { value: 'STRUCT' } })
  await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }) })
  await waitFor(() => expect(api.playlists).toHaveBeenCalled())
  const row = Array.from(document.querySelectorAll('.search-result')).find((el) => el.textContent?.includes('STRUCT')) as HTMLElement
  await act(async () => { fireEvent.click(within(row).getByLabelText('Действия: STRUCT')) })
  await act(async () => { fireEvent.click(screen.getByText('В плейлист…')) })
  const menu = screen.getByRole('menu', { name: 'В плейлист' })
  await act(async () => { fireEvent.click(within(menu).getByText('муз')) })
  expect(addLocal).not.toHaveBeenCalled()
  expect(addCatalog).toHaveBeenCalledWith('ymauto-8e', expect.objectContaining({
    id: 'local:IW8ryIZZyXtjnIMJy2KkJK', artist: 'UdieNnx', title: 'STRUCT', source: 'local',
  }), 'муз')
  expect(stored.map((t) => t.id)).toEqual(['local:IW8ryIZZyXtjnIMJy2KkJK'])
  expect(document.body.textContent).toContain('→ муз')
})

it('в меню «В плейлист» уже добавленный трек отмечен галочкой, а повторный клик убирает его', async () => {
  const input = await start(withCatalogPlaylists([{ id: 'ymauto-8e', name: 'муз', songCount: 1, source: 'catalog' }]))
  vi.mocked(api.searchSongsDeep).mockResolvedValue([{ id: 'IW8ryIZZyXtjnIMJy2KkJK', title: 'STRUCT', artist: 'UdieNnx' } as any])
  vi.mocked(api.hubSearch).mockResolvedValue([])
  vi.mocked(api.hubSearchYT).mockResolvedValue([])
  let stored: any[] = [{ id: 'local:IW8ryIZZyXtjnIMJy2KkJK', artist: 'UdieNnx', title: 'STRUCT', source: 'local' }]
  vi.spyOn(api, 'playlistSongs').mockImplementation(async () => stored.map((t) => ({ id: 'cat:' + t.id, artist: t.artist, title: t.title, source: t.source } as any)))
  const remove = vi.spyOn(api, 'removeCatalogFromPlaylist').mockImplementation(async (_pl, trackId) => {
    stored = stored.filter((t) => t.id !== trackId)
  })
  const addCatalog = vi.spyOn(api, 'addCatalogToPlaylist')
  fireEvent.change(input, { target: { value: 'STRUCT' } })
  await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }) })
  await waitFor(() => expect(api.playlists).toHaveBeenCalled())
  const row = Array.from(document.querySelectorAll('.search-result')).find((el) => el.textContent?.includes('STRUCT')) as HTMLElement
  await act(async () => { fireEvent.click(within(row).getByLabelText('Действия: STRUCT')) })
  await act(async () => { fireEvent.click(screen.getByText('В плейлист…')) })
  const menu = screen.getByRole('menu', { name: 'В плейлист' })
  const btn = within(menu).getByText('муз').closest('button') as HTMLElement
  await waitFor(() => expect(btn.getAttribute('aria-pressed')).toBe('true'))
  expect(btn.querySelector('.pick-check')).toBeTruthy()
  await act(async () => { fireEvent.click(btn) })
  await waitFor(() => expect(remove).toHaveBeenCalledWith('ymauto-8e', 'local:IW8ryIZZyXtjnIMJy2KkJK'))
  expect(stored).toEqual([])
  expect(addCatalog).not.toHaveBeenCalled()
  expect(document.body.textContent).toContain('убран из «муз»')
})

it('локальный трек в обычном плейлисте Navidrome встаёт первым через оверлей порядка', async () => {
  const input = await start(withCatalogPlaylists([{ id: 'nd-1', name: 'Дорога', songCount: 1 }]))
  vi.mocked(api.searchSongsDeep).mockResolvedValue([{ id: 'IW8ryIZZyXtjnIMJy2KkJK', title: 'STRUCT', artist: 'UdieNnx' } as any])
  vi.mocked(api.hubSearch).mockResolvedValue([])
  vi.mocked(api.hubSearchYT).mockResolvedValue([])
  let stored: any[] = [{ id: 'old1', artist: 'Старый', title: 'Трек' }]
  vi.spyOn(api, 'playlistSongs').mockImplementation(async () => stored.map((s) => ({ ...s } as any)))
  vi.spyOn(api, 'addToPlaylist').mockImplementation(async (_pl, songId) => {
    stored.push({ id: songId, artist: 'UdieNnx', title: 'STRUCT' })
    return { status: 'ok' }
  })
  const order = vi.spyOn(api, 'setPlaylistOrder').mockResolvedValue(undefined)
  fireEvent.change(input, { target: { value: 'STRUCT' } })
  await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }) })
  await waitFor(() => expect(api.playlists).toHaveBeenCalled())
  const row = Array.from(document.querySelectorAll('.search-result')).find((el) => el.textContent?.includes('STRUCT')) as HTMLElement
  await act(async () => { fireEvent.click(within(row).getByLabelText('Действия: STRUCT')) })
  await act(async () => { fireEvent.click(screen.getByText('В плейлист…')) })
  const menu = screen.getByRole('menu', { name: 'В плейлист' })
  await act(async () => { fireEvent.click(within(menu).getByText('Дорога')) })
  await waitFor(() => expect(order).toHaveBeenCalledWith(
    'nd-1',
    ['s:IW8ryIZZyXtjnIMJy2KkJK', 's:old1'],
    'Дорога',
  ))
})

const leps = { id: 'dz:1', artist: 'Григорий Лепс', title: 'Рюмка водки на столе', popularity: 700000 }
const other = { ...leps, id: 'dz:2', artist: 'Другой', popularity: 3000 }
async function lookup(q: string, rows: api.HubMedia[]) {
  const input = await start()
  vi.mocked(api.searchSongsDeep).mockResolvedValue([])
  vi.mocked(api.hubSearch).mockResolvedValue(rows)
  vi.mocked(api.hubSearchYT).mockResolvedValue([])
  fireEvent.change(input, { target: { value: q } })
  await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }) })
  return document.querySelector('.search-result')?.textContent
}

it.each(['рюмка водки на столе', 'лепс рюмка', 'рюмка лепс', 'leps ryumka', 'ktgc', 'лепс рюмкка'])('поиск: %s', async q => {
  const rows = [other, { ...leps, id: 'dz:3', title: leps.title + ' (Remix)', popularity: 990000 }, leps]
  expect(await lookup(q, rows)).toContain(leps.artist)
  expect(document.querySelector('.track-title')?.textContent).toBe(leps.title)
})

it('по фамилии сначала идут песни найденного артиста, а не одноимённый трек', async () => {
  expect(await lookup('лепс', [{ ...other, title: 'Лепс' }, leps])).toContain(leps.artist)
  expect(screen.getByRole('button', { name: 'Исполнитель: Григорий Лепс' })).toBeTruthy()
})

it('при пустой выдаче ktgc запрашивает Лепса и не примешивает случайные подсказки', async () => {
  const input = await start()
  vi.mocked(api.searchSongsDeep).mockResolvedValue([])
  vi.mocked(api.hubSearch).mockResolvedValue([])
  vi.mocked(api.hubSearchYT).mockResolvedValue([])
  vi.mocked(api.hubSuggest).mockImplementation(async q => q === 'лепс' ? [leps] : [other])
  fireEvent.change(input, { target: { value: 'ktgc' } })
  await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }) })
  expect(screen.getByRole('button', { name: 'Исполнитель: Григорий Лепс' })).toBeTruthy()
  expect(document.querySelectorAll('.search-result')).toHaveLength(1)
})

it('явный артист важнее популярности, карточка открывает страницу без проигрывания', async () => {
  expect(await lookup('рюмка другой', [leps, other])).toContain('Другой')
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Исполнитель: Другой' })) })
  expect(document.querySelector('.big')?.textContent).toContain('Другой')
  expect(play).not.toHaveBeenCalled()
})

it('профиль из поиска возвращается на страницу поиска кнопкой Назад', async () => {
  await lookup('рюмка другой', [leps, other])
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Исполнитель: Другой' })) })
  expect(screen.getByRole('dialog', { name: 'Другой' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Назад' }))
  expect(screen.queryByRole('dialog', { name: 'Другой' })).toBeNull()
  expect(screen.getByText('Результаты')).toBeTruthy()
})

async function openVersions() {
  const input = await start()
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  const original = { ...hit, title: 'So Soo', artist: 'Alpha, Beta' }
  const remix = { ...hit, id: 'ym:45', title: 'So Soo (Slowed)', artist: 'Gamma, Delta' }
  vi.mocked(api.searchSongsDeep).mockResolvedValue([])
  vi.mocked(api.hubSearch).mockResolvedValue([original, remix])
  vi.mocked(api.hubSearchYT).mockResolvedValue([])
  fireEvent.keyDown(input, { key: 'Enter' })
  fireEvent.click(await screen.findByText('So Soo'))
  fireEvent.click(await screen.findByLabelText('Все версии: So Soo'))
  await screen.findByText(/версий: 2/)
  vi.mocked(HTMLMediaElement.prototype.play).mockClear()
  return Array.from(document.querySelectorAll<HTMLElement>('.track'))
}

it('возвращает в Мою волну выбранную вторую версию с её исполнителями', async () => {
  const rows = await openVersions()
  fireEvent.click(within(rows[1]).getByText('So Soo (Slowed)'))
  fireEvent.click(screen.getByRole('button', { name: 'Назад' }))
  fireEvent.click(screen.getByRole('button', { name: 'Моя волна' }))
  expect(await screen.findByRole('heading', { name: 'So Soo (Slowed)' })).toBeTruthy()
  expect(document.querySelector('.seed-pill')?.textContent).toContain('Gamma, Delta — So Soo (Slowed)')
})

it('каталог показывается сразу и не ждёт зависший YouTube-поиск', async () => {
  const input = await start()
  vi.mocked(api.searchSongsDeep).mockResolvedValue([])
  vi.mocked(api.hubSearch).mockResolvedValue([hit])
  vi.mocked(api.hubSearchYT).mockReturnValue(new Promise(() => {}))
  fireEvent.change(input, { target: { value: 'So Soo Remix' } })
  await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }) })
  expect(await screen.findByText('So Soo Remix')).toBeTruthy()
  expect(screen.getByText('Найдено треков: 1')).toBeTruthy()
})


it('показывает отдельные кнопки артистов в шапке и версиях без запуска строки', async () => {
  const rows = await openVersions()
  const names = (el: Element) => Array.from(el.querySelectorAll('.artist-link button'), b => b.textContent)
  expect(names(document.querySelector('.song-hero')!)).toEqual(['Alpha', 'Beta'])
  expect(rows.map(names)).toEqual([['Alpha', 'Beta'], ['Gamma', 'Delta']])
  const artist = within(rows[1]).getByRole('button', { name: 'Delta' })
  fireEvent.keyDown(artist, { key: 'Enter' })
  await act(async () => { fireEvent.click(artist) })
  expect(document.querySelector('.big')?.textContent).toContain('Delta')
  expect(document.querySelector('.now-title')?.textContent).toBe('So Soo')
  expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled()
})

it('Enter сохраняет запрос и выдачу только в Поиске; локальный трек не предлагается скачать', async () => {
  const input = await start()
  fireEvent.keyDown(input, { key: 'Enter' })
  await screen.findByText('So Funk')
  expect(Array.from(document.querySelectorAll('.track-title'), x => x.textContent)).toEqual(['So Soo', 'So Soo Remix', 'So Funk'])
  const local = within(screen.getByText('So Soo').closest('.track')! as HTMLElement)
  expect(local.queryByText('Скачать')).toBeNull()
  fireEvent.click(local.getByRole('button', { name: 'Действия: So Soo' }))
  expect(screen.getByRole('menu')).toBeTruthy()
  fireEvent.keyDown(document, { key: 'Escape' })
  fireEvent.click(screen.getByRole('button', { name: 'Моя волна' }))
  expect(input.value).toBe('')
  fireEvent.click(screen.getByRole('button', { name: 'Поиск' }))
  expect(input.value).toBe('So Soo')
  expect(screen.getByText('So Soo Remix')).toBeTruthy()
  expect(api.hubSearch).toHaveBeenCalledTimes(1)
})

it('face лиза: официальный ролик Face Music есть в подсказках и первый в выдаче', async () => {
  const input = await start()
  const face = { id:'yt:XBayAWPvqPc', artist:'Face Music', title:'FACE – Лиза (prod. by NVSTY BEAST)', source:'youtube', duration:181 }
  vi.mocked(api.searchSongsDeep).mockResolvedValue([])
  vi.mocked(api.hubSuggest).mockResolvedValue([{ id:'dz:1', artist:'Face', title:'Занят', duration:180 }])
  vi.mocked(api.hubSearch).mockResolvedValue([
    { id:'dz:2', artist:'BROCKHAMPTON', title:'FACE', duration:180 } as any,
    { id:'dz:3', artist:'антон не даня', title:'лиза', duration:180 } as any,
  ])
  vi.mocked(api.hubSearchYT).mockResolvedValue([
    face,
    { id:'yt:b1', artist:'reserviwe', title:'FACE - ЛИЗА (текст песни)', duration:180 },
  ])
  fireEvent.change(input, { target: { value: 'face лиза' } })
  expect(await screen.findByText('FACE – Лиза (prod. by NVSTY BEAST)')).toBeTruthy()
  await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }) })
  await waitFor(() => expect(document.querySelector('.search-result .track-title')?.textContent).toBe('FACE – Лиза (prod. by NVSTY BEAST)'))
  expect(document.querySelector('.search-result')?.textContent).toContain('Face Music')
})

it('настройки показывают выбор своего цвета и не дублируют эквалайзер', async () => {
  await start()
  fireEvent.click(screen.getAllByRole('button', { name: 'Настройки' })[0])
  const panel = within(screen.getByRole('dialog', { name: 'Настройки' }))
  const help = panel.getByLabelText('Плавное начало: подсказка')
  fireEvent.click(help)
  expect(panel.getByRole('tooltip').textContent).toContain('громкость плавно поднимается')
  fireEvent.blur(help)
  expect(panel.queryByRole('tooltip')).toBeNull()
  const fade = panel.getByRole('switch', { name: 'Плавное начало' })
  expect(fade.getAttribute('aria-checked')).toBe('false')
  fireEvent.click(fade)
  expect(fade.getAttribute('aria-checked')).toBe('true')
  fireEvent.click(fade)
  expect(fade.getAttribute('aria-checked')).toBe('false')
  fireEvent.mouseEnter(panel.getByLabelText('Качество звука: подсказка'))
  expect(panel.getByRole('tooltip').textContent).toContain('трафик')
  fireEvent.click(panel.getByRole('button', {name:'Свой цвет'}))
  const hex = panel.getByRole('textbox')
  fireEvent.change(hex, {target:{value:'#000000'}})
  expect(document.documentElement.style.getPropertyValue('--accent-ink')).toBe('#fff')
  fireEvent.change(hex, {target:{value:'#32aabb'}})
  expect(document.documentElement.style.getPropertyValue('--accent-ink')).toBe('#141317')
  expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#32aabb')
  expect(localStorage.getItem('mango.accent')).toBe('#32aabb')
  expect(panel.queryByText('Эквалайзер')).toBeNull()
  fireEvent.click(panel.getByLabelText('Акцент: Лаванда'))
  expect(localStorage.getItem('mango.accent')).toBe('#a78bfa')
})

it('блокирует меню браузера на фоне и ползунке, но не в поиске', async () => {
  const input = await start()
  expect(fireEvent.contextMenu(document.body)).toBe(false)
  expect(fireEvent.contextMenu(screen.getByLabelText('Громкость'))).toBe(false)
  expect(screen.queryByRole('menu')).toBeNull()
  expect(fireEvent.contextMenu(input)).toBe(true)
})

it('подсказки не исчезают при переходе мышью и открытии меню по ПКМ или ⋯', async () => {
  const input = await start()
  const title = await screen.findByText('So Soo Remix')
  fireEvent.mouseLeave(input)
  expect(title.isConnected).toBe(true)
  fireEvent.contextMenu(title)
  expect(screen.getByRole('menu')).toBeTruthy()
  fireEvent.keyDown(document, { key: 'Escape' })
  fireEvent.click(screen.getByRole('button', { name: 'Действия: So Soo Remix' }))
  expect(screen.getByRole('menu')).toBeTruthy()
  expect(title.isConnected).toBe(true)
})

it('не подменяет выбранную подсказку запоздалым ответом предыдущего поиска', async () => {
  const input = await start()
  let finish!: (rows: api.HubMedia[]) => void
  vi.mocked(api.hubSearch).mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }) })
  fireEvent.change(input, { target: { value: 'Remix' } })
  fireEvent.click(await screen.findByText('So Soo Remix'))
  await act(async () => { finish([{ ...hit, title: 'Поздний трек' }]) })
  expect(screen.queryByText('Поздний трек')).toBeNull()
  expect(screen.getByText('So Soo Remix')).toBeTruthy()
  expect(input.value).toBe('Remix')
})

it('запускает запрос из истории с выбранным текстом, не с предыдущим значением', async () => {
  const input = await start()
  fireEvent.change(input, { target: { value: '' } })
  fireEvent.click(screen.getByText('Моя история'))
  await screen.findByText('So Funk')
  expect(api.hubSearch).toHaveBeenCalledWith('Моя история', expect.any(Function))
})

it('подсказка без Enter поднимает реальный запрос, без дубликата другого регистра', async () => {
  const save = vi.spyOn(api,'hubSearchAdd').mockResolvedValue('')
  const input = await start()
  expect(save).not.toHaveBeenCalled()
  fireEvent.click(await screen.findByText('So Soo Remix'))
  await act(async () => {})
  expect(save).toHaveBeenCalledWith('So Soo')
  fireEvent.focus(input)
  fireEvent.change(input,{target:{value:' so soo '}})
  fireEvent.click(await screen.findByText('So Soo Remix',{selector:'.sugg-title'}))
  fireEvent.focus(input)
  fireEvent.change(input,{target:{value:''}})
  expect([...document.querySelectorAll('.sugg-title')].map(x=>x.textContent)).toEqual(['so soo','Моя история'])
})

it('MUSIC FOR SPORT: при пустом топе показывает треки в профиле без открытия альбома', async () => {
  const input = await start()
  const artist = { id: 1113699, name: 'MUSIC FOR SPORT' }
  const album = { id: 996483921, title: 'Vocalized', cover_medium: 'https://img.test/vocalized.jpg' }
  const track = { id: 4058985041, title: 'Sunset Viewpoint', artist, readable: true }
  vi.spyOn(api,'hubSearchAdd').mockResolvedValue('')
  vi.mocked(api.hubSuggest).mockResolvedValue([{ ...hit, artist: artist.name, title: 'Тренировка' }])
  vi.mocked(api.hubSearch).mockResolvedValue([])
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const path = new URL(url, location.href).pathname
    const data = path === '/search/artist' ? [artist] : path === '/artist/1113699/top' ? [] :
      path === '/artist/1113699/albums' ? [album, { ...album, id: 996483941, title: 'Good Vibes' }] :
      path === '/album/996483921/tracks' ? [track, { ...track, id: 2, title: 'Чужой', artist: { ...artist, id: 99 } }] :
      path === '/album/996483941/tracks' ? [track, { ...track, id: 3, title: 'Второй релиз' }] : []
    return { ok: true, json: async () => ({ data }) }
  }))
  fireEvent.change(input, { target: { value: artist.name } })
  fireEvent.click(await screen.findByLabelText('Исполнитель: MUSIC FOR SPORT'))
  const profile = within(await screen.findByRole('dialog', { name: artist.name }))
  expect(await profile.findByText('Vocalized')).toBeTruthy()
  expect(await profile.findByText('Второй релиз')).toBeTruthy()
  expect(profile.getAllByText('Sunset Viewpoint')).toHaveLength(1)
  expect(profile.queryByText('Чужой')).toBeNull()
  expect(profile.queryByText('Не удалось загрузить · Повторить')).toBeNull()
})

it('артист из подсказки сохраняет запрос, песня начинает волну с обложкой XL и откатом', async () => {
  const save = vi.spyOn(api,'hubSearchAdd').mockResolvedValue('')
  const input = await start()
  vi.spyOn(HTMLMediaElement.prototype,'play').mockResolvedValue(undefined)
  vi.spyOn(HTMLMediaElement.prototype,'load').mockImplementation(()=>{})
  const album={title:'Record',cover_medium:'https://img.test/small.jpg',cover_xl:'https://img.test/large.jpg'}
  const artist={id:12,name:'Группа'}
  vi.stubGlobal('fetch',vi.fn(async (u: string) => ({ok:true,json:async()=>({data:String(u).includes('search/artist')?[artist]:String(u).includes('/top?')?[{id:17,title:'Сингл',artist,album,duration:120}]:[]})})))
  fireEvent.change(input,{target:{value:' группа '}})
  fireEvent.click(await screen.findByLabelText('Исполнитель: Группа'))
  const track = await screen.findByText('Сингл')
  expect(save).toHaveBeenCalledWith('группа')
  fireEvent.click(track)
  expect(document.querySelector('.big-art img')?.getAttribute('src')).toBe(api.hubImg(album.cover_xl))
  expect(document.querySelector('.now-cover img')?.getAttribute('src')).toBe(api.hubImg(album.cover_medium))
  fireEvent.error(document.querySelector('.big-art img')!)
  expect(document.querySelector('.big-art img')?.getAttribute('src')).toBe(api.hubImg(album.cover_medium))
  expect(document.querySelector('.seed-pill')?.textContent).toContain('Сингл')
})
