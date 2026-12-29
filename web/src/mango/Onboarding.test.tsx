import { act, fireEvent, render, screen, waitFor, cleanup } from '@testing-library/react'
import { it, expect, vi, afterEach } from 'vitest'
import Onboarding from './Onboarding'
import { hubCall, ymLogin, ymStatus } from '../api'

vi.mock('../api', () => ({hubCall: vi.fn(), ymStatus: vi.fn(async () => ({authed:true,state:'ok'})), ymLogin:vi.fn(), createPlaylist:async () => ({playlist:{id:'new'}})}))
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks() })

vi.mock('./FirstRunHardware',()=>({default:({onContinue}:{onContinue:()=>void})=><button onClick={onContinue}>Продолжить на процессоре</button>}))
function setup(saved=true, firstRun=false, style=false) {
  const track = {id:41,artist:'A',title:'Song (Nightcore)',preview:'https://example.invalid/preview'}
  const done=vi.fn(), prepare=vi.fn(async()=>true)
  vi.stubGlobal('fetch',async()=>({ok:true,json:async()=>({clusters:[{id:5,label:'Synth',samples:[track],...(style ? {tag:'synth pop',kind:'style'} : {})}]})}))
  vi.mocked(hubCall).mockImplementation(async path=>{
    if(path.startsWith('/onboarding/tracks?')) return JSON.stringify({tracks:[track]})
    if(path==='/onboarding/progress') return JSON.stringify({saved,running:false,requestId:submissions().at(-1)?.requestId})
    if(path==='/onboarding/collections') return JSON.stringify({lists:[{title:'Мне нравится',url:'https://music.yandex.ru/users/1/playlists/3',liked:true}]})
    if(path==='/ym-import-preview') return JSON.stringify({count:1,title:'Likes',sourceId:'ym:1:3',tracks:[{...track,id:'72'}],matched:[track]})
    if(path==='/catalog-playlists') return JSON.stringify({playlists:[]})
    return '{"ok":true}'
  })
  const {unmount}=render(<Onboarding firstRun={firstRun} onDone={done} prepare={prepare} refresh={vi.fn()} />)
  return {done,prepare,unmount}
}

async function chooseSynth() {
  fireEvent.click(screen.getByText('Настроить самостоятельно'))
  fireEvent.click(await screen.findByRole('button', { name: /Synth, треков/ }))
  fireEvent.click(screen.getByText('Далее')); fireEvent.click(screen.getByText('Далее'))
}

const submissions = () => vi.mocked(hubCall).mock.calls.filter(([url]) => url === '/onboarding/choice').map(([,body]) => JSON.parse(body!))
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

it('передаёт выбранный жанр как стабильный тег, а не номер кластера', async () => {
  const {done} = setup(true, true, true)
  await chooseSynth()
  vi.useFakeTimers()
  fireEvent.click(screen.getByText('Собрать волну'))
  await tick(2000)
  expect(submissions()[0]).toMatchObject({ clusterIds: [], tags: ['synth pop'] })
  expect(done).toHaveBeenCalledOnce()
})

it('показывает и позволяет убрать сохранённый жанр даже без его плитки', async () => {
  vi.stubGlobal('fetch', async () => ({ok:true, json:async()=>({clusters:[{id:9,label:'Другая плитка',samples:[]}]})}))
  vi.mocked(hubCall).mockImplementation(async path => path === '/onboarding/status'
    ? JSON.stringify({ done: true, choice: { clusterIds: [], tags: ['synth pop'], artists: [] } }) : '{}')
  render(<Onboarding onDone={vi.fn()} prepare={async () => true} refresh={vi.fn()} />)
  fireEvent.click(screen.getByText('Настроить самостоятельно'))
  const chip = await screen.findByRole('button', { name: 'synth pop' })
  fireEvent.click(chip)
  expect(screen.queryByRole('button', { name: 'synth pop' })).toBeNull()
})

