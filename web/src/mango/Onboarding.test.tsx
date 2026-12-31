import { act, fireEvent, render, screen, waitFor, cleanup, within } from '@testing-library/react'
import { it, expect, vi, afterEach } from 'vitest'
import Onboarding from './Onboarding'
import { hubCall, ymLogin, ymStatus } from '../api'

vi.mock('../api', () => ({
  hubCall: vi.fn(),
  hubImg: (u?: string) => u ? 'http://127.0.0.1:4540/img?u=' + encodeURIComponent(u) : '',
  ymStatus: vi.fn(async () => ({authed:true,state:'ok'})),
  ymLogin: vi.fn(),
  createPlaylist: async () => ({playlist:{id:'new'}}),
}))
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
  fireEvent.click(screen.getByText('Выбрать жанры и артистов'))
  fireEvent.click(await screen.findByRole('button', { name: /Synth, треков/ }))
  fireEvent.click(screen.getByRole('button', { name: 'К артистам' }))
  fireEvent.click(screen.getByRole('button', { name: 'К песням' }))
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
  fireEvent.click(screen.getByText('Выбрать жанры и артистов'))
  const chip = await screen.findByRole('button', { name: 'Убрать жанр synth pop' })
  fireEvent.click(chip)
  expect(screen.queryByRole('button', { name: 'Убрать жанр synth pop' })).toBeNull()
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
  expect(screen.getByText('Выбрать жанры и артистов')).toBeTruthy()
  expect(invoke.mock.calls).toEqual([['inspect_profile_archive']])
  expect(done).not.toHaveBeenCalled()
  expect(prepare).not.toHaveBeenCalled()
})
it('один жанр и конкретная запись готовят первую волну без автопрослушивания',async()=>{
  const {done,prepare}=setup()
  await chooseSynth()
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
  await chooseSynth()
  fireEvent.click(screen.getByText('Собрать волну'))
  await screen.findByRole('alert',{}, {timeout:2500})
  expect(prepare).not.toHaveBeenCalled(); expect(done).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Пропустить и слушать')); expect(done).toHaveBeenCalledWith(null)
})
it('просканированные плейлисты сразу дают собрать первую волну без ручного выбора', async () => {
  const { done } = setup(true, true)
  const base = vi.mocked(hubCall).getMockImplementation()!
  vi.mocked(hubCall).mockImplementation(async (path, ...rest) => {
    if (path === '/onboarding/collections') return JSON.stringify({
      lists: [{ title: 'Мой плейлист', url: 'https://music.yandex.ru/users/1/playlists/3', liked: false }],
      playlistSync: { tracks: 120, playlists: 2 },
    })
    return base(path, ...rest)
  })
  fireEvent.click(screen.getByText('Перенести из Яндекс Музыки'))
  await screen.findByText(/Просканировано треков: 120/)
  const submit = screen.getByRole('button', { name: 'Собрать волну' })
  expect(submit).toBeEnabled()
  fireEvent.click(submit)
  await waitFor(() => expect(done).toHaveBeenCalledOnce(), { timeout: 2500 })
  expect(submissions()[0].artists).toEqual([])
})
it('на первом запуске сразу готовит волну и ждёт реального прогресса',async()=>{
  const {done,prepare}=setup(true,true)
  expect(screen.getByRole('dialog',{name:'Просто слушай.'})).toBeTruthy()
  await chooseSynth()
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
  await chooseSynth()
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
  fireEvent.click(screen.getByText('Выбрать жанры и артистов'))
  await waitFor(() => {
    const tile = document.querySelector('.pr-tile') || screen.getAllByText('Synth')[0].closest('button')
    expect(tile?.getAttribute('aria-pressed')).toBe('true')
  })
  expect(vi.mocked(hubCall).mock.calls.some(([p]) => typeof p === 'string' && p.startsWith('/onboarding/tracks?') && new URLSearchParams(p.split('?')[1]).getAll('id').includes('41'))).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'К артистам' }))
  expect((await screen.findAllByText(/SavedBand/)).length).toBeGreaterThan(0)
})

