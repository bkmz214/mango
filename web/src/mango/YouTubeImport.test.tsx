import {fireEvent,render,screen,waitFor} from '@testing-library/react'
import {beforeEach,it,expect,vi} from 'vitest'
import {YouTubeImport} from './YouTubeImport'
import {hubCall,createPlaylist,hubSearch,hubYtStreamUrl,searchSongs,streamUrl,hubDownload,hubJobs,getAllSongs,addToPlaylist,addCatalogToPlaylist} from '../api'
vi.mock('../api',()=>({
  HUB_BASE:'http://127.0.0.1:4540',
  hubImg:(u?:string)=>u||'',
  hubYtStreamUrl:vi.fn((artist:string,title:string,ytId?:string)=>'http://127.0.0.1:4540/yt-stream?artist='+encodeURIComponent(artist)+'&title='+encodeURIComponent(title)+(ytId?'&ytId='+ytId:'')),
  hubCall:vi.fn(),hubSearch:vi.fn(async()=>[{id:'cat:1',artist:'A',title:'B'}]),hubSearchSC:vi.fn(async()=>[]),hubSearchYT:vi.fn(async()=>[]),createPlaylist:vi.fn(),searchSongs:vi.fn(),streamUrl:vi.fn((id:string)=>'/local/'+id),
  hubDownload:vi.fn(async()=>'job-1'),hubJobs:vi.fn(async()=>[{id:'job-1',status:'done',log:'',title:''}]),
  getAllSongs:vi.fn(async()=>[]),addToPlaylist:vi.fn(async()=>({})),addCatalogToPlaylist:vi.fn(async()=>undefined),
}))
beforeEach(()=>{
  vi.mocked(hubDownload).mockClear().mockResolvedValue('job-1')
  vi.mocked(hubJobs).mockReset().mockResolvedValue([{id:'job-1',status:'done',log:'',title:''}])
  vi.mocked(getAllSongs).mockReset().mockResolvedValue([])
  vi.mocked(searchSongs).mockReset().mockResolvedValue([])
  vi.mocked(addToPlaylist).mockReset().mockResolvedValue({})
  vi.mocked(addCatalogToPlaylist).mockReset().mockResolvedValue(undefined)
})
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
    vi.mocked(streamUrl).mockClear()
    vi.mocked(hubYtStreamUrl).mockClear()
    vi.mocked(hubCall).mockReset().mockResolvedValueOnce('{"id":"b"}').mockResolvedValueOnce(JSON.stringify({state:'done',result:{title:'Mix',rows:[{index:0,label:'A — B'}]}}))
    vi.mocked(hubSearch).mockReset().mockResolvedValue([{id:'1',artist:'A',title:'B',duration:100,preview:'https://example.org/preview'},{id:'2',artist:'A',title:'C',duration:95}])
    vi.mocked(searchSongs).mockReset().mockImplementation(async q=>q==='b'?[{id:'local-b',artist:'A',title:'B',duration:100}]:[])
    const props={playlists:[],onRefresh:vi.fn()}
    const view=render(<YouTubeImport {...props} visible />)
    fireEvent.change(screen.getByRole('textbox'),{target:{value:'https://youtu.be/abcdefghijk?list=PL123'}})
    fireEvent.click(screen.getByText('Анализировать'))
    const listenB=await screen.findByRole('button',{name:'Слушать A — B'})
    await waitFor(()=>expect(listenB.title).toContain('медиатеке —'))
    fireEvent.click(listenB)
    await screen.findByRole('button',{name:'Остановить A — B'})
    expect(streamUrl).toHaveBeenCalledWith('local-b')
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByText('Заменить'))
    // Кандидат A — C не из медиатеки: «Слушать» всё равно активна и играет онлайн через хаб.
    const onlineListen=await screen.findByRole('button',{name:'Слушать A — C'})
    expect((onlineListen as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(onlineListen)
    await screen.findByRole('button',{name:'Остановить A — C'})
    expect(vi.mocked(hubYtStreamUrl)).toHaveBeenCalledWith('A','C',undefined)
    expect(streamUrl).toHaveBeenCalledTimes(1)
    // Прослушивание кандидата не выбирает его заменой и не ставит галочку.
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false)
    fireEvent.click(screen.getByRole('button',{name:/^A — C 01:35/}))
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true)
    // Закрытие вкладки останавливает звук и не вызывает ошибок при поздних ответах поиска.
    view.rerender(<YouTubeImport {...props} visible={false} />)
    expect(pause).toHaveBeenCalled()
    view.unmount()
  } finally {play.mockRestore();pause.mockRestore()}
})
it('shows library availability before playback even for uploader credits and rounded durations',async()=>{
  vi.mocked(hubCall).mockReset().mockResolvedValueOnce('{"id":"c"}').mockResolvedValueOnce(JSON.stringify({state:'done',result:{title:'Mix',rows:[{index:0,label:'A — B',seconds:0}],duration:100}}))
  vi.mocked(hubSearch).mockReset().mockResolvedValue([{id:'1',artist:'A',title:'B (Official Audio)',duration:100}])
  vi.mocked(searchSongs).mockReset().mockResolvedValue([{id:'local',artist:'A',title:'B',duration:103}])
  render(<YouTubeImport playlists={[]} onRefresh={vi.fn()} visible />)
  fireEvent.change(screen.getByRole('textbox'),{target:{value:'https://youtu.be/abcdefghijk?list=PL123'}})
  fireEvent.click(screen.getByText('Анализировать'))
  expect((await screen.findByTitle('В медиатеке — играть локальный файл') as HTMLButtonElement).disabled).toBe(false)
})

