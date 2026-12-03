import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calmAxis, energyAt, energyOf, rankedByEnergy, anchorCount, CALM_GENRES, MIN_ANCHORS } from './energy-axis.mjs';

/**
 * Матрица в том же виде, что отдаёт vector-cache.matrixFor: строки уже
 * центрированы и нормированы. dim=3, чтобы видеть направление глазами:
 * [1,0,0] — «спокойное», [0,1,0] — «энергичное», [0,0,1] — «никакое».
 */
function makeMatrix(rows) {
  const dim = 3;
  const count = rows.length;
  const mat = new Float32Array(count * dim);
  const meta = new Array(count);
  for (let i = 0; i < count; i += 1) {
    const v = rows[i].vec;
    let n = 0;
    for (const x of v) n += x * x;
    n = Math.sqrt(n) || 1;
    for (let k = 0; k < dim; k += 1) mat[i * dim + k] = v[k] / n;
    meta[i] = { id: i + 1, artist: rows[i].artist || 'A' + i, title: 'T' + i, genre: rows[i].genre || '' };
  }
  return { mat, dim, count, meta, centered: true, mean: new Float64Array(dim) };
}

// В реальном 512-мерном пространстве энергичное лежит примерно ПРОТИВОПОЛОЖНО
// спокойному (замер на каталоге: топ спокойного — лоу-фай, низ — хардстайл,
// energy -0.5). Поэтому ось [1,0,0] против [-1,0,0], а не ортогонально:
// ортогональный вектор дал бы 0 и не поймал бы ни одного края.
const CALM = (genre, artist) => ({ vec: [1, 0, 0], genre, artist });
const LOUD = (genre, artist) => ({ vec: [-1, 0, 0], genre, artist });

/** Восемь якорей — ровно порог MIN_ANCHORS. */
const calmRows = [
  CALM('Ambient', 'Aphex Twin'),
  CALM('New Age', 'Enya'),
  CALM('Easy Listening', 'Drxnk'),
  CALM('Lounge', 'Adele'),
  CALM('Classical', 'Bach'),
  CALM('Instrumental', 'FM STAR'),
  CALM('Piano', 'Yiruma'),
  CALM('Downtempo', 'Nightmares on Wax'),
];
const loudRows = [
  LOUD('Hardcore', 'S3RL'),
  LOUD('Dance', 'MEZZIA'),
  LOUD('Hardstyle', 'ProdArvee'),
];
const neutral = [{ vec: [0, 1, 0], genre: 'Pop', artist: 'Someone' }];

test('calmAxis: строится по якорям и смотрит в сторону спокойного', () => {
  const m = makeMatrix([...calmRows, ...loudRows, ...neutral]);
  const axis = calmAxis(m);
  assert.ok(axis, 'ось должна построиться: якорей 8');
  assert.equal(axis.length, 3);
  assert.ok(axis[0] > 0.9, `первая компонента должна быть большой, получили ${axis[0]}`);
  assert.ok(Math.abs(axis[1]) < 0.1, 'нейтральная компонента не должна протекать в ось');
});

test('energyAt: спокойное положительно, энергичное отрицательно', () => {
  const m = makeMatrix([...calmRows, ...loudRows, ...neutral]);
  const axis = calmAxis(m);
  for (let i = 0; i < calmRows.length; i += 1) {
    assert.ok(energyAt(m, axis, i) > 0.9, `якорь ${i} должен быть спокойным`);
  }
  for (let i = calmRows.length; i < calmRows.length + loudRows.length; i += 1) {
    assert.ok(energyAt(m, axis, i) < -0.9, `энергичный ${i} должен быть отрицательным`);
  }
  const n = calmRows.length + loudRows.length;
  assert.ok(Math.abs(energyAt(m, axis, n)) < 0.1, 'нейтральное около нуля');
});

test('energyAt: индексы вне диапазона дают 0, а не падение', () => {
  const m = makeMatrix([...calmRows, ...loudRows]);
  const axis = calmAxis(m);
  assert.equal(energyAt(m, axis, -1), 0);
  assert.equal(energyAt(m, axis, 999), 0);
  assert.equal(energyAt(m, null, 0), 0);
});

test('calmAxis: мало якорей — оси нет', () => {
  // Семь спокойных при пороге восемь: центроид был бы случайным.
  const m = makeMatrix(calmRows.slice(0, MIN_ANCHORS - 1));
  assert.equal(calmAxis(m), null);
  assert.equal(anchorCount(m), MIN_ANCHORS - 1);
});

