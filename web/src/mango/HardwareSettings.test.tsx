import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import * as api from '../api'
import HardwareSettings from './HardwareSettings'
import { getAnalysisMode, setAnalysisMode } from './analysisMode'

vi.mock('./analysisMode', () => ({getAnalysisMode:vi.fn(), setAnalysisMode:vi.fn()}))
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.clearAllMocks() })
async function open(gpu: boolean, mode: 'onnx' | 'torch' = 'onnx') {
  vi.mocked(getAnalysisMode).mockResolvedValue(mode)
  vi.spyOn(api,'hubInstallState').mockResolvedValue(null)
  vi.spyOn(api,'hubHardware').mockResolvedValue({cleanup:gpu?{gpuMb:3072,weightsMb:2048}:undefined,hardware:{cpu:'CPU',cores:4,disk:{freeGb:20}},options:[
    {id:'onnx',title:'Процессор',installed:true,available:true},
    {id:'torch',title:'Видеокарта',installed:gpu,available:true,torchInstalled:gpu,weights:gpu,downloadMb:2700},
  ]} as unknown as api.HardwareReport)
  render(<HardwareSettings />)
  const cpu = await screen.findByText('Процессор')
  expect(within(cpu.closest('.set-hw-opt')!).queryByText('Удалить')).toBeNull()
}
it('подхватывает загрузку из мастера при открытии настроек', async () => {
  await open(false)
  cleanup()
  vi.mocked(api.hubInstallState).mockResolvedValue({running:true, backend:'torch', startedAt:1, done:false, error:'', needsRestart:false, phase:'weights', downloadedMb:1024, tail:[]})
  render(<HardwareSettings />)
  expect(await screen.findByText(/Загружаю модель.*1.0 ГБ/)).toBeTruthy()
  expect(screen.queryByText('Установить')).toBeNull()
})
it('показывает понятную ошибку, скрывает подробности и разрешает повтор', async () => {
  await open(false)
  cleanup()
  vi.mocked(api.hubInstallState).mockResolvedValue({running:false, backend:'torch', startedAt:1, done:true, error:'pip завершился с кодом 1', needsRestart:false, tail:['Тестовая диагностика']})
  const start = vi.spyOn(api,'hubInstallStart').mockResolvedValue({ok:true})
  render(<HardwareSettings />)
  expect((await screen.findByRole('alert')).textContent).toContain('Не удалось установить модуль NVIDIA')
  expect(screen.getByText(/pip завершился с кодом 1/).closest('details')?.open).toBe(false)
  fireEvent.click(screen.getByRole('button', {name:'Повторить'}))
  expect(start).toHaveBeenCalledWith('torch')
  expect(await screen.findByText('Скачиваю…')).toBeTruthy()
})
it('не позволяет удалить работающий модуль видеокарты', async () => {
  await open(true, 'torch')
  expect((screen.getByText('Удалить') as HTMLButtonElement).disabled).toBe(true)
  expect(screen.getByText(/Для удаления/)).toBeTruthy()
})
it('не позволяет удалить базовый режим', async () => {
  await open(false)
  expect(screen.queryByText('Удалить')).toBeNull()
  expect(screen.getByText('Установить')).toBeTruthy()
})
it('выбор GPU не удаляет CPU и не меняет текущий режим до перезапуска', async () => {
  await open(true)
  fireEvent.click(await screen.findByText('Использовать'))
  expect(setAnalysisMode).toHaveBeenCalledWith('torch')
  expect(await screen.findByText(/после перезапуска/i)).toBeTruthy()
  expect(screen.getAllByText('Удалить')).toHaveLength(1)
  cleanup()
  await open(true)
  expect(await screen.findByText(/после перезапуска/i)).toBeTruthy()
  fireEvent.click(screen.getByText('Отменить выбор'))
  expect(setAnalysisMode).toHaveBeenLastCalledWith('onnx')
})
it('не удаляет GPU при отмене или ошибке выбора процессора', async () => {
  const remove = vi.spyOn(api,'hubInstallRemove').mockResolvedValue({ok:true})
  vi.spyOn(window,'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  await open(true)
  fireEvent.click(screen.getByText('Удалить'))
  expect(setAnalysisMode).not.toHaveBeenCalled()
  vi.mocked(setAnalysisMode).mockRejectedValueOnce(new Error('Режим не сохранён'))
  fireEvent.click(screen.getByText('Удалить'))
  await screen.findByText(/Режим не сохранён/)
  expect(setAnalysisMode).toHaveBeenCalledWith('onnx')
  expect(remove).not.toHaveBeenCalled()
})
it('показывает итог с весами и отправляет отдельную команду удаления через Tauri', async () => {
  const invoke = vi.fn().mockResolvedValue('{"ok":true,"removedMb":5120}')
  vi.stubGlobal('__TAURI__',{core:{invoke}})
  try {
    vi.spyOn(window,'confirm').mockReturnValue(true)
    await open(true)
    expect(screen.getByText(/Освободится.*3 ГБ/)).toBeTruthy()
    const box = screen.getByRole('checkbox',{name:/модел.*2 ГБ/i}) as HTMLInputElement
    expect(box.checked).toBe(false)
    fireEvent.click(box)
    expect(screen.getByText(/Освободится.*5 ГБ/)).toBeTruthy()
    fireEvent.click(screen.getByText('Удалить'))
    await screen.findByText(/Удалено 5 ГБ/)
    expect(invoke).toHaveBeenCalledWith('hub_post',{url:'http://127.0.0.1:4540/hardware/remove',body:'{"weights":true}'})
  } finally { vi.unstubAllGlobals() }
})
