import {act,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {it,expect,vi} from 'vitest'
import {YouTubeImport} from './YouTubeImport'
import {hubCall,createPlaylist,hubSearch,searchSongs,streamUrl} from '../api'
vi.mock('../api',()=>({hubCall:vi.fn(),hubSearch:vi.fn(async()=>[{id:'cat:1',artist:'A',title:'B'}]),createPlaylist:vi.fn(),searchSongs:vi.fn(),streamUrl:vi.fn((id:string)=>'/local/'+id)}))
it('waits for analysis and confirmation, preserves preview across tabs',async()=>{
  vi.mocked(hubCall).mockResolvedValueOnce('{"id":"a"}').mockResolvedValueOnce(JSON.stringify({state:'done',result:{title:'Songs',rows:[{index:0,label:'A — B'}]}}))
  const props={playlists:[],onRefresh:vi.fn()}
  const view=render(<YouTubeImport {...props} visible />)
  fireEvent.change(screen.getByRole('textbox'),{target:{value:'https://youtu.be/abcdefghijk?list=PL123'}})
  expect(screen.getByText('Весь плейлист')).toBeTruthy()
  expect(hubCall).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Анализировать'))
  await screen.findByText('Импортировать · 1')
  view.rerender(<YouTubeImport {...props} visible={false} />)
  view.rerender(<YouTubeImport {...props} visible />)
  expect(screen.getByText('Импортировать · 1')).toBeTruthy()
  expect(createPlaylist).not.toHaveBeenCalled()
})

it('previews only matching local songs, without choosing a replacement until clicked',async()=>{
  const play=vi.spyOn(HTMLMediaElement.prototype,'play').mockResolvedValue(undefined)
  const pause=vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{})
  try {
    vi.mocked(hubCall).mockResolvedValueOnce('{"id":"b"}').mockResolvedValueOnce(JSON.stringify({state:'done',result:{title:'Mix',rows:[{index:0,label:'A — B'}]}}))
    vi.mocked(hubSearch).mockResolvedValueOnce([{id:'1',artist:'A',title:'B',duration:100,preview:'https://example.org/preview'},{id:'2',artist:'A',title:'C',duration:95}])
    const local={id:'local-c',artist:'A',title:'C',duration:95}
    vi.mocked(searchSongs).mockImplementation(async q=>q==='b'?[{id:'local-b',artist:'A',title:'B',duration:100}]:[{id:'other',artist:'A',title:'C (Remix)',duration:95},{id:'wrong',artist:'A',title:'C',duration:110}])
    const props={playlists:[],onRefresh:vi.fn()}
    const view=render(<YouTubeImport {...props} visible />)
    fireEvent.change(screen.getByRole('textbox'),{target:{value:'https://youtu.be/abcdefghijk'}})
    fireEvent.click(screen.getByText('Анализировать'))
    fireEvent.click(await screen.findByRole('button',{name:'Слушать A — B'}))
    await screen.findByRole('button',{name:'Остановить A — B'})
    expect(streamUrl).toHaveBeenCalledWith('local-b')
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByText('Заменить'))
    const unavailable=await screen.findByRole('button',{name:'Нет в медиатеке A — C'})
    vi.mocked(searchSongs).mockResolvedValueOnce([local])
    fireEvent.click(unavailable)
    expect(play).toHaveBeenCalledTimes(1)
    expect(pause).toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('button',{name:'Слушать A — C'}))
    await screen.findByRole('button',{name:'Остановить A — C'})
    expect(streamUrl).toHaveBeenCalledWith('local-c')
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false)
    vi.mocked(searchSongs).mockResolvedValueOnce([local,{...local,id:'duplicate'}])
    fireEvent.click(screen.getByRole('button',{name:/^A — C 01:35/}))
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true)
    const duplicate=await screen.findByRole('button',{name:'Нет в медиатеке A — C'})
    expect(play).toHaveBeenCalledTimes(2)
    let resolveSearch!:(songs:typeof local[])=>void
    vi.mocked(searchSongs).mockReturnValueOnce(new Promise(resolve=>{resolveSearch=resolve}))
    fireEvent.click(duplicate)
    view.rerender(<YouTubeImport {...props} visible={false} />)
    await act(async()=>resolveSearch([local]))
    expect(play).toHaveBeenCalledTimes(2)
    view.unmount()
  } finally {play.mockRestore();pause.mockRestore()}
})
it('shows library availability before playback even for uploader credits and rounded durations',async()=>{
  vi.mocked(hubCall).mockResolvedValueOnce('{"id":"c"}').mockResolvedValueOnce(JSON.stringify({state:'done',result:{title:'Mix',rows:[{index:0,label:'A — B',seconds:0}],duration:100}}))
  vi.mocked(hubSearch).mockResolvedValueOnce([{id:'1',artist:'A',title:'B (Official Audio)',duration:100}])
  vi.mocked(searchSongs).mockResolvedValue([{id:'local',artist:'A',title:'B',duration:103}])
  render(<YouTubeImport playlists={[]} onRefresh={vi.fn()} visible />)
  fireEvent.change(screen.getByRole('textbox'),{target:{value:'https://youtu.be/abcdefghijk'}})
  fireEvent.click(screen.getByText('Анализировать'))
  expect((await screen.findByTitle('Доступно в медиатеке') as HTMLButtonElement).disabled).toBe(false)
})