it('старт: две равные карточки выбора, реальные обложки и пропуск', async () => {
  const done = vi.fn()
  vi.stubGlobal('fetch', async (url: unknown) => ({
    ok: true,
    json: async () => String(url).includes('/artists')
      ? { artists: [] }
      : {
          clusters: [
            { id: 5, label: 'Synth', count: 4, cover_url: 'https://img/synth.jpg', samples: [] },
            { id: 6, label: 'Jazz', count: 2, samples: [] },
          ],
        },
  }))
  vi.mocked(hubCall).mockResolvedValue('{"ok":true}')
  const { container } = render(<Onboarding firstRun onDone={done} prepare={async () => true} refresh={vi.fn()} />)
  expect(screen.getByRole('dialog', { name: 'Просто слушай.' })).toBeTruthy()
  const choices = Array.from(container.querySelectorAll<HTMLButtonElement>('.pr-choice'))
  expect(choices).toHaveLength(2)
  expect(choices[0].className).toBe(choices[1].className)
  expect(choices[0].querySelector('.pr-btn-primary')).toBeNull()
  expect(choices[1].querySelector('.pr-btn-primary')).toBeNull()
  expect(screen.queryByRole('button', { name: /Восстановить профиль из \.mango/ })).toBeNull()
  await waitFor(() => expect(container.querySelector('.pr-deck-hero img')?.getAttribute('src')).toBe('http://127.0.0.1:4540/img?u=https%3A%2F%2Fimg%2Fsynth.jpg'))
  expect(container.querySelectorAll('.pr-deck-hero .pr-cover')).toHaveLength(5)
  expect(container.querySelectorAll('.pr-deck-hero .pr-proc').length).toBeGreaterThan(0)
  fireEvent.click(screen.getByRole('button', { name: /Пропустить и слушать/ }))
  expect(done).toHaveBeenCalledWith(null)
})

it('ярлык «Собрать волну» на шаге жанров появляется только при выборе и отправляет один запрос', async () => {
  const { done, prepare } = setup(true, true)
  fireEvent.click(screen.getByText('Выбрать жанры и артистов'))
  const tile = await screen.findByRole('button', { name: /Synth, треков/ })
  expect(screen.queryByRole('button', { name: 'Собрать волну' })).toBeNull()
  fireEvent.click(tile)
  expect(screen.getAllByRole('button', { name: 'Собрать волну' })).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: 'Собрать волну' }))
  await waitFor(() => expect(done).toHaveBeenCalledWith(expect.objectContaining({ clusterIds: [5] })), { timeout: 2500 })
  expect(submissions()).toHaveLength(1)
  expect(prepare).toHaveBeenCalledOnce()
})

it('ярлык «Собрать волну» на шаге артистов работает без жанров', async () => {
  const { done } = setup(true, true)
  fireEvent.click(screen.getByText('Выбрать жанры и артистов'))
  fireEvent.click(await screen.findByRole('button', { name: 'К артистам' }))
  expect(screen.queryByRole('button', { name: 'Собрать волну' })).toBeNull()
  const input = await screen.findByLabelText('Имя исполнителя')
  fireEvent.change(input, { target: { value: 'Кино' } })
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(screen.getAllByRole('button', { name: 'Собрать волну' })).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: 'Собрать волну' }))
  await waitFor(() => expect(done).toHaveBeenCalledWith(expect.objectContaining({ artists: ['Кино'], clusterIds: [] })), { timeout: 2500 })
  expect(submissions()).toHaveLength(1)
})

