import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'

async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server.address().port
}

test('Hub не выдаёт ошибку или пустой ответ за аудио и сохраняет первый блок и Range', async t => {
  const origin = createServer((req, res) => {
    if (req.url === '/error') return res.writeHead(403).end('forbidden')
    if (req.url === '/text') return res.writeHead(200, {'Content-Type':'text/plain'}).end('error')
    if (req.url === '/empty') return res.writeHead(200, {'Content-Type':'audio/mp4','Transfer-Encoding':'chunked'}).end()
    res.writeHead(206, {'Content-Type':'audio/mp4','Content-Range':'bytes 0-3/10'})
    res.write('ab'); res.end('cd')
  })
  const upstream = await listen(origin)
  t.after(() => { origin.closeAllConnections(); origin.close() })
  const probe = createServer()
  const port = await listen(probe)
  await new Promise(resolve => probe.close(resolve))
  assert.notEqual(port, 4540)
  const hub = spawn(process.execPath, ['tools/hub-server.mjs'], {stdio:'ignore', env:{...process.env, MANGO_HUB_PORT:String(port), YT_WARM_MAX:'0'}})
  t.after(async () => { if (hub.exitCode === null && hub.signalCode === null) { const exit = once(hub,'exit'); hub.kill(); await exit } })
  const base = 'http://127.0.0.1:' + port
  for (let i=0;i<60;i++) {
    if (await fetch(base+'/health', {signal:AbortSignal.timeout(500)}).then(r=>r.ok).catch(()=>false)) break
    await delay(100)
  }
  for (const path of ['error','empty','text','valid']) {
    const url = base+'/audio?u='+encodeURIComponent('http://127.0.0.1:'+upstream+'/'+path)
    const res = await fetch(url, {headers:{Range:'bytes=0-3'},signal:AbortSignal.timeout(2500)})
    assert.equal(res.status,path==='valid'?206:502,path)
    if (path==='valid') {
      assert.equal(res.headers.get('content-range'),'bytes 0-3/10')
      assert.equal(await res.text(),'abcd')
    } else await res.body.cancel()
  }
})
