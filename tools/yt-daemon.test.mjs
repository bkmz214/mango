// Тесты обёртки экстрактора: поднимаем фальшивый "python", который отвечает
// по тому же протоколу. Сеть и yt_dlp не нужны.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createExtractor, timeoutFor, TIMEOUT_BY_MODE } from './yt-daemon.mjs'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-daemon-'))

// Скрипт-заглушка: читает JSON-строки, отвечает ok:true с url.
const FAKE = path.join(tmp, 'fake.py')
fs.writeFileSync(FAKE, `
import sys, json
sys.stdout.write(json.dumps({'ready': True}) + '\\n')
sys.stdout.flush()
for line in sys.stdin:
    req = json.loads(line)
    if req.get('quit'):
        break
    if req.get('fail'):
        sys.stdout.write(json.dumps({'ok': False, 'error': 'нет такого'}) + '\\n')
    else:
        sys.stdout.write(json.dumps({'ok': True, 'url': 'http://x/' + str(req.get('id') or req.get('title')), 'ext': 'm4a'}) + '\\n')
    sys.stdout.flush()
`)

// Заглушка, которая падает сразу после старта.
const CRASH = path.join(tmp, 'crash.py')
fs.writeFileSync(CRASH, `
import sys
sys.exit(3)
`)

const python = process.env.TEST_PYTHON || 'python'

test('экстрактор отвечает на запрос по id', async () => {
  const ex = createExtractor({ python, script: FAKE })
  const r = await ex.extract({ id: 'abc' })
  assert.equal(r.ok, true)
  assert.equal(r.url, 'http://x/abc')
  ex.stop()
})

test('второй запрос обслуживается тем же процессом', async () => {
  const ex = createExtractor({ python, script: FAKE })
  const a = await ex.extract({ id: 'one' })
  const b = await ex.extract({ artist: 'A', title: 'B' })
  assert.equal(a.url, 'http://x/one')
  assert.equal(b.url, 'http://x/B')
  ex.stop()
})

test('ошибка от процесса приходит как ok:false, а не исключение', async () => {
  const ex = createExtractor({ python, script: FAKE })
  const r = await ex.extract({ fail: true })
  assert.equal(r.ok, false)
  assert.match(r.error, /нет такого/)
  // после ошибки процесс продолжает работать
  const ok = await ex.extract({ id: 'after' })
  assert.equal(ok.ok, true)
  ex.stop()
})

test('падение процесса не вешает запрос', async () => {
  const ex = createExtractor({ python, script: CRASH })
  const r = await ex.extract({ id: 'x' })
  assert.equal(r.ok, false)
  ex.stop()
})

test('после stop повторный запуск работает', async () => {
  const ex = createExtractor({ python, script: FAKE })
  await ex.extract({ id: 'first' })
  ex.stop()
  const r = await ex.extract({ id: 'second' })
  assert.equal(r.ok, true)
  ex.stop()
})

test('запросы не выполняются параллельно внутри одного процесса', async () => {
  const ex = createExtractor({ python, script: FAKE })
  const results = await Promise.all([
    ex.extract({ id: 'a' }), ex.extract({ id: 'b' }), ex.extract({ id: 'c' }),
  ])
  assert.deepEqual(results.map((r) => r.url), ['http://x/a', 'http://x/b', 'http://x/c'])
  assert.equal(ex.busy, false)
  assert.equal(ex.queued, 0)
  ex.stop()
  fs.rmSync(tmp, { recursive: true, force: true })
})

// --- таймауты по режиму (баг 2026-12-06: поиск висел 60 с) ---

test('timeoutFor: поиск не ждёт минуту', () => {
  // "search":110821 в логе: 60 с таймаута плюс очередь за зависшим запросом.
  // Замеренная норма поиска — 1.3-2 с, поэтому 12 с это уже сбой.
  const t = timeoutFor({ mode: 'search' })
  assert.ok(t <= 15000, 'поиск не должен ждать дольше 15 с, получено ' + t)
  assert.ok(t >= 5000, 'слишком мало: нормальный поиск иногда идёт 2 с, нужен запас')
})

test('timeoutFor: каталог YouTube Music ждёт меньше поиска', () => {
  // Каталог отвечает за 0.6 с — если молчит 10 с, он недоступен.
  assert.ok(timeoutFor({ mode: 'ytm' }) <= timeoutFor({ mode: 'search' }))
})

test('timeoutFor: извлечение ссылки получает больше времени', () => {
  // yt_dlp тянет player JS: 1.3-1.6 с норма, но первый запуск дольше.
  assert.ok(timeoutFor({ id: 'abc' }) > timeoutFor({ mode: 'search' }))
})

test('timeoutFor: неизвестный режим — общий таймаут', () => {
  assert.equal(timeoutFor({ mode: 'что-то' }), TIMEOUT_BY_MODE.default)
  assert.equal(timeoutFor({}), TIMEOUT_BY_MODE.default)
  assert.equal(timeoutFor(null), TIMEOUT_BY_MODE.default)
  assert.equal(timeoutFor(undefined), TIMEOUT_BY_MODE.default)
})

test('timeoutFor: все режимы меньше прежних 60 с', () => {
  for (const [mode, ms] of Object.entries(TIMEOUT_BY_MODE)) {
    assert.ok(ms < 60000, `режим ${mode} ждёт ${ms} мс — это снова минута тишины`)
    assert.ok(ms >= 5000, `режим ${mode} ждёт ${ms} мс — слишком мало для реальной сети`)
  }
})

test('timeoutFor: возвращает конечное число', () => {
  for (const req of [{ mode: 'search' }, { mode: 'ytm' }, { id: 'x' }, {}]) {
    const t = timeoutFor(req)
    assert.ok(Number.isFinite(t) && t > 0, 'таймаут должен быть положительным числом')
  }
})
