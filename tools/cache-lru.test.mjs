// Тесты вытеснения кэша: правило «сколько влезло — столько и живёт»,
// самый давний уходит первым, потолок в байтах, а не в штуках файлов.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { evictLru, cacheStats, capMbFromEnv, pruneDir, DEFAULT_CAP_MB, MIN_CAP_MB } from './cache-lru.mjs'

/** Временный каталог с файлами заданного размера и возраста. */
function makeDir(specs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lru-'))
  for (const [name, size, ageMs] of specs) {
    const p = path.join(dir, name)
    fs.writeFileSync(p, Buffer.alloc(size, 1))
    if (ageMs) {
      const t = new Date(Date.now() - ageMs)
      fs.utimesSync(p, t, t)
    }
  }
  return dir
}

const MB = 1024 * 1024

test('evictLru: влезает — не трогает ничего', () => {
  const dir = makeDir([['a.bin', 100, 0], ['b.bin', 100, 0]])
  const r = evictLru(dir, 10 * MB)
  assert.equal(r.removed, 0)
  assert.equal(fs.readdirSync(dir).length, 2)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('evictLru: при переполнении первым уходит самый давний', () => {
  // 4 файла по 1 МБ; потолок 2 МБ -> должно остаться около 1.7 МБ (keepRatio 0.85)
  const dir = makeDir([
    ['oldest.bin', MB, 4000],
    ['old.bin', MB, 3000],
    ['new.bin', MB, 1000],
    ['newest.bin', MB, 10],
  ])
  const r = evictLru(dir, 2 * MB)
  const left = fs.readdirSync(dir).sort()
  assert.ok(r.removed >= 2, 'должно удалиться минимум 2 файла, удалено ' + r.removed)
  assert.ok(!left.includes('oldest.bin'), 'самый давний обязан уйти')
  assert.ok(left.includes('newest.bin'), 'самый свежий обязан остаться')
  assert.ok(cacheStats(dir).bytes <= 2 * MB, 'объём должен влезть в потолок')
  fs.rmSync(dir, { recursive: true, force: true })
})

test('evictLru: срезает до keepRatio, а не ровно до потолка', () => {
  const dir = makeDir([1, 2, 3, 4, 5, 6].map((i) => ['f' + i + '.bin', MB, (7 - i) * 1000]))
  evictLru(dir, 4 * MB, { keepRatio: 0.5 })
  const after = cacheStats(dir).bytes
  assert.ok(after <= 2 * MB, 'при keepRatio 0.5 должно остаться не больше 2 МБ, осталось ' + after)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('evictLru: считает объём, а не количество файлов', () => {
  // 200 мелких файлов по 1 КБ — это 200 КБ, потолок 1 МБ: удалять нечего,
  // хотя файлов больше, чем старый лимит в 400 не превышен, а объём мал.
  const specs = Array.from({ length: 200 }, (_, i) => ['s' + i + '.bin', 1024, 1000])
  const dir = makeDir(specs)
  const r = evictLru(dir, 1 * MB)
  assert.equal(r.removed, 0, 'мелкие файлы не должны удаляться по счётчику')
  assert.equal(fs.readdirSync(dir).length, 200)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('evictLru: 400 тяжёлых файлов режутся по объёму', () => {
  // Это и есть регресс старого поведения: 400 файлов по 8 МБ = 3.2 ГБ.
  const dir = makeDir(Array.from({ length: 40 }, (_, i) => ['t' + i + '.bin', 8 * MB, (40 - i) * 1000]))
  const before = cacheStats(dir).bytes
  assert.ok(before > 300 * MB)
  const r = evictLru(dir, 100 * MB)
  assert.ok(r.removed > 0)
  assert.ok(cacheStats(dir).bytes <= 100 * MB)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('evictLru: пустой и несуществующий каталог не падают', () => {
  const dir = makeDir([])
  assert.deepEqual(evictLru(dir, MB).removed, 0)
  fs.rmSync(dir, { recursive: true, force: true })
  assert.equal(evictLru(path.join(os.tmpdir(), 'lru-no-such-dir-xyz'), MB).removed, 0)
})

test('evictLru: мусорный потолок не приводит к удалению всего', () => {
  const dir = makeDir([['a.bin', 1000, 0]])
  for (const bad of [0, -1, NaN, undefined, null]) {
    const r = evictLru(dir, bad)
    assert.equal(r.removed, 0, 'потолок ' + String(bad) + ' не должен ничего удалять')
  }
  assert.equal(fs.readdirSync(dir).length, 1)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('capMbFromEnv: дефолт, мусор и нижняя граница', () => {
  assert.equal(capMbFromEnv({}), DEFAULT_CAP_MB)
  assert.equal(capMbFromEnv({ MANGO_YT_CACHE_MB: '5000' }), 5000)
  assert.equal(capMbFromEnv({ MANGO_YT_CACHE_MB: '10' }), MIN_CAP_MB, 'ниже минимума не опускаемся')
  assert.equal(capMbFromEnv({ MANGO_YT_CACHE_MB: 'abc' }), DEFAULT_CAP_MB)
  assert.equal(capMbFromEnv({ MANGO_YT_CACHE_MB: '-5' }), DEFAULT_CAP_MB)
})

test('pruneDir: потолок в мегабайтах, а не в байтах', () => {
  const dir = makeDir([['a.bin', 2 * MB, 5000], ['b.bin', 2 * MB, 10]])
  const r = pruneDir(dir, { capMb: 1 })
  assert.ok(r.removed > 0)
  assert.ok(cacheStats(dir).bytes <= MB)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('cacheStats: считает файлы и байты', () => {
  const dir = makeDir([['a.bin', 100, 0], ['b.bin', 250, 0]])
  const s = cacheStats(dir)
  assert.equal(s.files, 2)
  assert.equal(s.bytes, 350)
  fs.rmSync(dir, { recursive: true, force: true })
})
