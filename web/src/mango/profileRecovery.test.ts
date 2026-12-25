import { expect, it } from 'vitest'
import { beginWebRestore, recoverWebRestore, pendingWebRestore, resumeWebRestore } from './profileRecovery'

const id = '55e8b48d-7975-4afb-a397-8acb009a1221'
const profile = { settings: { 'mango.theme': 'black' }, history: [], onlineLikes: [] }
function fixture() {
  const data = new Map([['mango.hist', '[{"title":"Старая","cover":"local"}]'], ['mango.pre', '1.00'], ['other', 'keep']])
  const before = new Map(data)
  const store = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => data.set(k, v),
    removeItem: (k: string) => data.delete(k),
  }
  return { data, before, store }
}

it('restores raw previous values on restart unless the same transaction committed', () => {
  const { data, before, store } = fixture()
  expect(pendingWebRestore(store)).toBeNull()
  beginWebRestore(store, id, profile)
  expect(pendingWebRestore(store)).toBe(id)
  expect(data.get('mango.theme')).toBe('black')
  expect(() => beginWebRestore(store, id, profile)).toThrow()
  expect(() => recoverWebRestore(store, 'wrong', 'committed')).toThrow()
  expect(pendingWebRestore(store)).toBe(id)
  recoverWebRestore(store, id, 'rollback')
  expect(data).toEqual(before)
  beginWebRestore(store, id, profile)
  recoverWebRestore(store, id, 'committed')
  expect(pendingWebRestore(store)).toBeNull()
  expect(data.get('mango.theme')).toBe('black')
  expect(data.has('mango.pre')).toBe(false)
  expect(data.get('other')).toBe('keep')
})

it('starts without Hub when clean, waits on uncertainty and follows the durable decision only', async () => {
  const { data, before, store } = fixture()
  const offline = async () => { throw new Error('offline') }
  await resumeWebRestore(store, offline)
  beginWebRestore(store, id, profile)
  const staged = new Map(data)
  await expect(resumeWebRestore(store, offline)).rejects.toThrow('offline')
  for (const response of [{ id, decision: 'pending' }, { id: 'other', decision: 'rollback' }, {}]) {
    await expect(resumeWebRestore(store, async () => JSON.stringify(response))).rejects.toThrow()
    expect(data).toEqual(staged)
  }
  await resumeWebRestore(store, async (path, body) => {
    expect(path).toBe('/profile/decision')
    expect(JSON.parse(body)).toEqual({ id })
    return JSON.stringify({ id, decision: 'rollback' })
  })
  expect(data).toEqual(before)
  beginWebRestore(store, id, profile)
  await resumeWebRestore(store, async () => JSON.stringify({ id, decision: 'committed' }))
  expect(data.get('mango.theme')).toBe('black')
  expect(pendingWebRestore(store)).toBeNull()
})

it('does not change the profile when the recovery record cannot fit', () => {
  const { data, before, store } = fixture()
  expect(() => beginWebRestore({ ...store, setItem() { throw Error('quota') } }, id, profile)).toThrow('quota')
  expect(data).toEqual(before)
})

it('keeps recovery data until rollback can finish and never touches unrelated keys', () => {
  const { data, before, store } = fixture()
  beginWebRestore(store, id, profile)
  expect(() => recoverWebRestore({ ...store, setItem() { throw Error('quota') } }, id, 'rollback')).toThrow('quota')
  expect(pendingWebRestore(store)).toBe(id)
  recoverWebRestore(store, id, 'rollback')
  expect(data).toEqual(before)
})
