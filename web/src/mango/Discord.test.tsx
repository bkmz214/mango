import { renderHook, act } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { useDiscord } from './Discord'
import { hubCall } from '../api'
vi.mock('../api',async importOriginal=>({...await importOriginal<typeof api>(),hubCall:vi.fn(async()=> '{}')}))
import * as api from '../api'

it('публикует только играющий трек, учитывает перемотку и снимает статус на паузе',()=>{
  const a=document.createElement('audio')
  const ref={current:a}
  Object.defineProperty(a,'duration',{value:180})
  const track={key:'a',title:'Track',artist:'Artist',cover:'http://localhost/private'}
  const view=renderHook((enabled:boolean)=>useDiscord(ref,track,true,enabled),{initialProps:false})
  act(()=>{a.dispatchEvent(new Event('playing'))})
  expect(hubCall).not.toHaveBeenCalled()
  view.rerender(true)
  expect(hubCall).not.toHaveBeenCalled()
  Object.defineProperty(a,'paused',{value:false})
  act(()=>{a.dispatchEvent(new Event('playing'))})
  const last=()=>JSON.parse(vi.mocked(hubCall).mock.calls.at(-1)![1]!)
  expect(last()).toMatchObject({clientId:'1585356535180169228',title:'Track',artist:'Artist',duration:180,cover:''})
  act(()=>{a.currentTime=45;a.dispatchEvent(new Event('seeked'))})
  expect(last().position).toBe(45)
  act(()=>{a.dispatchEvent(new Event('pause'))})
  expect(last()).toEqual({clear:true})
  act(()=>{a.dispatchEvent(new Event('playing'))})
  expect(last().title).toBe('Track')
  view.rerender(false)
  expect(last()).toEqual({clear:true})
  view.unmount()
})

it('передаёт исходную обложку текущего трека вместо адреса Hub, не раскрывает приватные адреса',()=>{
  const a=document.createElement('audio')
  Object.defineProperty(a,'paused',{value:false})
  const ref={current:a}
  const view=renderHook((cover:string)=>useDiscord(ref,{key:'a',title:'Track',cover},true,true),{initialProps:''})
  const image='https://is1-ssl.mzstatic.com/image/thumb/a/b/600x600bb.jpg'
  for (const [cover,expected] of [[api.hubImg(image),image],[image,image],[api.hubImg(image+'?private=1'),''],[api.hubImg('http://localhost/test'),''],['http://127.0.0.1:4540/other?u='+encodeURIComponent(image),''],['data:image/png;base64,AAAA','']]) {
    view.rerender(cover)
    act(()=>{a.dispatchEvent(new Event('playing'))})
    expect(JSON.parse(vi.mocked(hubCall).mock.calls.at(-1)![1]!).cover).toBe(expected)
  }
  view.unmount()
})

it('подхватывает поздний прогресс без playing, в том числе после waiting',()=>{
  const a=document.createElement('audio')
  Object.defineProperties(a,{paused:{value:false},readyState:{value:3}})
  const view=renderHook(()=>useDiscord({current:a},{key:'a',title:'Track'},true,true))
  vi.mocked(hubCall).mockClear()
  const progress=(t:number)=>{a.currentTime=t;a.dispatchEvent(new Event('timeupdate'))}
  progress(0)
  expect(hubCall).not.toHaveBeenCalled()
  progress(1)
  progress(2)
  a.dispatchEvent(new Event('waiting'))
  progress(2)
  progress(3)
  expect(vi.mocked(hubCall).mock.calls.map(call=>JSON.parse(call[1]!))).toEqual([
    expect.objectContaining({position:1}),{clear:true},expect.objectContaining({position:3})
  ])
  view.unmount()
})

it('для скачанного YouTube-трека шлёт публичную обложку YouTube вместо локального 127.0.0.1 с паролем', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true })))
  const a = document.createElement('audio')
  Object.defineProperties(a,{paused:{value:false},duration:{value:160}})
  const view = renderHook(() => useDiscord({current:a}, {
    key: 's:3qmaN1nu9cpKE3EJqsyPzu', title: 'Khalouni', artist: 'RONI_2Edits', ytId: 'LrbsXCxWQFw',
    cover: 'http://127.0.0.1:4533/rest/getCoverArt?u=admin&p=SUPERSECRET&id=mf-1&size=300',
  }, true, true))
  act(() => { a.dispatchEvent(new Event('playing')) })
  const last = () => JSON.parse(vi.mocked(hubCall).mock.calls.at(-1)![1]!)
  expect(last().cover).toBe('https://i.ytimg.com/vi/LrbsXCxWQFw/hqdefault.jpg')
  expect(JSON.stringify(last())).not.toContain('SUPERSECRET')
  await act(async () => { await new Promise(r => setTimeout(r, 0)) })
  expect(last().cover).toBe('https://i.ytimg.com/vi/LrbsXCxWQFw/maxresdefault.jpg')
  view.unmount()
  vi.unstubAllGlobals()
})

it('без maxres у YouTube-трека в Discord остаётся hqdefault, а не битая заглушка', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false })))
  const a = document.createElement('audio')
  Object.defineProperty(a,'paused',{value:false})
  const view = renderHook(() => useDiscord({current:a}, {key:'yt:OnlyHqVid09',title:'T',cover:api.hubImg('https://i.ytimg.com/vi/OnlyHqVid09/mqdefault.jpg')}, true, true))
  act(() => { a.dispatchEvent(new Event('playing')) })
  await act(async () => { await new Promise(r => setTimeout(r, 0)) })
  expect(JSON.parse(vi.mocked(hubCall).mock.calls.at(-1)![1]!).cover).toBe('https://i.ytimg.com/vi/OnlyHqVid09/hqdefault.jpg')
  view.unmount()
  vi.unstubAllGlobals()
})