it('подсказки артистов показывают реальные счётчики, «уже в волне» и удаляются из титров', async () => {
  vi.stubGlobal('fetch', async (url: unknown) => ({
    ok: true,
    json: async () => {
      const u = String(url)
      if (u.includes('/onboarding/clusters')) return { clusters: [{ id: 5, label: 'Synth', samples: [] }] }
      if (u.includes('/artists')) return { artists: [{ name: 'Кино', count: 42 }] }
      return {}
    },
  }))
  vi.mocked(hubCall).mockResolvedValue('{"ok":true}')
  render(<Onboarding firstRun onDone={vi.fn()} prepare={async () => true} refresh={vi.fn()} />)
  fireEvent.click(screen.getByText('Выбрать жанры и артистов'))
  fireEvent.click(await screen.findByRole('button', { name: 'К артистам' }))
  const input = await screen.findByLabelText('Имя исполнителя') as HTMLInputElement
  fireEvent.change(input, { target: { value: 'Ки' } })
  const option = await screen.findByRole('option', { name: /Кино.*42 трека/ })
  fireEvent.mouseDown(option)
  const cast = screen.getByRole('complementary', { name: 'В твоей волне' })
  expect(within(cast).getByText('Кино')).toBeTruthy()
  fireEvent.change(input, { target: { value: 'Ки' } })
  expect(await screen.findByText('уже в волне')).toBeTruthy()
  fireEvent.click(within(cast).getByRole('button', { name: 'Убрать Кино' }))
  expect(within(cast).queryByText('Кино')).toBeNull()
})

it('финал «Премьеры»: обложки выбранного жанра и каталога, переход в приложение', async () => {
  const done = vi.fn(), prepare = vi.fn(async () => true)
  const track = { id: 41, artist: 'A', title: 'Song', preview: '' }
  vi.stubGlobal('fetch', async (url: unknown) => ({
    ok: true,
    json: async () => {
      const u = String(url)
      if (u.includes('/onboarding/clusters')) return {
        clusters: [
          { id: 5, label: 'Synth', count: 4, cover_url: 'https://img/synth.jpg', samples: [track] },
          { id: 6, label: 'Jazz', count: 2, cover_url: 'https://img/jazz.jpg', samples: [] },
          { id: 7, label: 'Rock', count: 1, cover_url: 'https://img/rock.jpg', samples: [] },
        ],
      }
      if (u.includes('/onboarding/tracks')) return { tracks: [track] }
      return { artists: [] }
    },
  }))
  vi.mocked(hubCall).mockImplementation(async path => {
    if (path === '/onboarding/progress') return JSON.stringify({ saved: true, running: false, requestId: submissions().at(-1)?.requestId })
    return '{"ok":true}'
  })
  const { container } = render(<Onboarding firstRun onDone={done} prepare={prepare} refresh={vi.fn()} />)
  fireEvent.click(screen.getByText('Выбрать жанры и артистов'))
  fireEvent.click(await screen.findByRole('button', { name: /Synth, треков/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Собрать волну' }))
  expect(screen.getByRole('heading', { name: 'Премьера начинается.' })).toBeTruthy()
  expect(screen.getByText('Сохраняем твой выбор…')).toBeTruthy()
  expect(container.querySelectorAll('.pr-deck-finale .pr-cover')).toHaveLength(4)
  const imgs = Array.from(container.querySelectorAll('.pr-deck-finale img')).map(i => i.getAttribute('src'))
  expect(imgs).toEqual([
    'http://127.0.0.1:4540/img?u=https%3A%2F%2Fimg%2Fsynth.jpg',
    'http://127.0.0.1:4540/img?u=https%3A%2F%2Fimg%2Fjazz.jpg',
    'http://127.0.0.1:4540/img?u=https%3A%2F%2Fimg%2Frock.jpg',
  ])
  expect(container.querySelectorAll('.pr-deck-finale .pr-proc')).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: /Перейти в приложение/ }))
  expect(done).toHaveBeenCalledWith(null)
  expect(prepare).not.toHaveBeenCalled()
})
