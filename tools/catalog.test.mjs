import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { openCatalog, upsertTrack, normalizeKey, setVector, getVector, countWithVectors, countTracks, listMissingVectors } from './catalog.mjs';

function freshDb(name) {
  const path = join(tmpdir(), `mango-catalog-test-${name}-${process.pid}.db`);
  rmSync(path, { force: true });
  rmSync(`${path}-wal`, { force: true });
  rmSync(`${path}-shm`, { force: true });
  return openCatalog(path);
}

test('normalizeKey collapses feat/&-variants', () => {
  assert.equal(normalizeKey('A & B', 'Track (feat. C)'), normalizeKey('A and B', 'Track'));
  assert.equal(normalizeKey('Kanye West', 'Runaway [Remastered]'), normalizeKey('kanye west', 'runaway'));
});

test('upsert is idempotent by normalized key', () => {
  const db = freshDb('upsert');
  const first = upsertTrack(db, { deezer_id: '1', artist: 'A & B', title: 'Track (feat. C)' });
  const second = upsertTrack(db, { deezer_id: '2', artist: 'A and B', title: 'Track' });
  assert.equal(first.inserted, true);
  assert.equal(second.inserted, false);
  assert.equal(first.id, second.id);
  assert.equal(countTracks(db), 1);
});

test('vector roundtrip', () => {
  const db = freshDb('vector');
  const { id } = upsertTrack(db, { artist: 'X', title: 'Y', preview_url: 'http://e/x.mp3' });
  setVector(db, id, [0.5, -0.25, 1], 'test-model');
  const vec = getVector(db, id);
  assert.ok(vec instanceof Float32Array);
  assert.deepEqual(Array.from(vec), [0.5, -0.25, 1]);
  assert.equal(countWithVectors(db), 1);
});

test('listMissingVectors only returns tracks with preview and no vector', () => {
  const db = freshDb('missing');
  const a = upsertTrack(db, { artist: 'A', title: 'one', preview_url: 'http://e/a.mp3' });
  upsertTrack(db, { artist: 'B', title: 'two', preview_url: null });
  const c = upsertTrack(db, { artist: 'C', title: 'three', preview_url: 'http://e/c.mp3' });
  setVector(db, c.id, [1, 0], 'test-model');
  const rows = listMissingVectors(db, 10);
  assert.deepEqual(rows.map((r) => r.id), [a.id]);
});