it('продолжает анализ дольше 42 секунд, несмотря на потерю ответа о прогрессе', async () => {
  const {done,prepare} = setup(true, true)
  await chooseSynth()
  vi.useFakeTimers()
  const finish = Date.now() + 50_000
  const call = vi.mocked(hubCall), base = call.getMockImplementation()!
  let failedRead = false
  call.mockImplementation(async (path, body) => {
    if (!path.startsWith('/onboarding/progress')) return base(path, body)
    if (!failedRead) { failedRead = true; throw new Error('connection lost') }
    return JSON.stringify({ running: Date.now() < finish, saved: Date.now() >= finish, requestId: submissions()[0].requestId })
  })
  fireEvent.click(screen.getByText('Собрать волну'))
  await tick(45_000)
  expect(failedRead).toBe(true)
  expect(screen.queryByText('Изучаем твой музыкальный вкус…')).not.toBeNull()
  expect(prepare).not.toHaveBeenCalled()
  await tick(8000)
  expect(done).toHaveBeenCalledOnce()
  expect(submissions()).toHaveLength(1)
})

it.each([false, true])('повтор анализа меняет ID только при подтверждённом отказе: %s', async confirmed => {
  const {done} = setup(true, true)
  await chooseSynth()
  vi.useFakeTimers()
  const call = vi.mocked(hubCall), base = call.getMockImplementation()!
  call.mockImplementation(async (path, body) => {
    if (submissions().length === 1) {
      if (!confirmed && path === '/onboarding/choice') throw new Error('reply lost')
      if (confirmed && path.startsWith('/onboarding/progress')) return JSON.stringify({running:false, saved:false, requestId: submissions()[0].requestId})
    }
    return base(path, body)
  })
  fireEvent.click(screen.getByText('Собрать волну'))
  await tick(2000)
  expect(screen.queryByRole('alert')).not.toBeNull()
  fireEvent.click(screen.getByText('Собрать волну'))
  await tick(2000)
  const [first, retry] = submissions()
  expect(typeof first.requestId).toBe('string')
  expect(retry.requestId === first.requestId).toBe(!confirmed)
  expect(done).toHaveBeenCalledOnce()
})

it('останавливает опрос анализа при уходе из мастера', async () => {
  const {done,unmount} = setup(true, true)
  await chooseSynth()
  vi.useFakeTimers()
  fireEvent.click(screen.getByText('Собрать волну'))
  await tick(100)
  unmount()
  await tick(10_000)
  expect(vi.mocked(hubCall).mock.calls.some(([p]) => p.startsWith('/onboarding/progress'))).toBe(false)
  expect(done).not.toHaveBeenCalled()
})

