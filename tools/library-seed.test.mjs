import test from 'node:test'
import assert from 'node:assert/strict'
import { libraryProfile, combinePriors, coldStartPrior, matchLibraryFiles, LIBRARY_MIN_TRACKS, LIBRARY_PRIOR_SHARE } from './library-seed.mjs'

const DIM = 8

/** Единичный вектор по одному направлению: удобно проверять, куда смотрит смесь. */
function axis(i, { dim = DIM, scale = 1 } = {}) {
  const v = new Array(dim).fill(0)
  v[i] = scale
  return v
}

function entry(i, { artist = 'A', title = 'T' + i, dim = DIM, axisIndex = null } = {}) {
  return { vec: axis(axisIndex === null ? i % dim : axisIndex, { dim }), artist, title }
}

/** n разных треков, все по одной оси — «библиотека одного направления». */
function lib(n, { dim = DIM, axisIndex = null } = {}) {
  const out = {}
  for (let i = 0; i < n; i++) out['id' + i] = entry(i, { dim, axisIndex })
  return out
}

function norm(v) {
  let s = 0
  for (const x of v) s += x * x
  return Math.sqrt(s)
}

test('пустая библиотека — не сигнал', () => {
  assert.equal(libraryProfile({}).vec, null)
  assert.equal(libraryProfile(null).vec, null)
  assert.equal(libraryProfile({}).count, 0)
})

test('меньше порога треков — профиля нет', () => {
  const p = libraryProfile(lib(LIBRARY_MIN_TRACKS - 1))
  assert.equal(p.vec, null)
  assert.equal(p.count, 0)
})

test('ровно порог — профиль появляется', () => {
  const p = libraryProfile(lib(LIBRARY_MIN_TRACKS))
  assert.ok(p.vec)
  assert.equal(p.count, LIBRARY_MIN_TRACKS)
  assert.equal(p.dim, DIM)
  assert.ok(Math.abs(norm(p.vec) - 1) < 1e-6, 'вектор должен быть единичной длины')
})

test('один и тот же трек дважды не получает двойной вес', () => {
  // Два трека по оси 0 (дубли в разном регистре) против восьми разных по оси 1.
  const input = {}
  for (let i = 0; i < 4; i++) input['a' + i] = { vec: axis(0), artist: 'X', title: 'Same' }
  for (let i = 0; i < 4; i++) input['b' + i] = { vec: axis(0), artist: 'x', title: 'same' }
  for (let i = 0; i < 8; i++) input['c' + i] = { vec: axis(1), artist: 'Y', title: 'Other' + i }
  const p = libraryProfile(input)
  assert.equal(p.count, 9, 'восемь дублей схлопнулись в один')
  // 1 трек по оси 0 против 8 по оси 1 — смесь должна смотреть заметно в ось 1.
  assert.ok(p.vec[1] > p.vec[0], 'ось 1 должна перевесить')
})

test('векторы другой размерности выбрасываются, а не ломают профиль', () => {
  const input = lib(8)
  input.bad = { vec: new Array(DIM + 4).fill(1), artist: 'Z', title: 'Bad' }
  input.short = { vec: [1, 2, 3], artist: 'Z', title: 'Short' }
  const p = libraryProfile(input)
  assert.equal(p.dim, DIM)
  assert.equal(p.count, 8)
})

test('артисты считаются по первому имени, отсортированы по частоте', () => {
  const input = {}
  for (let i = 0; i < 5; i++) input['a' + i] = { vec: axis(0), artist: 'Astxr', title: 'T' + i }
  for (let i = 0; i < 3; i++) input['b' + i] = { vec: axis(1), artist: 'MUPP & SADFRIENDD', title: 'U' + i }
  const p = libraryProfile(input)
  assert.deepEqual(p.artists[0], { name: 'Astxr', count: 5 })
  assert.deepEqual(p.artists[1], { name: 'MUPP', count: 3 })
})

test('combinePriors: 0.5 даёт ровно среднее двух осей', () => {
  const a = { vec: Float32Array.from(axis(0)), evidence: 10 }
  const b = { vec: Float32Array.from(axis(1)), evidence: 10 }
  const m = combinePriors(a, b, 0.5)
  assert.ok(Math.abs(m.vec[0] - m.vec[1]) < 1e-6, 'половины должны быть равны')
  assert.ok(Math.abs(norm(m.vec) - 1) < 1e-6)
  assert.equal(m.evidence, 20)
})

test('combinePriors: доля 0 и 1 — это ровно исходные векторы', () => {
  const a = { vec: Float32Array.from(axis(0)), evidence: 1 }
  const b = { vec: Float32Array.from(axis(1)), evidence: 1 }
  assert.ok(Math.abs(combinePriors(a, b, 0).vec[0] - 1) < 1e-6)
  assert.ok(Math.abs(combinePriors(a, b, 1).vec[1] - 1) < 1e-6)
})

