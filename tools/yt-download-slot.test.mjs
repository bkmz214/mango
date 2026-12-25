import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { runInNewContext } from 'node:vm'
import { createLimiter } from './yt-limiter.mjs'

// Изолируем функцию: импорт hub-server запустил бы настоящий сервер.
const source = readFileSync(new URL('./hub-server.mjs', import.meta.url), 'utf8')
const fn = source.match(/^function ytDownloadViaYtdlp\([^]*?^}/m)?.[0]
assert.ok(fn, 'Не найден обработчик резервного скачивания Hub')

for (const mode of ['success', 'error', 'missing', 'throw']) {
  test(`резервная загрузка освобождает единственный слот: ${mode}`, async () => {
    const ytLimiter = createLimiter({ parallel: 1 })
    const download = runInNewContext(`(${fn})`, {
      ytLimiter, YT_PRIO_PLAY: 1, process: { env: {} }, sslCertFile: '',
      pyBin: () => '', ytFormat: () => '', ytWatch: () => '',
      fs: { existsSync: () => mode !== 'missing' },
      execFile(_bin, _args, _opts, cb) {
        if (mode === 'throw') throw new Error('launch failed')
        queueMicrotask(() => cb(mode === 'error' ? new Error('download failed') : null))
      },
    })
    const results = []
    download('track', 'test.m4a', 'high', (err, file) => results.push({ failed: !!err, file }))
    let started = false
    const next = ytLimiter.run(() => { started = true }, 1)
    assert.equal(ytLimiter.stats.queued, 1)
    await nextTurn()
    assert.equal(started, true, 'следующая песня осталась в очереди')
    await next
    assert.deepEqual(results, [{ failed: mode !== 'success', file: mode === 'success' ? 'test.m4a' : undefined }])
    assert.deepEqual(ytLimiter.stats, { running: 0, queued: 0, parallel: 1 })
  })
}

for (const wait of [0, 12000]) test(`резерв CLI учитывает ожидание ${wait} мс в бюджете запуска`, async () => {
  const ytLimiter = createLimiter({ parallel: 1 })
  let now = Date.now()
  const deadline = now + 11000
  const timeouts = []
  const download = runInNewContext(`(${fn})`, {
    ytLimiter, Date: { now: () => now }, process: { env: {} }, sslCertFile: '',
    pyBin: () => '', ytFormat: () => '', ytWatch: () => '', fs: { existsSync: () => true },
    execFile(_bin, _args, opts, cb) { timeouts.push(opts.timeout); cb(null) },
  })
  const blocker = ytLimiter.run(() => { now += wait })
  const err = await new Promise(resolve => download('track', 'test.m4a', 'high', resolve, 5, {}, false, deadline))
  await blocker
  assert.deepEqual(timeouts, wait ? [] : [11000])
  if (wait) assert.equal(err.code, 'YT_QUEUE_EXPIRED')
})

test('просроченный прогрев выходит из очереди до освобождения слота', async () => {
  const limiter = createLimiter({ parallel: 1 })
  const gate = Promise.withResolvers()
  const blocker = limiter.run(() => gate.promise)
  let started = false
  const queued = limiter.run(() => { started = true }, 5, Date.now() + 30)
  const timer = setTimeout(gate.resolve, 300)
  try {
    await assert.rejects(queued, { code: 'YT_QUEUE_EXPIRED' })
    assert.equal(limiter.stats.queued, 0)
  } finally {
    clearTimeout(timer)
    gate.resolve()
    await blocker
  }
  assert.equal(started, false)
})


test('WebM из прогрева не ждёт окончания чужой загрузки yt-dlp', async () => {
  const ytLimiter = createLimiter({ parallel: 1 })
  const reserve = runInNewContext(`(${source.match(/^async function ytWebmReserve\([^]*?^}/m)[0]})`, {
    ytLimiter, process: { pid: 1 }, fs: { rmSync() {} }, console: { log() {} },
  })
  const gate = Promise.withResolvers()
  const blocker = ytLimiter.run(() => gate.promise)
  const timer = setTimeout(gate.resolve, 500)
  const meta = { id: 'track', format: '251', size: 65536, url: 'https://example.invalid' }
  try {
    await assert.rejects(reserve('track', 'track.m4a', 5, Date.now() + 50, 1, meta, null, true),
      { code: 'YT_QUEUE_EXPIRED' })
    assert.equal(ytLimiter.stats.running, 1)
  } finally {
    clearTimeout(timer)
    gate.resolve()
    await blocker
  }
})