it('разрешает перейти в приложение, не дожидаясь анализа', async () => {
  const {done,prepare} = setup(true, true)
  await chooseSynth()
  vi.useFakeTimers()
  fireEvent.click(screen.getByText('Собрать волну'))
  await tick(100)
  const next = screen.queryByRole('button', { name: 'Перейти в приложение' })
  expect(next).not.toBeNull()
  fireEvent.click(next!)
  expect(done).toHaveBeenCalledWith(null)
  expect(prepare).not.toHaveBeenCalled()
})
it('показывает архив до анкеты и возвращает к выбору без замены профиля', async () => {
  const invoke = vi.fn().mockResolvedValue({ fingerprint: 'test', appVersion: '1.2', createdUnix: 1800000000,
    profileBytes: 100, webHistory: 2, onlineLikes: 4, playlists: 3, audioCount: 0, audioBytes: 0 })
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  const {done, prepare} = setup()
  fireEvent.click(screen.getByRole('button', { name: 'Восстановить профиль из .mango' }))
  expect(screen.queryByText('Создать копию')).toBeNull()
  fireEvent.click(screen.getByText('Выбрать архив'))
  fireEvent.click(await screen.findByText('Восстановить из файла'))
  fireEvent.click(screen.getByText('Отмена'))
  fireEvent.click(screen.getByText('К выбору способа'))
  expect(screen.getByText('Настроить самостоятельно')).toBeTruthy()
  expect(invoke.mock.calls).toEqual([['inspect_profile_archive']])
  expect(done).not.toHaveBeenCalled()
  expect(prepare).not.toHaveBeenCalled()
})
it('один жанр и конкретная запись готовят первую волну без автопрослушивания',async()=>{
  const {done,prepare}=setup()
  fireEvent.click(screen.getByText('Настроить самостоятельно'))
  fireEvent.click(await screen.findByText('Synth'))
  fireEvent.click(screen.getByText('Далее')); fireEvent.click(screen.getByText('Далее'))
  fireEvent.click(await screen.findByText('A — Song (Nightcore)'))
  expect(screen.getByText('Фрагмент')).toBeTruthy()
  fireEvent.click(screen.getByText('Собрать волну'))
  await waitFor(()=>expect(done).toHaveBeenCalledWith(expect.objectContaining({clusterIds:[5],trackIds:[41]})),{timeout:2500})
  expect(prepare).toHaveBeenCalledOnce()
})
it.each(['desktop', 'failure', 'web'])('открывает страницу входа: %s', async mode => {
  const url = 'https://ya.ru/device'
  vi.mocked(ymStatus).mockResolvedValueOnce({authed:false})
  vi.mocked(ymLogin).mockResolvedValueOnce({code:'TEST', url})
  const invoke = vi.fn(async () => { if (mode === 'failure') throw new Error('open failed') })
  if (mode !== 'web') vi.stubGlobal('__TAURI_INTERNALS__', {invoke})
  setup()
  fireEvent.click(screen.getByText('Перенести из Яндекс Музыки'))
  fireEvent.click(await screen.findByText('Получить код'))
  const link = await screen.findByRole('link', {name:'Войти в Яндекс'})
  if (mode === 'web') {
    expect(link.getAttribute('href')).toBe(url)
    expect(link.getAttribute('target')).toBe('_blank')
    return
  }
  expect(fireEvent.click(link)).toBe(false)
  expect(invoke.mock.calls).toEqual([['open_yandex_login', {url}]])
  if (mode === 'failure') expect(await screen.findByRole('alert')).toHaveTextContent(url)
  expect(screen.getByText('TEST')).toBeTruthy()
})

