import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import * as api from '../api'
import App2 from './App2'

afterEach(() => {
  cleanup(); localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals()
})

async function launch(saved:boolean) {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('fetch', async (url:unknown) => {
    if (String(url).includes('/onboarding/clusters')) return Response.json({clusters:[{id:5,label:'Synth',samples:[]}]})
    throw new Error('offline')
  })
  vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{})
  vi.spyOn(HTMLMediaElement.prototype,'play').mockResolvedValue(undefined)
  vi.spyOn(api,'hubHealth').mockResolvedValue(true)
  vi.spyOn(api,'hubOnbStatus').mockResolvedValue({done:saved})
  vi.spyOn(api,'hubCall').mockImplementation(async path=>path==='/onboarding/progress' ? '{"saved":true,"running":false}' : '{"ok":true,"tracks":[]}')
  vi.spyOn(api,'hubWaveDetail').mockResolvedValue({results:[{id:'1',artist:'Band',title:'First recommendation'}],degraded:null})
  await act(async()=>{render(<StrictMode><App2 /></StrictMode>)})
}

it.each([true,false])('чистый запуск → CPU → волна без звука, несовместимость подтверждена: %s',async(incompatible)=>{
  vi.spyOn(api,'hubHardware').mockResolvedValue(incompatible ? {
    hardware:{disk:{freeGb:30},gpus:[]}, recommendation:{backend:'onnx',gpu:''},
    options:[{id:'torch',available:false}],
  } as unknown as api.HardwareReport : null)
  vi.spyOn(api,'hubInstallState').mockResolvedValue(null)
  await launch(false)
  fireEvent.click(await screen.findByText('Настроить самостоятельно'))
  fireEvent.click(await screen.findByText('Synth'))
  fireEvent.click(screen.getByText('Далее')); fireEvent.click(screen.getByText('Далее'))
  fireEvent.click(screen.getByText('Собрать волну'))
  if (!incompatible) fireEvent.click(await screen.findByText('Продолжить'))
  expect(await screen.findByRole('heading',{name:'First recommendation'},{timeout:3000})).toBeTruthy()
  expect(localStorage.getItem('mango.onb.pending')).toBeNull()
  expect(localStorage.getItem('onb-choice')).toContain('clusterIds')
  expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled()
  expect(api.hubWaveDetail).toHaveBeenCalledOnce()
})
it('профиль Hub без локальных настроек не проходит анкету повторно',async()=>{
  await launch(true)
  expect(await screen.findByRole('heading',{name:'First recommendation'})).toBeTruthy()
  expect(screen.queryByText('Настроить самостоятельно')).toBeNull()
  expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled()
})
it('неполный отчёт об оборудовании не ломает выбор CPU',async()=>{
  vi.stubGlobal('fetch',async()=>Response.json({ok:true}))
  expect(await api.hubHardware()).toBeNull()
})
