import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { LyricReader } from './App2'

it('точный синхронизированный ответ важнее расхождения версий в поиске', async () => {
  const first={artistName:'Version Fixture',trackName:'Same Title',duration:113,plainLyrics:'Same words',syncedLyrics:'[00:01]Same words'}
  const second={...first,duration:114,syncedLyrics:'[00:08]Same words'}
  vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>[first,second]})))
  const el=document.createElement('audio'); el.currentTime=2
  render(<LyricReader audio={{current:el}} artist={first.artistName} title={first.trackName} duration={113} lookup={async()=>({synced:first.syncedLyrics})}/>)
  expect(await screen.findByRole('button',{name:'Same words',current:true})).toBeTruthy()
  expect(screen.queryByText('Версия записи не определена')).toBeNull()
  expect(screen.queryByText('Примерная синхронизация')).toBeNull()
  expect(screen.queryByRole('button',{name:'Караоке'})).toBeNull()
})

it('при конфликте версий без точного ответа берёт ближайшую по длительности с таймкодами, а не 0:00', async () => {
  const first={artistName:'Version Fixture',trackName:'Same Title',duration:113,plainLyrics:'Same words',syncedLyrics:'[00:01]Same words'}
  const second={...first,duration:114,syncedLyrics:'[00:08]Same words'}
  vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>[first,second]})))
  const el=document.createElement('audio'); el.currentTime=2
  render(<LyricReader audio={{current:el}} artist={first.artistName} title={first.trackName} duration={113} lookup={async()=>null}/>)
  expect(await screen.findByRole('button',{name:'Same words',current:true})).toBeTruthy()
  expect(screen.queryByText('Примерная синхронизация')).toBeNull()
  expect(screen.queryByRole('button',{name:'Караоке'})).toBeNull()
})

it('pauses lyric polling in a hidden window and resyncs immediately on return', async () => {
  const el = document.createElement('audio')
  let hidden = false
  const visibility = vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden)
  const position = vi.spyOn(el, 'currentTime', 'get')
  vi.useFakeTimers()
  try {
    await act(async () => render(<LyricReader audio={{current:el}} artist="Fixture" title="Song" duration={100} lookup={async()=>({synced:'[00:01]First\n[00:10]Second'})}/>))
    act(() => vi.advanceTimersByTime(350))
    expect(position.mock.calls.length).toBeGreaterThan(1)
    hidden = true
    act(() => document.dispatchEvent(new Event('visibilitychange')))
    position.mockClear()
    act(() => vi.advanceTimersByTime(1000))
    expect(position).not.toHaveBeenCalled()
    hidden = false
    act(() => document.dispatchEvent(new Event('visibilitychange')))
    expect(position).toHaveBeenCalledTimes(1)
  } finally {
    cleanup(); vi.useRealTimers(); position.mockRestore(); visibility.mockRestore()
  }
})

it.each([99, undefined, 88])('CONGASYATINA: не переносит текст 88 с на аудио 99 с (карточка %s)',async duration=>{
  const el=document.createElement('audio')
  const hit={artistName:'ASTXR',trackName:'CONGASYATINA',duration:88,plainLyrics:'Текст короткой версии'}
  vi.stubGlobal('fetch',vi.fn(async(url:string)=>({ok:url.includes('lrclib.net'),json:async()=>[hit]})))
  const lookup=async(_:string,__:string,seconds?:number)=>seconds===88 ? {plain:hit.plainLyrics} : null
  await act(async()=>{render(<LyricReader audio={{current:el}} artist="Astxr" title="CONGASYATINA" duration={duration} lookup={lookup}/> )})
  if(duration===88)expect(screen.getByText(hit.plainLyrics)).toBeTruthy()
  Object.defineProperty(el,'duration',{value:99.808})
  await act(async()=>{fireEvent.loadedMetadata(el)})
  expect(screen.queryByText(hit.plainLyrics)).toBeNull()
  expect(screen.getByText('Текст не найден')).toBeTruthy()
})

