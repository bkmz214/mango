// Полный цикл в одном прогоне: живой хаб → падение → «Повторить» → снова живой.
// Звук глушим флагом браузера и mute на всех <audio>.
import { execSync, spawn } from 'node:child_process'

const BASE = 'http://localhost:5199/'
const DEV = 'http://127.0.0.1:9333'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const hubPid = () => {
  try {
    const out = execSync('netstat -ano | findstr :4540', { shell: 'cmd.exe' }).toString()
    const line = out.split('\n').find((l) => l.includes('LISTENING'))
    return line ? line.trim().split(/\s+/).pop() : ''
  } catch { return '' }
}
const killHub = () => { const p = hubPid(); if (p) execSync('taskkill /PID ' + p + ' /F', { shell: 'cmd.exe' }); return p }
const startHub = () => { const c = spawn('node', ['tools/hub-server.mjs'], { detached: true, stdio: 'ignore' }); c.unref(); return c.pid }
const hubUp = async () => { try { const r = await fetch('http://127.0.0.1:4540/health'); return r.ok } catch { return false } }

const rpc = async (ws, id, method, params = {}) => {
  ws.send(JSON.stringify({ id, method, params }))
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout ' + method)), 30000)
    const onMsg = (ev) => {
      const m = JSON.parse(ev.data)
      if (m.id !== id) return
      clearTimeout(t); ws.removeEventListener('message', onMsg)
      m.error ? reject(new Error(method + ': ' + m.error.message)) : resolve(m.result)
    }
    ws.addEventListener('message', onMsg)
  })
}
const evaluate = async (ws, id, expression) => {
  const r = await rpc(ws, id, 'Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text)
  return r.result.value
}

const targets = await (await fetch(DEV + '/json/list')).json()
const page = targets.find((t) => t.type === 'page')
const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((r) => ws.addEventListener('open', r, { once: true }))
let id = 0
await rpc(ws, ++id, 'Page.enable')
await rpc(ws, ++id, 'Runtime.enable')
await rpc(ws, ++id, 'Page.navigate', { url: BASE })
await sleep(4000)

const mute = `(() => { document.querySelectorAll('audio').forEach(a => { a.muted = true; a.pause() }); return true })()`
await evaluate(ws, ++id, mute)

const search = (q) => evaluate(ws, ++id, `(async () => {
  const inp = document.querySelector('.searchbox input')
  if (!inp) return false
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
  setter.call(inp, ${JSON.stringify(q)})
  inp.dispatchEvent(new Event('input', { bubbles: true }))
  await new Promise(r => setTimeout(r, 60))
  inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }))
  return true
})()`)

const snap = () => evaluate(ws, ++id, `(() => {
  const e = document.querySelector('.net-err')
  return {
    netErr: e ? e.textContent.replace('Повторить', '').trim() : '',
    retry: e ? !!e.querySelector('button') : false,
    tracks: document.querySelectorAll('.track').length,
    empty: (document.querySelector('.empty') || {}).textContent?.trim() || '',
  }
})()`)

if (!(await hubUp())) { startHub(); await sleep(7000) }
console.log('1. живой хаб   :', JSON.stringify(await search('hardstyle').then(() => sleep(3500)).then(snap)))

const killed = killHub()
await sleep(1500)
console.log('2. хаб убит (' + killed + '):', JSON.stringify(await search('hardstyle').then(() => sleep(7000)).then(snap)))

startHub()
await sleep(8000)
const clicked = await evaluate(ws, ++id, `(() => { const b = document.querySelector('.net-err button'); if (!b) return false; b.click(); return true })()`)
await sleep(5000)
console.log('3. Повторить (' + clicked + '):', JSON.stringify(await snap()))

await evaluate(ws, ++id, mute)
ws.close()