it('Яндекс переносится как YouTube: превью треков, галочки совпадений и добавление в плейлист без диалога онлайн/скачать',async()=>{
  vi.mocked(hubSearch).mockReset()
  vi.mocked(hubSearch).mockImplementation(async q=>q.includes('D')?[{id:'cat:2',artist:'C',title:'D',duration:120}]:[{id:'cat:1',artist:'A',title:'B',duration:100}])
  vi.mocked(searchSongs).mockResolvedValue([])
  vi.mocked(hubCall).mockReset()
  vi.mocked(hubCall).mockImplementation(async (path:string)=>{
    if(path==='/ym-import-preview') return JSON.stringify({
      title:'YM Mix',sourceId:'ym:777',count:2,missing:[],
      tracks:[{id:'11',artist:'A',title:'B',duration:100,cover:'https://img/1.jpg'},{id:'12',artist:'C',title:'D',duration:120,cover:'https://img/1.jpg'}],
    })
    if(path==='/catalog-playlists') return JSON.stringify({playlists:[]})
    if(path==='/catalog-playlists/new/tracks' || path.endsWith('/tracks')) return JSON.stringify({ok:true})
    return JSON.stringify({ok:true})
  })
  vi.mocked(createPlaylist).mockReset()
  vi.mocked(createPlaylist).mockResolvedValue({playlist:{id:'new1'}} as any)
  const view=render(<YouTubeImport playlists={[{id:'cat:p9',name:'Цель',songCount:0} as any]} onRefresh={vi.fn()} visible />)
  fireEvent.click(screen.getByRole('button',{name:'Яндекс'}))
  const input=screen.getByRole('textbox',{name:'Ссылка Яндекса'})
  fireEvent.change(input,{target:{value:'https://music.yandex.ru/users/u/playlists/1001'}})
  fireEvent.click(screen.getByText('Анализировать'))

  expect(await screen.findByText('Импортировать · 2')).toBeTruthy()
  expect(screen.getByText('Выбрано 2 из 2')).toBeTruthy()
  expect(screen.getAllByText('Точное совпадение').length).toBe(2)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.queryByText('Как перенести плейлист?')).toBeNull()
  expect(vi.mocked(hubCall).mock.calls.some(([p])=>p==='/youtube-import/preview')).toBe(false)

  fireEvent.click(screen.getByText('Импортировать · 2'))
  await screen.findByText(/Добавлено: 2|Импортировано: 2|Готово/)
  expect(vi.mocked(hubCall).mock.calls.some(([p])=>String(p).includes('/tracks'))).toBe(true)
  view.unmount()
})

it('локальный текстовый треклист можно загрузить из .txt файла в режим «Текст» и подтвердить импорт',async()=>{
  vi.mocked(hubCall).mockReset()
  vi.mocked(hubCall).mockImplementation(async (path:string, body?:string)=>{
    if(path==='/youtube-import/preview') {
      const parsed=JSON.parse(body||'{}')
      expect(parsed.scope).toBe('text')
      return '{"id":"txt-1"}'
    }
    if(path.includes('/youtube-import/status')) {
      return JSON.stringify({state:'done',result:{title:'Мой плейлист',rows:[{index:0,label:'A — B'},{index:1,label:'C — D'}]}})
    }
    return JSON.stringify({ok:true})
  })
  vi.mocked(hubSearch).mockImplementation(async q=>q.includes('D')?[{id:'cat:2',artist:'C',title:'D'}]:[{id:'cat:1',artist:'A',title:'B'}])
  vi.mocked(searchSongs).mockResolvedValue([])
  render(<YouTubeImport playlists={[]} onRefresh={vi.fn()} visible />)
  fireEvent.click(screen.getByRole('button',{name:'Текст'}))
  const fileInput=screen.getByLabelText('Текстовый треклист из файла') as HTMLInputElement
  const file=new File(['A — B\nC — D'],'my-list.txt',{type:'text/plain'})
  fireEvent.change(fileInput,{target:{files:[file]}})
  await waitFor(()=>expect((screen.getByRole('textbox',{name:'Треклист'}) as HTMLTextAreaElement).value.replace(/\r\n/g,'\n')).toBe('A — B\nC — D'))
  fireEvent.click(screen.getByText('Анализировать'))
  expect(await screen.findByText('Импортировать · 2')).toBeTruthy()
})
