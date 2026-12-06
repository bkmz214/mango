// Тесты режима ytm в живом экстракторе (tools/yt-extract.py).
//
// Зачем. Гибридный поиск ставит каталог YouTube Music первым, а он живёт в
// питоновском процессе. Если ответ каталога не ляжет в ту же форму, что ответ
// ytsearch (id/duration/title/channel), pickBest молча не найдёт ничего, и
// гибрид тихо превратится в обычный поиск — без ошибки и без лога.
//
// Сеть не нужна: подставляем свой ytmusicapi через PYTHONPATH. Это ловит то,
// что ломается чаще всего — переименование полей в чужой библиотеке.
//
// Важно: встроенный python из bin/ игнорирует PYTHONPATH (у него ._pth), поэтому
// для подстановки нужен обычный Python с yt_dlp. Такой ищем среди кандидатов.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const ROOT = path.dirname(new URL('.', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const SCRIPT = path.join(ROOT, 'tools', 'yt-extract.py')

/** Python, который умеет yt_dlp и слушается PYTHONPATH. Пусто — тесты пропускаются. */
function pythonForFake() {
  const probe = fs.mkdtempSync(path.join(os.tmpdir(), 'py-probe-'))
  fs.writeFileSync(path.join(probe, 'probe_marker.py'), 'MARK = 1\n')
  const candidates = [
    'C:\\Python313\\python.exe',
    'C:\\Python312\\python.exe',
    path.join(ROOT, 'embedder', '.venv', 'Scripts', 'python.exe'),
    'python',
  ]
  try {
    for (const py of candidates) {
      const r = spawnSync(py, ['-c', 'import yt_dlp, probe_marker; print(probe_marker.MARK)'], {
        // Без PYTHONNOUSERSITE: у системного Python yt_dlp лежит в user site.
        env: { ...process.env, PYTHONPATH: probe },
        encoding: 'utf8', timeout: 60000, windowsHide: true,
      })
      if (r.status === 0 && String(r.stdout).trim() === '1') return py
    }
    return ''
  } finally {
    fs.rmSync(probe, { recursive: true, force: true })
  }
}

const PY = pythonForFake()
const skip = PY ? false : 'нет python, который слушает PYTHONPATH и знает yt_dlp'

function startExtractor({ fake }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ytm-fake-'))
  if (fake) fs.writeFileSync(path.join(dir, 'ytmusicapi.py'), fake)
  // PYTHONPATH идёт раньше site-packages, поэтому подставной модуль побеждает.
  const env = { ...process.env, PYTHONPATH: dir, PYTHONIOENCODING: 'utf-8' }
  const child = spawn(PY, [SCRIPT], { cwd: ROOT, windowsHide: true, env })
  let buf = ''
  const waiters = []
  child.stdout.on('data', (d) => {
    buf += d.toString('utf8')
    let i
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim()
      buf = buf.slice(i + 1)
      if (!line) continue
      try { waiters.shift()?.(JSON.parse(line)) } catch { /* мусор */ }
    }
  })
  const ready = new Promise((res) => waiters.push(res))
  const ask = (req) => new Promise((res) => { waiters.push(res); child.stdin.write(JSON.stringify(req) + '\n') })
  return {
    ready,
    ask,
    stop: () => {
      try { child.stdin.end() } catch { /* уже */ }
      try { child.kill() } catch { /* уже */ }
      fs.rmSync(dir, { recursive: true, force: true })
    },
  }
}

test('режим ytm: ответ каталога ложится в форму ytsearch', { skip }, async () => {
  const fake = [
    'class YTMusic:',
    '    def search(self, q, filter=None, limit=8):',
    '        return [',
    "            {'videoId': 'abc123', 'title': 'Overflow', 'duration_seconds': 133,",
    "             'artists': [{'name': 'PANICX'}, {'name': 'SH3TLVIZ'}]},",
    "            {'videoId': 'def456', 'title': 'Overflow (Slowed)', 'duration_seconds': 140,",
    "             'artists': [{'name': 'PANICX'}]},",
    "            {'videoId': None, 'title': 'без id', 'artists': []},",
    '        ]',
    '',
  ].join('\n')
  const ex = startExtractor({ fake })
  await ex.ready
  const r = await ex.ask({ mode: 'ytm', artist: 'PANICX & SH3TLVIZ', title: 'Overflow', n: 8 })
  ex.stop()

  assert.equal(r.ok, true, 'режим ytm ответил ошибкой: ' + r.error)
  assert.equal(r.candidates.length, 2, 'кандидат без videoId должен отбрасываться')
  const first = r.candidates[0]
  assert.equal(first.id, 'abc123')
  assert.equal(first.duration, 133)
  assert.equal(first.title, 'Overflow')
  // Артисты приходят списком, а правила выбора (yt-resolve.mjs) ждут строку.
  assert.equal(first.channel, 'PANICX, SH3TLVIZ')
})

test('режим ytm: нет пакета — честный ok:false, а не падение', { skip }, async () => {
  // ytmusicapi не подставлен, а в этом Python его нет: импорт обязан упасть.
  const ex = startExtractor({ fake: null })
  await ex.ready
  const r = await ex.ask({ mode: 'ytm', artist: 'Кто-то', title: 'Что-то', n: 8 })
  ex.stop()

  assert.equal(r.ok, false, 'без пакета режим не должен отвечать успехом')
  assert.match(String(r.error || ''), /ytmusicapi|No module/i)
})

test('режим ytm: пустой запрос не идёт в каталог', { skip }, async () => {
  const fake = [
    'class YTMusic:',
    '    def search(self, *a, **k):',
    '        raise AssertionError("каталог не должен вызываться")',
    '',
  ].join('\n')
  const ex = startExtractor({ fake })
  await ex.ready
  const r = await ex.ask({ mode: 'ytm', artist: '', title: '', n: 8 })
  ex.stop()

  assert.equal(r.ok, false)
  assert.match(String(r.error || ''), /artist|title/i)
})

test('обычный поиск продолжает работать при подставном каталоге', { skip }, async () => {
  // Гибрид не должен ломать старый путь: режим search обязан отвечать как раньше.
  const fake = 'class YTMusic:\n    def search(self, *a, **k):\n        return []\n'
  const ex = startExtractor({ fake })
  await ex.ready
  const r = await ex.ask({ mode: 'search', q: 'Hard Bass School Slav', n: 3 })
  ex.stop()

  // Сеть может не ответить — тогда ok:false с ошибкой; главное, что режим жив
  // и не падает от того, что рядом лежит ytmusicapi.
  assert.equal(typeof r.ok, 'boolean')
  if (r.ok) assert.ok(Array.isArray(r.candidates))
  else assert.ok(String(r.error || '').length > 0)
})