it('при частичном импорте сохраняет точный ID и учитывает исполнителя вне каталога',async()=>{
  const {done}=setup()
  const base=vi.mocked(hubCall).getMockImplementation()!
  vi.mocked(hubCall).mockImplementation(async (path,...rest)=>{
    const response=await base(path,...rest)
    if(path!=='/ym-import-preview') return response
    const list=JSON.parse(response)
    return JSON.stringify({...list,count:2,tracks:[...list.tracks,{id:'73',artist:'Outside Catalog',title:'Another Song'}]})
  })
  fireEvent.click(screen.getByText('Перенести из Яндекс Музыки'))
  fireEvent.click(await screen.findByLabelText('Коллекция Яндекс Музыки'))
  fireEvent.click(await screen.findByRole('option',{name:/Мне нравится/}))
  fireEvent.click(screen.getByText('Добавить плейлист'))
  fireEvent.click(await screen.findByText('Подтвердить перенос'))
  fireEvent.click(await screen.findByText('Собрать волну'))
  await waitFor(()=>expect(done).toHaveBeenCalledWith(expect.objectContaining({likedIds:[41],playlistIds:[],artists:['Outside Catalog']})),{timeout:2500})
  expect(vi.mocked(hubCall).mock.calls.map(c=>c[0])).not.toContain('/ym-import')
})
it('не показывает ошибку после успешного переноса без точных совпадений',async()=>{
  setup()
  const base=vi.mocked(hubCall).getMockImplementation()!
  vi.mocked(hubCall).mockImplementation(async (path,...rest)=>{
    const raw=await base(path,...rest)
    return path==='/ym-import-preview' ? JSON.stringify({...JSON.parse(raw),matched:[]}) : raw
  })
  fireEvent.click(screen.getByText('Перенести из Яндекс Музыки'))
  fireEvent.click(await screen.findByLabelText('Коллекция Яндекс Музыки'))
  fireEvent.click(await screen.findByRole('option',{name:/Мне нравится/}))
  fireEvent.click(screen.getByText('Добавить плейлист'))
  fireEvent.click(await screen.findByText('Подтвердить перенос'))
  await screen.findByText(/Добавлено: 1/)
  expect(screen.queryByRole('alert')).toBeNull()
})
it('не объявляет готовность при ошибке профиля и разрешает пропуск',async()=>{
  const {done,prepare}=setup(false)
  fireEvent.click(screen.getByText('Настроить самостоятельно'))
  fireEvent.click(await screen.findByText('Synth'))
  fireEvent.click(screen.getByText('Далее')); fireEvent.click(screen.getByText('Далее'))
  fireEvent.click(screen.getByText('Собрать волну'))
  await screen.findByRole('alert',{}, {timeout:2500})
  expect(prepare).not.toHaveBeenCalled(); expect(done).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Пропустить и начать слушать')); expect(done).toHaveBeenCalledWith(null)
})
it('на первом запуске сразу готовит волну и ждёт реального прогресса',async()=>{
  const {done,prepare}=setup(true,true)
  expect(screen.getByRole('dialog',{name:'Давай познакомимся с твоей музыкой'})).toBeTruthy()
  fireEvent.click(screen.getByText('Настроить самостоятельно'))
  fireEvent.click(await screen.findByText('Synth'))
  fireEvent.click(screen.getByText('Далее')); fireEvent.click(screen.getByText('Далее'))
  fireEvent.click(screen.getByText('Собрать волну'))
  expect(vi.mocked(hubCall).mock.calls.some(([url])=>url==='/onboarding/choice')).toBe(true)
  const base=vi.mocked(hubCall).getMockImplementation()!
  let polls=0
  vi.mocked(hubCall).mockImplementation(async(url,...rest)=>url==='/onboarding/progress' && !polls++
    ? JSON.stringify({running:true,done:2,total:5,requestId:submissions()[0].requestId}) : base(url,...rest))
  prepare.mockResolvedValueOnce(false)
  const bar=await screen.findByRole('progressbar',{name:'Анализ исполнителей'},{timeout:2500}) as HTMLProgressElement
  expect([bar.value,bar.max]).toEqual([2,5])
  expect(done).not.toHaveBeenCalled()
  await screen.findByRole('alert',{}, {timeout:2500})
  fireEvent.click(screen.getByRole('button', {name:'Повторить подбор волны'}))
  expect(screen.queryByText('Продолжить на процессоре')).toBeNull()
  await waitFor(()=>expect(done).toHaveBeenCalledOnce(),{timeout:2500})
  expect(prepare).toHaveBeenCalledTimes(2)
  expect(vi.mocked(hubCall).mock.calls.filter(([path])=>path==='/onboarding/choice')).toHaveLength(1)
})
it('после переноса Яндекса сразу готовит волну без выбора оборудования',async()=>{
  const {done}=setup(true,true)
  fireEvent.click(screen.getByText('Перенести из Яндекс Музыки'))
  fireEvent.click(await screen.findByLabelText('Коллекция Яндекс Музыки'))
  fireEvent.click(await screen.findByRole('option',{name:/Мне нравится/}))
  fireEvent.click(screen.getByText('Добавить плейлист'))
  fireEvent.click(await screen.findByText('Подтвердить перенос'))
  fireEvent.click(await screen.findByText('Собрать волну'))
  expect(screen.queryByText('Продолжить на процессоре')).toBeNull()
  await waitFor(()=>expect(done).toHaveBeenCalledWith(expect.objectContaining({likedIds:[41]})),{timeout:2500})
})

