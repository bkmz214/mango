import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import * as api from '../api'
import * as mode from './analysisMode'
import FirstRunHardware from './FirstRunHardware'

afterEach(() => { cleanup(); vi.restoreAllMocks() })
function open(available=true, installed=false, freeGb=30, gpu='RTX') {
  vi.spyOn(api,'hubHardware').mockResolvedValue({hardware:{disk:{freeGb}},recommendation:{backend:'onnx',gpu},options:[
    {id:'onnx',installed:true},
    {id:'torch',available,installed,torchInstalled:installed,weights:installed,downloadMb:2730,installedMb:5100,reason:'Нет видеокарты'},
  ]} as unknown as api.HardwareReport)
  vi.spyOn(api,'hubInstallState').mockResolvedValue(null)
  vi.spyOn(api,'hubInstallStart').mockResolvedValue({ok:true})
  vi.spyOn(mode,'setAnalysisMode').mockResolvedValue()
  const done=vi.fn()
  render(<FirstRunHardware onContinue={done}/>)
  return done
}
it('без подходящей NVIDIA автоматически продолжает на CPU',async()=>{
  const done=open(false,false,30,'')
  await waitFor(()=>expect(done).toHaveBeenCalledOnce())
  expect(screen.queryByRole('checkbox')).toBeNull()
  expect(api.hubInstallStart).not.toHaveBeenCalled()
})
it('по умолчанию использует CPU и ничего не скачивает',async()=>{
  const done=open(false)
  expect(await screen.findByText('Нет видеокарты')).toBeTruthy()
  expect(screen.getByText(/1,2 ГБ/)).toBeTruthy()
  expect(screen.getByText(/5,2 ГБ/)).toBeTruthy()
  expect(screen.getByText(/7,5 ГБ/)).toBeTruthy()
  const box = screen.getByRole('checkbox',{name:/Установить ускорение NVIDIA/}) as HTMLInputElement
  expect(box.disabled).toBe(true)
  expect(box.checked).toBe(false)
  fireEvent.click(screen.getByText('Продолжить'))
  await waitFor(()=>expect(done).toHaveBeenCalledOnce())
  expect(api.hubInstallStart).not.toHaveBeenCalled()
})
it('показывает размер с весами и запускает фоновую установку только явно', async()=>{
  const done=open()
  const box = await screen.findByRole('checkbox',{name:/Установить ускорение NVIDIA/}) as HTMLInputElement
  expect(box.checked).toBe(false)
  fireEvent.click(box)
  expect(screen.getByText(/5,2 ГБ/)).toBeTruthy()
  expect(screen.getByText(/30 ГБ/)).toBeTruthy()
  expect(api.hubInstallStart).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Скачать в фоне и продолжить'))
  await waitFor(()=>expect(done).toHaveBeenCalledOnce())
  expect(api.hubInstallStart).toHaveBeenCalledWith('torch')
  expect(mode.setAnalysisMode).not.toHaveBeenCalledWith('torch')
})
it('не требует повторной загрузки установленного ускорения', async()=>{
  const done=open(true,true)
  fireEvent.click(await screen.findByText('Использовать NVIDIA'))
  fireEvent.click(screen.getByText('Продолжить'))
  await waitFor(()=>expect(done).toHaveBeenCalledOnce())
  expect(mode.setAnalysisMode).toHaveBeenCalledWith('torch')
  expect(api.hubInstallStart).not.toHaveBeenCalled()
})
it('при ошибке можно сразу продолжить без ускорения', async()=>{
  const done=open()
  vi.mocked(api.hubInstallStart).mockResolvedValue({ok:false,error:'Сеть недоступна'})
  fireEvent.click(await screen.findByText('Установить ускорение NVIDIA'))
  fireEvent.click(screen.getByText('Скачать в фоне и продолжить'))
  expect(await screen.findByText(/Сеть недоступна/)).toBeTruthy()
  fireEvent.click(screen.getByText('Продолжить'))
  await waitFor(()=>expect(done).toHaveBeenCalledOnce())
  expect(api.hubInstallStart).toHaveBeenCalledOnce()
})
it('после пропуска поздний ответ Hub не завершает мастер повторно', async()=>{
  const done=open()
  let finish!: () => void
  vi.mocked(api.hubInstallStart).mockImplementation(()=>new Promise(resolve=>{finish=()=>resolve({ok:true})}))
  fireEvent.click(await screen.findByText('Установить ускорение NVIDIA'))
  fireEvent.click(screen.getByText('Скачать в фоне и продолжить'))
  fireEvent.click(screen.getByText('Пропустить'))
  finish()
  await new Promise(resolve=>setTimeout(resolve,0))
  expect(done).toHaveBeenCalledOnce()
})
it('учитывает место для распакованного пакета и модели',async()=>{
  open(true,false,6)
  expect(await screen.findByText(/Недостаточно места/)).toBeTruthy()
  expect((screen.getByRole('checkbox',{name:/NVIDIA/}) as HTMLInputElement).disabled).toBe(true)
})