it('чистит юникодный заголовок и слушает оригинал YouTube с таймкода главы',async()=>{
  vi.mocked(hubCall).mockReset().mockResolvedValueOnce('{"id":"orig"}').mockResolvedValueOnce(JSON.stringify({
    state:'done',
    videoId:'abcdefghijk',
    result:{title:'Mix',videoId:'abcdefghijk',rows:[{index:0,label:'𝑴𝒊𝒐 — Song (Official Video) • [ 𝑴𝒊𝒐 Edit ] •',seconds:82}]},
  }))
  vi.mocked(hubSearch).mockReset().mockResolvedValue([{id:'1',artist:'Mio',title:'Song',duration:84}])
  vi.mocked(searchSongs).mockReset().mockResolvedValue([])
  vi.mocked(hubYtStreamUrl).mockClear()
  const players:{src:string;currentTime:number;play:()=>Promise<void>;pause:()=>void;removeAttribute:()=>void;onloadedmetadata?:()=>void}[]=[]
  class FakeAudio {
    src=''; currentTime=0; onloadedmetadata?:()=>void; onerror?:()=>void; onended?:()=>void
    constructor(){ players.push(this) }
    play=()=>Promise.resolve()
    pause=()=>{}
    removeAttribute=()=>{}
  }
  vi.stubGlobal('Audio',FakeAudio)
  try {
    render(<YouTubeImport playlists={[]} onRefresh={vi.fn()} visible />)
    fireEvent.change(screen.getByRole('textbox'),{target:{value:'https://youtu.be/abcdefghijk?list=PL123'}})
    fireEvent.click(screen.getByText('Анализировать'))
    expect(await screen.findByText('Mio — Song')).toBeTruthy()
    expect(screen.queryByText(/𝑴𝒊𝒐/)).toBeNull()
    fireEvent.click(await screen.findByRole('button',{name:'Оригинал Mio — Song'}))
    expect(hubYtStreamUrl).toHaveBeenCalledWith('Mio','Song','abcdefghijk')
    expect(players).toHaveLength(1)
    expect(players[0].src).toContain('yt-stream')
    players[0].onloadedmetadata?.()
    expect(players[0].currentTime).toBe(82)
  } finally { vi.unstubAllGlobals() }
})

