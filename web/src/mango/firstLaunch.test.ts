import { expect, it } from 'vitest'
import { initialSetup, waveItems } from './firstLaunch'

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
