import test from 'node:test'
import assert from 'node:assert/strict'
import { deviceLogin } from './ym-device.mjs'

test('parallel clicks share one device session and success clears the code', async () => {
  let calls = 0
  const timers = []
  const login = deviceLogin(async () => ({userCode:String(++calls),deviceCode:'test',url:'url'}), async id => {
    assert.equal(id,'test')
    return {ok:true}
  }, fn => timers.push(fn))
  const [a,b] = await Promise.all([login.start(),login.start()])
  assert.equal(a.code,b.code)
  assert.deepEqual(await login.start(),a)
  assert.equal(calls,1)
  await timers.shift()()
  assert.equal(login.status().code,'')
  assert.equal(timers.length,0)
})

test('pending retries, denial frees the session for a new code', async () => {
  let calls = 0, attempt = 0
  const timers = []
  const login = deviceLogin(async () => ({userCode:String(++calls),deviceCode:'test'}), async () => ++attempt === 1 ? {pending:true} : {error:'access_denied'}, fn => timers.push(fn))
  await login.start()
  await timers.shift()()
  assert.equal(login.status().code,'1')
  await timers.shift()()
  assert.equal(login.status().code,'')
  assert.equal((await login.start()).code,'2')
})