test('combinePriors: без одной стороны возвращается другая, а не null', () => {
  const a = { vec: Float32Array.from(axis(0)), evidence: 1 }
  assert.equal(combinePriors(a, null, 0.5), a)
  assert.equal(combinePriors(null, a, 0.5), a)
  assert.equal(combinePriors(null, null, 0.5), null)
})

test('combinePriors: чужая размерность не смешивается', () => {
  const a = { vec: Float32Array.from(axis(0)), evidence: 1 }
  const b = { vec: Float32Array.from(new Array(DIM + 2).fill(1)), evidence: 1 }
  assert.equal(combinePriors(a, b, 0.5), a)
})

test('coldStartPrior: библиотеки нет — возвращается выбор онбординга как есть', () => {
  const choice = { vec: Float32Array.from(axis(3)), evidence: 47, topArtists: ['Кино'] }
  assert.equal(coldStartPrior({}, { choiceProfile: choice }), choice)
  assert.equal(coldStartPrior(lib(LIBRARY_MIN_TRACKS - 1), { choiceProfile: choice }), choice)
})

test('coldStartPrior: библиотека есть — она ведёт, выбор поправляет', () => {
  // Библиотека целиком по оси 0, выбор онбординга — по оси 1.
  const choice = { vec: Float32Array.from(axis(1)), evidence: 47 }
  const p = coldStartPrior(lib(40, { axisIndex: 0 }), { choiceProfile: choice })
  assert.ok(p.vec[0] > p.vec[1], 'ось библиотеки должна перевесить')
  // Смесь ортогональных осей: доли компонент — ровно 0.65 / 0.35.
  const got = p.vec[0] / (p.vec[0] + p.vec[1])
  assert.ok(Math.abs(got - LIBRARY_PRIOR_SHARE) < 1e-3, `доля библиотеки ${got.toFixed(3)} ≈ ${LIBRARY_PRIOR_SHARE}`)
})

test('coldStartPrior: без выбора в онбординге профиль всё равно строится', () => {
  const p = coldStartPrior(lib(40))
  assert.ok(p && p.vec)
  assert.ok(Math.abs(norm(p.vec) - 1) < 1e-6)
})

test('coldStartPrior: нулевая доля библиотеки оставляет выбор онбординга', () => {
  const choice = { vec: Float32Array.from(axis(1)), evidence: 5 }
  const p = coldStartPrior(lib(40), { choiceProfile: choice, libraryShare: 0 })
  assert.ok(Math.abs(p.vec[1] - 1) < 1e-6)
})

test('matchLibraryFiles: оставляет только треки, которые есть на диске', () => {
  const input = {
    a: { vec: axis(0), artist: 'Astxr', title: 'CONGASYATINA' },
    b: { vec: axis(1), artist: 'Kino', title: 'Группа крови' },
    c: { vec: axis(2), artist: 'Splean', title: 'Выхода нет' },
  }
  const names = ['Astxr - CONGASYATINA-k3f9.mp3', 'DeLoit - DARKNESS-x1.mp3']
  const got = matchLibraryFiles(input, names)
  assert.deepEqual(Object.keys(got), ['a'])
})

test('matchLibraryFiles: все слова артиста и названия должны найтись в ОДНОМ файле', () => {
  const input = {
    ok: { vec: axis(0), artist: 'Astxr', title: 'CONGASYATINA' },
    // Артист есть в одном файле, название — в другом: это не тот трек.
    split: { vec: axis(1), artist: 'Astxr', title: 'DARKNESS' },
  }
  const names = ['Astxr - CONGASYATINA-1.mp3', 'DeLoit - DARKNESS-2.mp3']
  assert.deepEqual(Object.keys(matchLibraryFiles(input, names)), ['ok'])
})

test('matchLibraryFiles: регистр и пунктуация не мешают', () => {
  const input = { a: { vec: axis(0), artist: 'АДЛИН', title: 'Зачем' } }
  assert.deepEqual(Object.keys(matchLibraryFiles(input, ['адлин - зачем - super slowed.mp3'])), ['a'])
})

test('matchLibraryFiles: пустой список файлов — пусто, а не падение', () => {
  const input = { a: { vec: axis(0), artist: 'X', title: 'Y' } }
  assert.deepEqual(matchLibraryFiles(input, []), {})
  assert.deepEqual(matchLibraryFiles(input, null), {})
  assert.deepEqual(matchLibraryFiles(null, ['X - Y.mp3']), {})
})

test('matchLibraryFiles: записи без вектора отбрасываются', () => {
  const input = { a: { artist: 'X', title: 'Y' } }
  assert.deepEqual(matchLibraryFiles(input, ['X - Y.mp3']), {})
})