it.each(['карточка','loadedmetadata','durationchange','готовое аудио'])('снег x mylancore: берёт текст точного релиза, пропускает чужую версию — %s', async source=>{
  const title='снег x mylancore'
  const hit={trackName:title,artistName:'SXLSH, Prod.Dizz & floveless',trackTimeMillis:104464,trackId:1884288526,trackViewUrl:'https://music.apple.com/us/album/снег-x-mylancore/1884288525?i=1884288526'}
  vi.stubGlobal('__TAURI_INTERNALS__',{invoke:async(_:string,args:{section:string;artist:number})=>{
    if(args.section==='appleLyrics')return JSON.stringify({results:[{...hit,artistName:'Другой',trackId:1},{...hit,trackTimeMillis:200000,trackId:2},hit]})
    if(args.section==='shazamLyrics')return JSON.stringify({name:title,byArtist:'SXLSH',recordingOf:{lyrics:{text:args.artist===hit.trackId?'Точный текст':'Чужой'}}})
    return '[]'
  }})
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:false}))
  const el=document.createElement('audio')
  const setDuration=()=>Object.defineProperty(el,'duration',{value:104.464})
  if(source==='готовое аудио')setDuration()
  render(<LyricReader audio={{current:el}} artist="SXLSH, Prod.Dizz, floveless" title={title} duration={source==='карточка'?104:undefined} lookup={async()=>null}/> )
  if(source==='loadedmetadata' || source==='durationchange'){
    expect(await screen.findByText('Текст не найден')).toBeTruthy()
    setDuration()
    fireEvent(el,new Event(source))
  }
  expect(await screen.findByText('Точный текст')).toBeTruthy()
})

it.each(['x mylancore','(Hardstyle)','- Phonk Remix','(Mashup)','(DJ Bootleg)','(DJ Ремикс)'])('не подставляет текст оригинала для %s',async suffix=>{
  const original={trackName:'Снег',artistName:'Вокалист',duration:210,syncedLyrics:'[00:10]Первая\n[00:20]Вторая'}
  vi.stubGlobal('fetch',vi.fn(async(url:string)=>({ok:true,json:async()=>url.includes('lrclib.net')?[original]:{lyrics:'Чужой'}})))
  render(<LyricReader audio={{current:null}} artist="DJ, Вокалист" title={'Снег '+suffix} duration={104} lookup={async()=>null}/>)
  expect(await screen.findByText('Текст не найден')).toBeTruthy()
  expect(screen.queryByText('Текст оригинала')).toBeNull()
  expect(document.querySelector('.verse')).toBeNull()
})

it('при смене длительности на slowed выбирает его метки вместо разметки оригинала',async()=>{
  const el=document.createElement('audio')
  const original={artistName:'Scythermane',trackName:'NUNCA MUDA?',duration:81.5,syncedLyrics:'[00:03.37]One\n[01:21]End'}
  const slow={...original,trackName:'NUNCA MUDA? (Slowed)',duration:90.52,syncedLyrics:'[00:04.08]One\n[01:29.66]End'}
  vi.stubGlobal('fetch',vi.fn(async()=>({json:async()=>[original,slow]})))
  const lookup=async()=>({plain:'One\nEnd',synced:original.syncedLyrics})
  await act(async()=>{render(<LyricReader audio={{current:el}} artist="Scythermane, NXGHT!" title="NUNCA MUDA?" duration={81.5} lookup={lookup}/>)})
  fireEvent.click(screen.getByText('End'))
  expect(el.currentTime).toBe(81)
  Object.defineProperty(el,'duration',{value:90.556})
  await act(async()=>{fireEvent.durationChange(el)})
  fireEvent.click(screen.getByText('End'))
  expect(el.currentTime).toBeCloseTo(89.66)
})

async function version(title:string, duration:number, exact = false) {
  const original = {artistName:'DJ SENSX, WiNDeiL',trackName:'zany',duration:79,
    syncedLyrics:'[00:18.52]<00:18.52>Start <00:19>here\n[00:22.67]<00:22.67>Next <00:23.8>word\n[00:24.76]<00:24.76>Last <00:25>one'}
  vi.stubGlobal('fetch', vi.fn(async () => ({json:async()=>[original]})))
  const el = document.createElement('audio')
  el.currentTime = 27
  const lookup = async () => ({plain:'Other\nText',synced:exact?'[00:01]Exact':''})
  await act(async()=>{render(<LyricReader audio={{current:el}} artist="DJ SENSX, WiNDeiL, HRXSTAL" title={title} duration={duration} lookup={lookup}/> )})
  return el
}

it('zany slowed: пересчитывает таймкоды строк, уточняет длину по аудио', async()=>{
  const el=await version('zany - slowed',91)
  expect(screen.getByRole('button',{name:'Next word',current:true})).toBeTruthy()
  Object.defineProperty(el,'duration',{value:89})
  fireEvent.durationChange(el)
  fireEvent.click(screen.getByText('Next word'))
  expect(el.currentTime).toBeCloseTo(22.67*89/79)
})

it('sped up: сокращает интервалы оригинала', async()=>{
  const el=await version('zany (Sped Up)',65)
  fireEvent.click(screen.getByText('Next word'))
  expect(el.currentTime).toBeCloseTo(22.67*65/79)
})