test('calmAxis: якоря считаются по подстроке жанра', () => {
  // В каталоге встречается 'Hip-Hop/Rap', а не 'Rap'; спокойные — тем более
  // с уточнениями вроде 'Classical Crossover'.
  const m = makeMatrix([
    { vec: [1, 0, 0], genre: 'Classical Crossover' },
    { vec: [1, 0, 0], genre: 'AMBIENT' },
    ...calmRows,
  ]);
  assert.ok(anchorCount(m) >= 10);
  assert.ok(calmAxis(m));
});

test('calmAxis: кэш отдаёт тот же объект для той же матрицы', () => {
  const m = makeMatrix([...calmRows, ...loudRows]);
  assert.equal(calmAxis(m), calmAxis(m));
});

test('calmAxis: новая матрица пересчитывается, а не берёт старую ось', () => {
  const a = makeMatrix([...calmRows, ...loudRows]);
  // Другая матрица: спокойное теперь по второй оси.
  const b = makeMatrix(calmRows.map(() => ({ vec: [0, 1, 0], genre: 'Ambient' })));
  const axisA = calmAxis(a);
  const axisB = calmAxis(b);
  assert.ok(axisA[0] > 0.9);
  assert.ok(axisB[1] > 0.9, 'ось второй матрицы смотрит в свою сторону');
});

test('rankedByEnergy: спокойные впереди, энергичные в хвосте', () => {
  const m = makeMatrix([...loudRows, ...calmRows, ...neutral]);
  const axis = calmAxis(m);
  const calm = rankedByEnergy(m, axis, { direction: 'calm', limit: 5 });
  assert.equal(calm.length, 5);
  for (let k = 1; k < calm.length; k += 1) assert.ok(calm[k - 1].energy >= calm[k].energy);

  const loud = rankedByEnergy(m, axis, { direction: 'loud', limit: 5 });
  for (let k = 1; k < loud.length; k += 1) assert.ok(loud[k - 1].energy <= loud[k].energy);
  assert.ok(loud[0].energy < -0.9, 'первым идёт самое энергичное');
});

test('rankedByEnergy: min/max сужают пул', () => {
  const m = makeMatrix([...loudRows, ...calmRows, ...neutral]);
  const axis = calmAxis(m);
  const onlyCalm = rankedByEnergy(m, axis, { min: 0.5, max: 1, limit: 100 });
  assert.equal(onlyCalm.length, calmRows.length);
  for (const x of onlyCalm) assert.ok(x.energy >= 0.5);
});

test('energyOf: сырой вектор центрируется по среднему каталога', () => {
  const m = makeMatrix([...calmRows, ...loudRows]);
  const axis = calmAxis(m);
  // mean нулевой, поэтому сырой [1,0,0] даёт ту же единицу.
  assert.ok(energyOf(m, axis, [1, 0, 0]) > 0.9);
  assert.ok(energyOf(m, axis, [-1, 0, 0]) < -0.9);
  // Масштаб не важен: направление то же.
  assert.ok(energyOf(m, axis, [5, 0, 0]) > 0.9);
});

test('energyOf: вырожденный вектор даёт 0, а не NaN', () => {
  const m = makeMatrix([...calmRows, ...loudRows]);
  const axis = calmAxis(m);
  assert.equal(energyOf(m, axis, [0, 0, 0]), 0);
  assert.equal(energyOf(m, axis, []), 0);
  assert.equal(energyOf(m, null, [1, 0, 0]), 0);
});

test('energyOf и energyAt согласованы', () => {
  const m = makeMatrix([...calmRows, ...loudRows, ...neutral]);
  const axis = calmAxis(m);
  for (let i = 0; i < m.count; i += 1) {
    const raw = Array.from(m.mat.slice(i * m.dim, i * m.dim + m.dim));
    assert.ok(Math.abs(energyAt(m, axis, i) - energyOf(m, axis, raw)) < 1e-5, `строка ${i}`);
  }
});

test('CALM_GENRES не содержит энергичных жанров', () => {
  // Защита от расширения списка «на глаз»: попавший сюда хардстайл развернёт ось.
  for (const bad of ['hardcore', 'hardstyle', 'dance', 'techno', 'rock', 'hip-hop']) {
    assert.ok(!CALM_GENRES.includes(bad), `${bad} не должен быть якорем спокойного`);
  }
});
