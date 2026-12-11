// Тесты вытеснения кэша: правило «сколько влезло — столько и живёт»,
// самый давний уходит первым, потолок в байтах, а не в штуках файлов.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { evictLru, cacheStats, capMbFromEnv, pruneDir, DEFAULT_CAP_MB, MIN_CAP_MB, MIN_CACHE_BYTES, cacheFileOk, dropBadCacheFile, sharedCapBytes, ytCacheKey } from './cache-lru.mjs'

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

// --- годность файла кэша (баг 2026-12-06: пустой файл считался готовым треком) ---

test('cacheFileOk: пустой файл — не годен', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ok-'))
  const p = path.join(dir, 'empty.m4a')
  fs.writeFileSync(p, '')
  // Именно этот случай ломал воспроизведение: fs.existsSync давал true,
  // хаб отдавал 0 байт, браузер не декодировал, играло превью.
  assert.equal(cacheFileOk(p), false)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('cacheFileOk: обрывок меньше порога — не годен', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ok-'))
  const p = path.join(dir, 'short.m4a')
  fs.writeFileSync(p, Buffer.alloc(MIN_CACHE_BYTES - 1, 1))
  assert.equal(cacheFileOk(p), false)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('cacheFileOk: файл на пороге и выше — годен', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ok-'))
  const at = path.join(dir, 'at.m4a')
  const above = path.join(dir, 'above.m4a')
  fs.writeFileSync(at, Buffer.alloc(MIN_CACHE_BYTES, 1))
  fs.writeFileSync(above, Buffer.alloc(MIN_CACHE_BYTES * 4, 1))
  assert.equal(cacheFileOk(at), true)
  assert.equal(cacheFileOk(above), true)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('cacheFileOk: нет файла — не годен, не бросает', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ok-'))
  assert.equal(cacheFileOk(path.join(dir, 'nope.m4a')), false)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('cacheFileOk: каталог вместо файла — не годен', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ok-'))
  const sub = path.join(dir, 'sub.m4a')
  fs.mkdirSync(sub)
  assert.equal(cacheFileOk(sub), false)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('cacheFileOk: свой порог перекрывает встроенный', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ok-'))
  const p = path.join(dir, 'a.m4a')
  fs.writeFileSync(p, Buffer.alloc(1000, 1))
  assert.equal(cacheFileOk(p), false)
  assert.equal(cacheFileOk(p, 500), true)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('dropBadCacheFile: удаляет пустой файл и его паспорт', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'drop-'))
  const p = path.join(dir, 'bad.m4a')
  fs.writeFileSync(p, '')
  fs.writeFileSync(p + '.json', JSON.stringify({ id: 'x' }))
  assert.equal(dropBadCacheFile(p), true)
  assert.equal(fs.existsSync(p), false)
  // Паспорт без файла — мусор, который путает следующую сверку.
  assert.equal(fs.existsSync(p + '.json'), false)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('dropBadCacheFile: годный файл не трогает', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'drop-'))
  const p = path.join(dir, 'good.m4a')
  fs.writeFileSync(p, Buffer.alloc(MIN_CACHE_BYTES * 2, 1))
  fs.writeFileSync(p + '.json', JSON.stringify({ id: 'x' }))
  assert.equal(dropBadCacheFile(p), false)
  assert.equal(fs.existsSync(p), true)
  assert.equal(fs.existsSync(p + '.json'), true)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('dropBadCacheFile: нет файла — false и без исключения', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'drop-'))
  assert.equal(dropBadCacheFile(path.join(dir, 'nope.m4a')), false)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('dropBadCacheFile: не трогает файл, который ещё пишется (ниже порога)', () => {
  // Вызывающий код обязан сам проверить «качается ли уже»: функция слепа.
  // Тест фиксирует контракт — без этой проверки живой прогресс был бы снесён.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'drop-'))
  const p = path.join(dir, 'growing.m4a')
  fs.writeFileSync(p, Buffer.alloc(1024, 1))
  assert.equal(cacheFileOk(p), false)
  assert.equal(dropBadCacheFile(p), true)
  fs.rmSync(dir, { recursive: true, force: true })
})

// --- общий потолок на два каталога (yt и sc) ---

test('sharedCapBytes: пустой второй каталог — весь потолок первому', () => {
  const GB = 1024 * 1024 * 1024
  assert.equal(sharedCapBytes(1.5 * GB, 0), 1.5 * GB)
})

test('sharedCapBytes: второй каталог вычитается', () => {
  const MB = 1024 * 1024
  // 1500 - 500 = 1000 МБ первому. Раньше каждый резался до полного потолка,
  // и вдвоём они занимали два потолка — вдвое больше заявленного.
  assert.equal(sharedCapBytes(1500 * MB, 500 * MB), 1000 * MB)
})

test('sharedCapBytes: второй каталог занял всё — работает нижняя граница', () => {
  const MB = 1024 * 1024
  // Без границы остался бы 0, и кэш первого каталога вычищался бы целиком.
  assert.equal(sharedCapBytes(1500 * MB, 1500 * MB, 64 * MB), 64 * MB)
  assert.equal(sharedCapBytes(1500 * MB, 2000 * MB, 64 * MB), 64 * MB)
})

test('sharedCapBytes: своя граница перекрывает встроенную', () => {
  const MB = 1024 * 1024
  assert.equal(sharedCapBytes(100 * MB, 100 * MB, 10 * MB), 10 * MB)
})

test('sharedCapBytes: мусор во втором значении считается нулём', () => {
  const MB = 1024 * 1024
  assert.equal(sharedCapBytes(1500 * MB, NaN), 1500 * MB)
  assert.equal(sharedCapBytes(1500 * MB, -5), 1500 * MB)
  assert.equal(sharedCapBytes(1500 * MB, undefined), 1500 * MB)
})

test('sharedCapBytes: нет потолка — 0, не бросает', () => {
  assert.equal(sharedCapBytes(0, 100), 0)
  assert.equal(sharedCapBytes(undefined, 100), 0)
  assert.equal(sharedCapBytes(NaN, 100), 0)
})

test('дефолтный потолок — 1.5 ГБ, а не 3', () => {
  // Замер 2026-12-06: медиана трека 3.1 МБ → 1500 МБ это ~480 треков,
  // неделя обычного слушания. Приложение не должно весить как игра.
  assert.equal(DEFAULT_CAP_MB, 1500)
  assert.equal(capMbFromEnv({}), 1500)
})

// --- Ключ кэша с качеством ---
//
// Тумблер «Высокое / Эконом» в интерфейсе передаётся как ?q=, но ключ файла
// его не учитывал: послушал в экономе — и высокое качество до вытеснения кэша
// отдавало тот же 128 kbps файл.

test('ytCacheKey: качество входит в ключ', () => {
  const hi = ytCacheKey('Artist', 'Title', 'high')
  const eco = ytCacheKey('Artist', 'Title', 'eco')
  assert.notEqual(hi, eco, 'высокое и эконом не должны делить один файл кэша')
  assert.equal(eco, hi + '.eco')
})

test('ytCacheKey: без качества и с high — один и тот же ключ', () => {
  // Все существующие файлы кэша скачаны в «высоком»: смена его имени обнулила
  // бы кэш у всех, поэтому имя оставлено прежним.
  assert.equal(ytCacheKey('A', 'T', 'high'), ytCacheKey('A', 'T', undefined))
  assert.equal(ytCacheKey('A', 'T', 'high'), ytCacheKey('A', 'T', ''))
})

test('ytCacheKey: регистр и мусор в аргументах не ломают ключ', () => {
  assert.equal(ytCacheKey('ARTIST', 'TITLE', 'high'), ytCacheKey('artist', 'title', 'high'))
  assert.equal(ytCacheKey(undefined, undefined, 'eco').length > 0, true)
  // Ключ идёт в имя файла — разделителей пути в нём быть не должно.
  assert.doesNotMatch(ytCacheKey('a/b', 'c\\d', 'eco'), /[\\/]/)
})
