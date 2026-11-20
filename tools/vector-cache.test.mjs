import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openCatalog, upsertTrack, setVector } from './catalog.mjs';
import { matrixFor, cosineAt, cosinePair, forgetMatrix } from './vector-cache.mjs';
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

test('cosineAt / cosinePair: совпадают с обычным косинусом', () => {
  const db = freshDb('cosine');
  add(db, 'A', 'x', [3, 4, 0]);
  add(db, 'B', 'y', [1, 0, 0]);
  const m = matrixFor(db);
  assert.ok(Math.abs(cosineAt(m, 0, [3, 4, 0]) - 1) < 1e-6);
  assert.ok(Math.abs(cosineAt(m, 0, [1, 0, 0]) - 0.6) < 1e-6);
  assert.ok(Math.abs(cosinePair(m, 0, 1) - 0.6) < 1e-6);
  assert.equal(cosineAt(m, 0, [0, 0, 0]), 0);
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