it('не заменяет точные метки slowed',async()=>{
  await version('zany - slowed',91,true)
  expect(screen.getByRole('button',{name:'Exact',current:true})).toBeTruthy()
})

it('не переносит метки при несовместимой скорости',async()=>{
  await version('zany - slowed',65)
  expect(screen.getByText('Текст не найден')).toBeTruthy()
  expect(document.querySelector('.verse')).toBeNull()
})

it('не пересчитывает оригинал, если поиск уже нашёл точные метки Slowed',async()=>{
  const hit={artistName:'A',trackName:'Song',duration:100,syncedLyrics:'[00:02]Old\n[00:30]Last'}
  const slow={...hit,trackName:'Song (Slowed)',duration:120,syncedLyrics:'[00:07]Right\n[00:41]Last'}
  vi.stubGlobal('fetch',vi.fn(async()=>({json:async()=>[hit,slow]})))
  await act(async()=>{render(<LyricReader audio={{current:null}} artist="A" title={slow.trackName} duration={120} lookup={async()=>null}/>)})
  expect(screen.getByText('Right')).toBeTruthy()
})

it('находит метки ремикса по транслитерации и соисполнителю, кеширует результат',async()=>{
  const hit={artistName:'Luna',trackName:'Sneg - Fox Remix',duration:104,syncedLyrics:'[00:02]Start\n[00:40]Finish'}
  const request=vi.fn(async(url:string)=>{
    const q=new URL(url).searchParams
    return {json:async()=>q.get('artist_name')==='Luna' && q.get('track_name')==='Sneg' ? [{...hit,trackName:'Sneg',syncedLyrics:'[00:01]Wrong\n[00:02]Version'},hit]:[]}
  })
  vi.stubGlobal('fetch',request)
  const props={artist:'DJ, Луна',title:'Снег (Fox Remix)',duration:104,lookup:async()=>null,audio:{current:null}}
  const first=render(<LyricReader {...props}/>)
  expect(await screen.findByText('Finish')).toBeTruthy()
  first.unmount()
  request.mockClear()
  render(<LyricReader {...props}/>)
  expect(await screen.findByText('Finish')).toBeTruthy()
  expect(request).not.toHaveBeenCalled()
})

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })

async function reader(synced?: string, duration?: number) {
  vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => [] })))
  const el = document.createElement('audio')
  el.currentTime = 70
  const lookup = async () => ({ plain: 'First\r\n\r\nSecond\nThird\nFourth', synced })
  await act(async () => {
    render(<LyricReader audio={{current: el}} artist="Test" title="Rainy Night Drive" duration={duration} lookup={lookup} />)
  })
  return el
}

it('подсвечивает обычный текст по позиции, сохраняет ручную прокрутку до перемотки', async () => {
  vi.useFakeTimers()
  const el = await reader(undefined, 159)
  const second = screen.getByRole('button', {name:'Second', current:true})
  expect(screen.getByText('Примерная синхронизация')).toBeTruthy()
  const box = second.parentElement!
  box.scrollTo = vi.fn()
  act(() => { vi.advanceTimersByTime(1000) })
  expect(second.getAttribute('aria-current')).toBe('true')
  el.currentTime = 90
  act(() => { vi.advanceTimersByTime(250) })
  expect(screen.getByRole('button', {name:'Third', current:true})).toBeTruthy()
  expect(box.scrollTo).toHaveBeenCalledTimes(1)
  fireEvent.wheel(box)
  el.currentTime = 130
  act(() => { vi.advanceTimersByTime(250) })
  expect(box.scrollTo).toHaveBeenCalledTimes(1)
  el.currentTime = 1
  fireEvent.seeking(el)
  expect(screen.getByRole('button', {name:'First', current:true})).toBeTruthy()
  expect(box.scrollTo).toHaveBeenCalledTimes(2)
})


it('подхватывает длительность после загрузки метаданных', async () => {
  const el = await reader()
  expect(screen.queryByText('Примерная синхронизация')).toBeNull()
  Object.defineProperty(el, 'duration', {value:159})
  fireEvent.durationChange(el)
  expect(screen.getByRole('button', {name:'Second', current:true})).toBeTruthy()
})


it('предпочитает точные таймкоды и двигает текст только по строкам', async () => {
  const el = await reader('[00:01]<00:01>One <00:02>two\n[01:09]<01:09>Three <01:10>four', 159)
  expect(screen.queryByText('Примерная синхронизация')).toBeNull()
  expect(screen.queryByRole('button',{name:'Караоке'})).toBeNull()
  fireEvent.click(screen.getByRole('button',{name:'Three four'}))
  expect(el.currentTime).toBe(69)
})
