import { fireEvent, render, screen, waitFor, cleanup } from '@testing-library/react'
import { it, expect, vi, afterEach } from 'vitest'
import Onboarding from './Onboarding'
import { hubCall } from '../api'

vi.mock('../api', () => ({hubCall: vi.fn(), ymStatus: async () => ({authed:true,state:'ok'}), ymLogin:vi.fn(), createPlaylist:async () => ({playlist:{id:'new'}})}))
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks() })

vi.mock('./FirstRunHardware',()=>({default:({onContinue}:{onContinue:()=>void})=><button onClick={onContinue}>Продолжить на процессоре</button>}))
function setup(saved=true, firstRun=false) {
  const track = {id:41,artist:'A',title:'Song (Nightcore)',preview:'https://example.invalid/preview'}
  const done=vi.fn(), prepare=vi.fn(async()=>true)
  vi.stubGlobal('fetch',async()=>({ok:true,json:async()=>({clusters:[{id:5,label:'Synth',samples:[track]}]})}))
  vi.mocked(hubCall).mockImplementation(async path=>{
    if(path.startsWith('/onboarding/tracks?')) return JSON.stringify({tracks:[track]})
    if(path==='/onboarding/progress') return JSON.stringify({saved,running:false})
    if(path==='/onboarding/collections') return JSON.stringify({lists:[{title:'Мне нравится',url:'https://music.yandex.ru/users/1/playlists/3',liked:true}]})
    if(path==='/ym-import-preview') return JSON.stringify({count:1,title:'Likes',sourceId:'ym:1:3',tracks:[{...track,id:'72'}],matched:[track]})
    if(path==='/catalog-playlists') return JSON.stringify({playlists:[]})
    return '{"ok":true}'
  })
  render(<Onboarding firstRun={firstRun} onDone={done} prepare={prepare} refresh={vi.fn()} />)
  return {done,prepare}
}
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
it('импортирует лайки как онлайн-плейлист и передаёт точный ID каталога',async()=>{
  const {done}=setup()
  fireEvent.click(screen.getByText('Перенести из Яндекс Музыки'))
  const select=await screen.findByLabelText('Коллекция Яндекс Музыки')
  fireEvent.change(select,{target:{value:'https://music.yandex.ru/users/1/playlists/3'}})
  fireEvent.click(screen.getByText('Добавить плейлист'))
  fireEvent.click(await screen.findByText('Собрать волну'))
  await waitFor(()=>expect(done).toHaveBeenCalledWith(expect.objectContaining({likedIds:[41],playlistIds:[]})),{timeout:2500})
  expect(vi.mocked(hubCall).mock.calls.map(c=>c[0])).not.toContain('/ym-import')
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
it('на первом запуске показывает оборудование один раз и ждёт реального прогресса',async()=>{
  const {done,prepare}=setup(true,true)
  expect(screen.getByRole('dialog',{name:'Давай познакомимся с твоей музыкой'})).toBeTruthy()
  fireEvent.click(screen.getByText('Настроить самостоятельно'))
  fireEvent.click(await screen.findByText('Synth'))
  fireEvent.click(screen.getByText('Далее')); fireEvent.click(screen.getByText('Далее'))
  fireEvent.click(screen.getByText('Собрать волну'))
  expect(vi.mocked(hubCall).mock.calls.some(([url])=>url==='/onboarding/choice')).toBe(false)
  const base=vi.mocked(hubCall).getMockImplementation()!
  let polls=0
  vi.mocked(hubCall).mockImplementation(async(url,...rest)=>url==='/onboarding/progress' && !polls++ ? JSON.stringify({running:true,done:2,total:5}) : base(url,...rest))
  prepare.mockResolvedValueOnce(false)
  fireEvent.click(screen.getByText('Продолжить на процессоре'))
  const bar=await screen.findByRole('progressbar',{name:'Анализ исполнителей'},{timeout:2500}) as HTMLProgressElement
  expect([bar.value,bar.max]).toEqual([2,5])
  expect(done).not.toHaveBeenCalled()
  await screen.findByRole('alert',{}, {timeout:2500})
  fireEvent.click(screen.getByText('Собрать волну'))
  expect(screen.queryByText('Продолжить на процессоре')).toBeNull()
  await waitFor(()=>expect(done).toHaveBeenCalledOnce(),{timeout:2500})
})
it('после переноса Яндекса тоже ждёт выбора оборудования на первом запуске',async()=>{
  const {done}=setup(true,true)
  fireEvent.click(screen.getByText('Перенести из Яндекс Музыки'))
  fireEvent.change(await screen.findByLabelText('Коллекция Яндекс Музыки'),{target:{value:'https://music.yandex.ru/users/1/playlists/3'}})
  fireEvent.click(screen.getByText('Добавить плейлист'))
  fireEvent.click(await screen.findByText('Собрать волну'))
  fireEvent.click(screen.getByText('Продолжить на процессоре'))
  await waitFor(()=>expect(done).toHaveBeenCalledWith(expect.objectContaining({likedIds:[41]})),{timeout:2500})
})
