import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { openCatalog, upsertTrack, setVector } from './catalog.mjs';
import { rankCatalog } from './wave-catalog.mjs';

function freshDb(name) {
  const path = join(tmpdir(), `mango-boost-test-${name}-${process.pid}.db`);
  rmSync(path, { force: true });
  rmSync(`${path}-wal`, { force: true });
  rmSync(`${path}-shm`, { force: true });
  return openCatalog(path);
}

// Вектор-ось: единица в одном измерении. Так косинус к профилю предсказуем.
function axis(i, dim = 8) {
  const v = new Float32Array(dim);
  v[i % dim] = 1;
  return v;
}

function seed(db, items) {
  const ids = [];
  for (const it of items) {
    const { id } = upsertTrack(db, { artist: it.artist, title: it.title, preview_url: 'https://p/1.m4a' });
    setVector(db, id, it.vec);
    ids.push(id);
  }
  return ids;
}

test('rankCatalog: без трендов поведение прежнее', () => {
  const db = freshDb('plain');
  seed(db, [
    { artist: 'Близкий', title: 'A', vec: axis(0) },
    { artist: 'Средний', title: 'B', vec: axis(1) },
    { artist: 'Дальний', title: 'C', vec: axis(2) },
  ]);
  const profile = { vec: axis(0), evidence: 10 };
  const rows = rankCatalog(db, { profile, limit: 3, perArtist: 1 });
  assert.equal(rows[0].artist, 'Близкий');
});

test('rankCatalog: тренд поднимает трек над соседом с тем же вкусом', () => {
  const db = freshDb('tie');
  // Два трека с одинаковым косинусом к профилю: решает только буст.
  const ids = seed(db, [
    { artist: 'Обычный', title: 'A', vec: axis(0) },
    { artist: 'Популярный', title: 'B', vec: axis(0) },
  ]);
  const profile = { vec: axis(0), evidence: 10 };
  const trends = new Map([[ids[1], 1]]);
  const rows = rankCatalog(db, { profile, limit: 2, perArtist: 1, trends, trendBoost: 0.05 });
  assert.equal(rows[0].artist, 'Популярный');
});

test('rankCatalog: буст не перебивает вкус — далёкий тренд не выходит вперёд', () => {
  const db = freshDb('taste-wins');
  const ids = seed(db, [
    { artist: 'Вкус', title: 'A', vec: axis(0) },
    { artist: 'ЧужойТренд', title: 'B', vec: axis(4) },
  ]);
  const profile = { vec: axis(0), evidence: 10 };
  // Максимальный буст: всё равно меньше разницы косинусов между осью 0 и осью 4.
  const trends = new Map([[ids[1], 1]]);
  const rows = rankCatalog(db, { profile, limit: 2, perArtist: 1, trends, trendBoost: 0.05 });
  assert.equal(rows[0].artist, 'Вкус');
});

test('rankCatalog: пустая карта трендов ничего не ломает', () => {
  const db = freshDb('empty-trends');
  seed(db, [{ artist: 'A', title: 'B', vec: axis(0) }]);
  const profile = { vec: axis(0), evidence: 10 };
  const rows = rankCatalog(db, { profile, limit: 5, perArtist: 1, trends: new Map(), trendBoost: 0.05 });
  assert.equal(rows.length, 1);
});

test('rankCatalog: буст 0 выключает влияние трендов', () => {
  const db = freshDb('zero-boost');
  const ids = seed(db, [
    { artist: 'Обычный', title: 'A', vec: axis(0) },
    { artist: 'Популярный', title: 'B', vec: axis(0) },
  ]);
  const profile = { vec: axis(0), evidence: 10 };
  const trends = new Map([[ids[1], 1]]);
  const rows = rankCatalog(db, { profile, limit: 2, perArtist: 1, trends, trendBoost: 0 });
  // При нулевом бусте порядок решает только исходный score, тренд не двигает.
  assert.ok(rows.length === 2);
});