it('слушает онлайн кандидата по превью через прокси хаба без медиатеки',async()=>{
  vi.mocked(hubCall).mockReset().mockResolvedValueOnce('{"id":"pv"}').mockResolvedValueOnce(JSON.stringify({state:'done',result:{title:'Mix',rows:[{index:0,label:'A — B'}]}}))
  vi.mocked(hubSearch).mockReset().mockResolvedValue([{id:'1',artist:'A',title:'B',duration:100,preview:'https://cdn.example.org/p m.mp3'}])
  vi.mocked(searchSongs).mockReset().mockResolvedValue([])
  const players:{src:string;play:()=>Promise<void>}[]=[]
  class FakeAudio {
    src=''; currentTime=0
    constructor(){ players.push(this) }
    play=()=>Promise.resolve()
    pause=()=>{}
    removeAttribute=()=>{}
  }
  vi.stubGlobal('Audio',FakeAudio)
  try {
    render(<YouTubeImport playlists={[]} onRefresh={vi.fn()} visible />)
    fireEvent.change(screen.getByRole('textbox'),{target:{value:'https://youtu.be/abcdefghijk?list=PL123'}})
    fireEvent.click(screen.getByText('Анализировать'))
    const btn=await screen.findByRole('button',{name:'Слушать A — B'})
    expect((btn as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(btn)
    expect(players).toHaveLength(1)
    expect(players[0].src).toBe('http://127.0.0.1:4540/audio?u='+encodeURIComponent('https://cdn.example.org/p m.mp3'))
    expect(streamUrl).not.toHaveBeenCalledWith(expect.stringContaining('1'))
  } finally { vi.unstubAllGlobals() }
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

it('очищает поисковую строку ручного поиска и не затирает кандидатов пустым ответом',async()=>{
  const raw='ural mountains x она говорит отстань (TikTok Version + Full Remake) • [ 𝑴𝒊𝒐 Akiyama Edit ] •'
  const hit={id:'cat:1',artist:'RevengeREMIX',title:'Ural Mountains x она говорит отстань (Slowed + Bass Boosted)',duration:122}
  vi.mocked(hubCall).mockReset()
  vi.mocked(hubCall).mockImplementation(async path=>path==='/youtube-import/preview'?'{"id":"yt-raw"}':JSON.stringify({state:'done',result:{title:'Ural Edit',rows:[{index:0,label:raw,duration:131}]}}))
  vi.mocked(hubSearch).mockReset()
  vi.mocked(hubSearch).mockImplementation(async q=>q==='ural mountains x она говорит отстань'?[hit]:[])
  vi.mocked(searchSongs).mockResolvedValue([])
  render(<YouTubeImport playlists={[]} onRefresh={vi.fn()} visible />)
  fireEvent.change(screen.getByLabelText('Ссылка YouTube'),{target:{value:'https://www.youtube.com/watch?v=rRU42bX6hZA&list=PL123'}})
  fireEvent.click(screen.getByText('Анализировать'))
  fireEvent.click(await screen.findByRole('button',{name:'Заменить'}))
  const input=screen.getByLabelText('Поиск песни') as HTMLInputElement
  await waitFor(()=>expect(input.value).toBe('ural mountains x она говорит отстань'))
  expect((await screen.findAllByText(/RevengeREMIX — Ural Mountains/)).length).toBeGreaterThan(0)
  fireEvent.change(input,{target:{value:'zzzznoquery'}})
  fireEvent.click(screen.getByRole('button',{name:'Искать'}))
  await screen.findByText(/оставил прежние варианты/)
  expect(screen.getAllByText(/RevengeREMIX — Ural Mountains/).length).toBeGreaterThan(0)
  expect(screen.queryByText('Нет совпадений')).toBeNull()
})

it('одиночная ссылка скачивает ролик напрямую в выбранный плейлист без разбора и каталога',async()=>{
  // В живом Navidrome song.path виртуальный («Артист/Альбом/Трек.mp3») без [yt-…].
  vi.mocked(searchSongs).mockImplementation(async()=>[{id:'nd-song-1',title:'NA LUNA',artist:'nightfxrce, dvspair',path:'nightfxrce/NA LUNA/NA LUNA.mp3'} as any])
  vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>({title:'nightfxrce, dvspair - NA LUNA (Official Video)',author_name:'Channel',thumbnail_url:'https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg'})})))
  try {
    const onRefresh=vi.fn()
    render(<YouTubeImport playlists={[{id:'nd1',name:'Мой плейлист'},{id:'cat:c9',name:'Каталожный',source:'catalog'}]} onRefresh={onRefresh} visible />)
    fireEvent.change(screen.getByRole('textbox'),{target:{value:'https://youtu.be/abcdefghijk'}})
    fireEvent.click(screen.getByLabelText('Добавить в'))
    fireEvent.click(await screen.findByRole('option',{name:'Мой плейлист'}))
    fireEvent.click(screen.getByRole('button',{name:'Скачать и добавить'}))
    await waitFor(()=>expect(vi.mocked(addToPlaylist)).toHaveBeenCalledWith('nd1','nd-song-1'),{timeout:8000})
    expect(hubDownload).toHaveBeenCalledWith(expect.objectContaining({id:'yt:abcdefghijk',artist:'nightfxrce, dvspair',title:'NA LUNA'}))
    expect(hubCall).not.toHaveBeenCalledWith('/youtube-import/preview',expect.anything())
    expect(hubSearch).not.toHaveBeenCalled()
    expect(createPlaylist).not.toHaveBeenCalled()
    expect(onRefresh).toHaveBeenCalled()
    expect(getAllSongs).not.toHaveBeenCalled()
  } finally { vi.unstubAllGlobals() }
},12000)

