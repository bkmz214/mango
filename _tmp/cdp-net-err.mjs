// CDP-прогон: проверяем, что сбой хаба и «ничего не найдено» — разные состояния.
// Звук глушим дважды: флагом браузера и явным mute на всех <audio>.
const BASE = 'http://localhost:5199/'
const DEV = 'http://127.0.0.1:9333'

const rpc = async (ws, id, method, params = {}) => {
  ws.send(JSON.stringify({ id, method, params }))
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout ' + method)), 30000)
    const onMsg = (ev) => {
      const m = JSON.parse(ev.data)
      if (m.id !== id) return
      clearTimeout(t)
      ws.removeEventListener('message', onMsg)
      m.error ? reject(new Error(method + ': ' + m.error.message)) : resolve(m.result)
    }
    ws.addEventListener('message', onMsg)
  })
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const evaluate = async (ws, id, expression) => {
  const r = await rpc(ws, id, 'Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + JSON.stringify(r.exceptionDetails.exception?.description || ''))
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

// Глушим звук на всякий случай: прогон не должен ничего играть в колонки.
const mute = `(() => { document.querySelectorAll('audio').forEach(a => { a.muted = true; a.pause() }); return true })()`
await evaluate(ws, ++id, mute)

const search = async (q) => evaluate(ws, ++id, `(async () => {
  const inp = document.querySelector('.searchbox input')
  if (!inp) return { err: 'нет поля поиска' }
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
  setter.call(inp, ${JSON.stringify(q)})
  inp.dispatchEvent(new Event('input', { bubbles: true }))
  await new Promise(r => setTimeout(r, 60))
  inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }))
  return { ok: true }
})()`)

const snapshot = async () => evaluate(ws, ++id, `(() => {
  const netErr = document.querySelector('.net-err')
  const tracks = document.querySelectorAll('.track').length
  const empty = document.querySelector('.empty')
  const retry = netErr ? !!netErr.querySelector('button') : false
  return { netErr: netErr ? netErr.textContent.trim() : '', retry, tracks, empty: empty ? empty.textContent.trim() : '' }
})()`)

console.log('шаг 1 — поиск на живом хабе')
await search('hardstyle')
await sleep(3500)
console.log(JSON.stringify(await snapshot()))

const step = process.argv[2]
if (step === 'down') {
  console.log('шаг 2 — повторный поиск при упавшем хабе (хаб уже погашен снаружи)')
  await search('hardstyle')
  await sleep(6000)
  console.log(JSON.stringify(await snapshot()))
}
if (step === 'retry') {
  console.log('шаг 3 — «Повторить» после возврата хаба')
  const clicked = await evaluate(ws, ++id, `(() => {
    const b = document.querySelector('.net-err button')
    if (!b) return false
    b.click()
    return true
  })()`)
  await sleep(4000)
  console.log('нажал Повторить:', clicked, JSON.stringify(await snapshot()))
}
await evaluate(ws, ++id, mute)
ws.close()
