import { expect, it } from 'vitest'
import { canStartPreparedWave, initialSetup, waveItems } from './firstLaunch'

it('keeps the prepared onboarding queue available until the first play', () => {
  expect(canStartPreparedWave({ until: 100, onboarding: true }, 101)).toBe(true)
  expect(canStartPreparedWave({ until: 100 }, 101)).toBe(false)
  expect(canStartPreparedWave(null, 101)).toBe(false)
})

it('открывает мастер только на чистом старте, не теряет прерванную настройку', () => {
  localStorage.clear()
  expect(initialSetup()).toBe('checking')
  localStorage.setItem('mango.theme','graphite')
  expect(initialSetup()).toBe('done')
  localStorage.setItem('mango.onb.pending','1')
  expect(initialSetup()).toBe('checking')
  localStorage.setItem('mango.onb.skip','1')
  expect(initialSetup()).toBe('done')
  localStorage.clear()
})
it.each(['onb-choice','mango.hist','mango.quality','mango.accent'])('не повторяет настройку при обновлении с %s', key => {
  localStorage.setItem(key,'[1]')
  expect(initialSetup()).toBe('done')
  localStorage.removeItem(key)
})
it('первая карточка волны учитывает недавние песни так же, как очередь', () => {
  const items = Array.from({length:9},(_,i)=>({key:String(i)}))
  expect(waveItems(items,['0'])[0]).toBe(items[1])
  expect(waveItems(items.slice(0,8),['0'])[0]).toBe(items[0])
})
