import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openCatalog, upsertTrack, setVector } from './catalog.mjs';
import { matrixFor, cosineAt, cosinePair, centerVector, forgetMatrix } from './vector-cache.mjs';
import { rankCatalog } from './wave-catalog.mjs';

function freshDb(name) {
  const p = join(tmpdir(), `mango-vec-${name}-${process.pid}.db`);
  for (const f of [p, `${p}-wal`, `${p}-shm`]) rmSync(f, { force: true });
  return openCatalog(p);
}
function add(db, artist, title, vec) {
  const { id } = upsertTrack(db, { artist, title, preview_url: 'http://e/x.mp3' });
  setVector(db, id, vec, 'test');
  return id;
}

test('matrixFor: повторный вызов отдаёт тот же объект (ничего не читает)', () => {
  const db = freshDb('cache');
  add(db, 'A', 'one', [1, 0, 0]);
  const a = matrixFor(db, { maxAgeMs: 0 });
  const b = matrixFor(db, { maxAgeMs: 0 });
  assert.equal(a, b);
  assert.equal(a.count, 1);
});

test('matrixFor: новый вектор виден без перезапуска (инвалидация по отпечатку)', () => {
  const db = freshDb('invalidate');
  add(db, 'A', 'one', [1, 0, 0]);
  const before = matrixFor(db, { maxAgeMs: 0 });
  assert.equal(before.count, 1);
  add(db, 'B', 'two', [0, 1, 0]);
  const after = matrixFor(db, { maxAgeMs: 0 });
  assert.notEqual(after, before);
  assert.equal(after.count, 2);
});

test('cosineAt / cosinePair: косинус в центрированном пространстве', () => {
  const db = freshDb('cosine');
  add(db, 'A', 'x', [3, 4, 0]);
  add(db, 'B', 'y', [1, 0, 0]);
  const m = matrixFor(db);
  assert.ok(m.centered, 'по умолчанию матрица центрирована');
  // Вектор сам с собой после центрирования — единица.
  const self = centerVector(m, [3, 4, 0]);
  assert.ok(Math.abs(cosineAt(m, 0, self) - 1) < 1e-6);
  // Нулевой вектор остаётся нулевым.
  assert.equal(cosineAt(m, 0, [0, 0, 0]), 0);
  // Центрированный косинус не равен сырому: у двух векторов есть общее направление,
  // и именно его вычитание и есть смысл правки.
  const raw = 0.6;
  assert.ok(Math.abs(cosinePair(m, 0, 1) - raw) > 1e-3, 'центрирование должно менять косинус');
});

test('centerVector: сырое пространство при выключенном центрировании', () => {
  // Имитируем матрицу без центрирования — так работает WAVE_CENTER=0.
  const raw = { dim: 3, centered: false, mean: null };
  assert.deepEqual(centerVector(raw, [3, 4, 0]), [3, 4, 0]);
  const cen = { dim: 3, centered: true, mean: [1, 1, 0] };
  const out = centerVector(cen, [3, 4, 0]);
  assert.ok(out, 'центрированный вектор посчитан');
  assert.ok(Math.abs(Math.hypot(out[0], out[1], out[2]) - 1) < 1e-6, 'норма единичная');
  assert.ok(Math.abs(out[0] - 2 / Math.hypot(2, 3)) < 1e-6);
  // Вектор, совпавший со средним, вырождается — вызывающий откатится на сырой.
  assert.equal(centerVector(cen, [1, 1, 0]), null);
});

test('центрирование убирает общее направление: медиана случайных пар ~0', () => {
  const db = freshDb('aniso');
  // Все векторы смещены общим направлением — как у MuQ (норма среднего = 68% типичной).
  const bias = [0.9, 0.9, 0.9, 0.9];
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (let i = 0; i < 60; i += 1) {
    const v = [rnd() - 0.5, rnd() - 0.5, rnd() - 0.5, rnd() - 0.5].map((x, k) => x + bias[k]);
    add(db, 'a' + i, 't' + i, v);
  }
  const m = matrixFor(db);
  const vals = [];
  for (let i = 0; i < 60; i += 1) for (let j = i + 1; j < 60; j += 1) vals.push(cosinePair(m, i, j));
  vals.sort((x, y) => x - y);
  const median = vals[Math.floor(vals.length / 2)];
  assert.ok(Math.abs(median) < 0.25, 'медиана центрированных пар близка к нулю, а не к 0.5: ' + median);
  const spread = vals[Math.floor(vals.length * 0.9)] - vals[Math.floor(vals.length * 0.1)];
  assert.ok(spread > 0.5, 'разброс должен быть широким: ' + spread);
});

test('rankCatalog на матрице: исключения не попадают в выдачу, порядок по близости', () => {
  const db = freshDb('rank');
  const near = add(db, 'A', 'near', [1, 0, 0]);
  add(db, 'B', 'mid', [0.7, 0.7, 0]);
  add(db, 'C', 'far', [0, 1, 0]);
  const res = rankCatalog(db, { profile: Float32Array.from([1, 0, 0]), limit: 3, perArtist: 1 });
  assert.equal(res[0].id, near);
  const excluded = rankCatalog(db, { profile: Float32Array.from([1, 0, 0]), limit: 3, perArtist: 1, excludeIds: new Set([near]) });
  assert.ok(!excluded.some((r) => r.id === near));
  assert.equal(excluded.length, 2);
});

test('rankCatalog: три вызова подряд дают одинаковый результат (нет скрытого состояния)', () => {
  const db = freshDb('stable');
  for (let i = 0; i < 30; i += 1) add(db, 'A' + (i % 5), 't' + i, [1 - i / 40, i / 40, 0]);
  const p = Float32Array.from([1, 0, 0]);
  const a = rankCatalog(db, { profile: p, limit: 10, perArtist: 2 }).map((r) => r.id);
  const b = rankCatalog(db, { profile: p, limit: 10, perArtist: 2 }).map((r) => r.id);
  const c = rankCatalog(db, { profile: p, limit: 10, perArtist: 2 }).map((r) => r.id);
  assert.deepEqual(a, b);
  assert.deepEqual(b, c);
  forgetMatrix(db);
});