it('одиночная ссылка создаёт новый плейлист Navidrome и добавляет скачанный файл',async()=>{
  vi.mocked(searchSongs).mockImplementation(async()=>[{id:'nd-new',title:'YouTube RDYrsBm8McM',artist:'YouTube',path:'YouTube/Track/Track.mp3'} as any])
  vi.mocked(createPlaylist).mockReset().mockResolvedValue({playlist:{id:'new-nd'}} as any)
  vi.stubGlobal('fetch',vi.fn(async()=>{throw new Error('oembed down')}))
  try {
    render(<YouTubeImport playlists={[]} onRefresh={vi.fn()} visible />)
    fireEvent.change(screen.getByRole('textbox'),{target:{value:'https://www.youtube.com/watch?v=RDYrsBm8McM'}})
    fireEvent.change(screen.getByLabelText('Название плейлиста'),{target:{value:'Из ссылки'}})
    fireEvent.click(screen.getByRole('button',{name:'Скачать и добавить'}))
    await waitFor(()=>expect(createPlaylist).toHaveBeenCalledWith('Из ссылки',['nd-new']),{timeout:8000})
    expect(hubDownload).toHaveBeenCalledWith(expect.objectContaining({id:'yt:RDYrsBm8McM'}))
  } finally { vi.unstubAllGlobals() }
},12000)

it('пропавшая из списка хаба джоба даёт ошибку, а не вечное ожидание',async()=>{
  vi.useFakeTimers()
  vi.stubGlobal('fetch',vi.fn(async()=>{throw new Error('offline')}))
  vi.mocked(hubJobs).mockReset().mockResolvedValue([])
  try {
    const {downloadSingleVideo}=await import('./youtubeTransfer')
    const p=downloadSingleVideo('abcdefghijk',{name:''},[],new AbortController().signal)
    const check=expect(p).rejects.toThrow(/Загрузка пропала с сервера/)
    await vi.advanceTimersByTimeAsync(17000)
    await check
  } finally {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})

it('ссылка на плейлист в режиме «Весь плейлист» идёт через разбор и не скачивает одиночный ролик',async()=>{
  vi.mocked(hubCall).mockReset().mockResolvedValueOnce('{"id":"pl"}').mockResolvedValueOnce(JSON.stringify({state:'done',result:{title:'Playlist',rows:[{index:0,label:'A — B'}]}}))
  vi.mocked(hubSearch).mockReset().mockResolvedValue([{id:'cat:1',artist:'A',title:'B'}])
  vi.mocked(searchSongs).mockReset().mockResolvedValue([])
  render(<YouTubeImport playlists={[]} onRefresh={vi.fn()} visible />)
  fireEvent.change(screen.getByRole('textbox'),{target:{value:'https://www.youtube.com/watch?v=abcdefghijk&list=PL123'}})
  fireEvent.click(screen.getByText('Весь плейлист'))
  fireEvent.click(screen.getByText('Анализировать'))
  expect(await screen.findByText('Импортировать · 1')).toBeTruthy()
  expect(hubCall).toHaveBeenCalledWith('/youtube-import/preview',JSON.stringify({input:'https://www.youtube.com/watch?v=abcdefghijk&list=PL123',scope:'playlist'}))
  expect(hubDownload).not.toHaveBeenCalled()
})