it('после сбоя подбора повторяет только подготовку, не перенос и не сохранение',async()=>{
  const {done,prepare}=setup(true,true)
  prepare.mockRejectedValueOnce(new Error('temporarily unavailable'))
  fireEvent.click(screen.getByText('Перенести из Яндекс Музыки'))
  fireEvent.click(await screen.findByLabelText('Коллекция Яндекс Музыки'))
  fireEvent.click(await screen.findByRole('option',{name:/Мне нравится/}))
  fireEvent.click(screen.getByText('Добавить плейлист'))
  fireEvent.click(await screen.findByText('Подтвердить перенос'))
  fireEvent.click(await screen.findByText('Собрать волну'))
  expect(await screen.findByRole('alert')).toHaveTextContent('Профиль сохранён')
  const callCount=vi.mocked(hubCall).mock.calls.length
  fireEvent.click(screen.getByRole('button',{name:'Повторить подбор волны'}))
  await waitFor(()=>expect(done).toHaveBeenCalledWith(expect.objectContaining({likedIds:[41]})))
  expect(prepare).toHaveBeenCalledTimes(2)
  expect(vi.mocked(hubCall).mock.calls).toHaveLength(callCount)
})

it('после изменения песен сохраняет новый выбор перед подготовкой',async()=>{
  const {done,prepare}=setup()
  prepare.mockResolvedValueOnce(false)
  fireEvent.click(screen.getByText('Настроить самостоятельно'))
  fireEvent.click(await screen.findByText('Synth'))
  fireEvent.click(screen.getByText('Далее')); fireEvent.click(screen.getByText('Далее'))
  fireEvent.click(screen.getByText('Собрать волну'))
  await screen.findByRole('alert')
  expect(screen.getByRole('button',{name:'Повторить подбор волны'})).toBeTruthy()
  fireEvent.click(await screen.findByRole('button',{name:'A — Song (Nightcore)'}))
  expect(screen.queryByRole('button',{name:'Повторить подбор волны'})).toBeNull()
  fireEvent.click(screen.getByText('Собрать волну'))
  await waitFor(()=>expect(done).toHaveBeenCalledWith(expect.objectContaining({trackIds:[41]})))
  const choices=vi.mocked(hubCall).mock.calls.filter(([path])=>path==='/onboarding/choice')
  expect(choices.map(([,body])=>JSON.parse(body!).trackIds)).toEqual([[],[41]])
})

it('повторное добавление того же плейлиста Яндекса (existingId уже есть) всё равно вызывает transferYandex и обновляет его без дубля', async () => {
  setup()
  vi.mocked(hubCall).mockImplementation(async path => {
    if (path === '/ym-import-preview') return JSON.stringify({count:1,title:'Likes',sourceId:'ym:1:3',tracks:[{id:'72',artist:'A',title:'Song (Nightcore)'}],matched:[{id:41,artist:'A',title:'Song (Nightcore)'}]})
    if (path === '/catalog-playlists') return JSON.stringify({playlists:[{id:'pl-existing',name:'Likes',ymSource:'ym:1:3'}]})
    if (path === '/catalog-playlists/yandex') return JSON.stringify({ok:true})
    if (path === '/onboarding/collections') return JSON.stringify({lists:[]})
    return '{"ok":true}'
  })
  fireEvent.click(screen.getByText('Перенести из Яндекс Музыки'))
  const input = await screen.findByPlaceholderText(/music\.yandex|ссылк/i).catch(() => null)
  // Если поле ссылки скрыто за выбором коллекции — вставляем ссылку в доступный текстовый ввод шага.
  const target = input || (screen.getAllByRole('textbox')[0] as HTMLInputElement)
  fireEvent.change(target, { target: { value: 'https://music.yandex.ru/users/1/playlists/3' } })
  fireEvent.click(screen.getByText('Добавить плейлист'))
  fireEvent.click(await screen.findByText('Подтвердить перенос'))
  await waitFor(() => {
    expect(vi.mocked(hubCall).mock.calls.some(([p, body]) => p === '/catalog-playlists/yandex' && JSON.parse(String(body)).id === 'pl-existing')).toBe(true)
  }, { timeout: 3000 })
})

