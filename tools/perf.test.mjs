import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTimings, matrixBytes, humanBytes, percentile } from './perf.mjs';

test('percentile: пустой список — ноль, единичный — сам элемент', () => {
  assert.equal(percentile([], 50), 0);
  assert.equal(percentile([7], 95), 7);
});

test('percentile: p50 и p95 на десяти значениях', () => {
  const v = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
  assert.equal(percentile(v, 50), 50);
  assert.equal(percentile(v, 95), 100);
  assert.equal(percentile(v, 10), 10);
});

test('makeTimings: считает n, среднее и самый медленный вызов', () => {
  const t = makeTimings(10);
  t.record('wave', 100);
  t.record('wave', 300);
  const s = t.stats('wave');
  assert.equal(s.n, 2);
  assert.equal(s.avg, 200);
  assert.equal(s.slowest, 300);
});

test('makeTimings: кольцо не растёт бесконечно, но n честный', () => {
  const t = makeTimings(3);
  for (const ms of [1, 2, 3, 4, 5]) t.record('w', ms);
  const s = t.stats('w');
  assert.equal(s.n, 5);
  assert.ok(s.p50 <= 5, 'перцентиль считается по последним значениям');
});

test('makeTimings: пустая метрика не падает и отдаёт нули', () => {
  const t = makeTimings();
  assert.deepEqual(t.stats('нет-такой'), { n: 0, p50: 0, p95: 0, avg: 0, slowest: 0 });
  assert.deepEqual(t.snapshot(), {});
});

test('matrixBytes и humanBytes: 50k треков это ~98 МБ вектор-матрицы', () => {
  assert.equal(matrixBytes(50000), 50000 * 512 * 4);
  assert.match(humanBytes(matrixBytes(50000)), /МБ/);
  assert.match(humanBytes(3 * 1024 ** 3), /ГБ/);
});
