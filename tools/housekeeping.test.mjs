import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickVictims, DEFAULTS } from './housekeeping.mjs';

const F = (name, size, days) => ({ path: name, size, mtime: Date.now() - days * 24 * 3600 * 1000 });

test('pickVictims: под потолком ничего не трогает', () => {
  const files = [F('a', 10, 1), F('b', 10, 2)];
  assert.deepEqual(pickVictims(files, { capBytes: 100 }), []);
});

test('pickVictims: сначала старые, пока не влезет в 85% потолка', () => {
  const files = [F('new', 40, 1), F('old', 40, 9), F('mid', 40, 5)];
  const doomed = pickVictims(files, { capBytes: 60 });
  assert.deepEqual(doomed.map((f) => f.path), ['old', 'mid']);
});

test('pickVictims: просроченное удаляется даже под потолком', () => {
  const files = [F('fresh', 10, 1), F('stale', 10, 200)];
  const doomed = pickVictims(files, { capBytes: 1000, maxAgeMs: 120 * 24 * 3600 * 1000 });
  assert.deepEqual(doomed.map((f) => f.path), ['stale']);
});

test('DEFAULTS: потолки разумные, кэш эмбеддера не режется в ноль', () => {
  assert.ok(DEFAULTS.embedCacheMb >= 512);
  assert.ok(DEFAULTS.audioMb >= 1000);
  assert.ok(DEFAULTS.embedDays >= 30);
});