it('первый запуск: проверка песни до записи и перенос всего доступного списка',async()=>{
  setup(true,true)
  const tracks=Array.from({length:1501},(_,i)=>({id:String(i+1),artist:'A',title:`T${i}`}))
  const call=vi.mocked(hubCall), original=call.getMockImplementation()!
  call.mockImplementation(async (path,body)=>path==='/ym-import-preview' && !JSON.parse(body!).kind
    ? JSON.stringify({title:'Микс',sourceId:'ym:2:1',count:tracks.length,tracks,missing:[1],omitted:2}) : original(path,body))
  fireEvent.click(screen.getByText('Перенести из Яндекс Музыки'))
  const song=await screen.findByLabelText('Ссылка на песню')
  fireEvent.change(song,{target:{value:'https://music.yandex.ru/track/72'}})
  fireEvent.click(screen.getByText('Добавить песню'))
  await screen.findByText('A — Song (Nightcore)')
  const sent=()=>call.mock.calls.filter(([p])=>p==='/catalog-playlists/yandex').map(([,body])=>JSON.parse(body!))
  expect(sent()).toHaveLength(0)
  fireEvent.click(screen.getByText('Подтвердить перенос'))
  await screen.findByText('Добавлено: 1')
  expect(sent()[0].sourceId).toBe('ym:individual-songs')
  fireEvent.change(screen.getByLabelText('Ссылка на плейлист'),{target:{value:'https://music.yandex.ru/users/u/playlists/1'}})
  fireEvent.click(screen.getByText('Добавить плейлист'))
  await screen.findByText(/К переносу: 1501 · Пропущено: 3/)
  fireEvent.click(screen.getByText('Подтвердить перенос'))
  await screen.findByText('Добавлено: 1501 · Пропущено: 3')
  expect(sent()[1].tracks).toEqual(tracks)
})

it('публичная ссылка доступна без входа и переносится без скачивания', async () => {
  vi.mocked(ymStatus).mockResolvedValueOnce({authed:false,state:'none'})
  setup(true,true)
  fireEvent.click(screen.getByText('Перенести из Яндекс Музыки'))
  const url = 'https://music.yandex.ru/playlists/12345678-1234-1234-1234-123456789abc'
  fireEvent.change(await screen.findByLabelText('Ссылка на плейлист'), {target:{value:url}})
  fireEvent.click(screen.getByText('Добавить плейлист'))
  fireEvent.click(await screen.findByText('Подтвердить перенос'))
  await screen.findByText('Добавлено: 1')
  expect(screen.getByRole('button', {name:'Собрать волну'})).toBeEnabled()
  const calls = vi.mocked(hubCall).mock.calls.map(([p]) => p)
  expect(calls).not.toContain('/onboarding/collections')
  expect(calls).not.toContain('/ym-import')
})

it('повторная настройка (firstRun=false) предзаполняет кластеры, треки, артистов и лайки из /onboarding/status', async () => {
  const track = {id:41,artist:'A',title:'Song (Nightcore)',preview:'https://example.invalid/preview'}
  const done = vi.fn()
  vi.stubGlobal('fetch', async () => ({ok:true, json:async()=>({clusters:[{id:5,label:'Synth',samples:[track]}]})}))
  vi.mocked(hubCall).mockImplementation(async path => {
    if (path === '/onboarding/status') return JSON.stringify({ done:true, choice:{ clusterIds:[5], artists:['SavedBand'], trackIds:[41], likedIds:[77], playlistIds:[] } })
    if (path.startsWith('/onboarding/tracks?')) return JSON.stringify({ tracks:[track] })
    if (path === '/onboarding/progress') return JSON.stringify({ saved:true, running:false, requestId:submissions().at(-1)?.requestId })
    return '{"ok":true}'
  })
  render(<Onboarding firstRun={false} onDone={done} prepare={vi.fn(async()=>true)} refresh={vi.fn()} />)
  fireEvent.click(screen.getByText('Настроить самостоятельно'))
  await waitFor(() => {
    const tile = document.querySelector('.onb-tile') || screen.getAllByText('Synth')[0].closest('button')
    expect(tile?.getAttribute('aria-pressed')).toBe('true')
  })
  expect(vi.mocked(hubCall).mock.calls.some(([p]) => typeof p === 'string' && p.startsWith('/onboarding/tracks?') && new URLSearchParams(p.split('?')[1]).getAll('id').includes('41'))).toBe(true)
  expect(await screen.findByText(/SavedBand/)).toBeTruthy()
})
