import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { openCatalog, countTracks } from './catalog.mjs';
import { searchSeeds, isUsable } from './catalog-seed.mjs';

function freshDb(name) {
  const path = join(tmpdir(), `mango-seed-test-${name}-${process.pid}.db`);
  for (const p of [path, `${path}-wal`, `${path}-shm`]) rmSync(p, { force: true });
  return openCatalog(path);
}

test('tracks without preview are skipped', async () => {
  const db = freshDb('seed');
  const fetchJson = async () => ({
    data: [
      { id: 1, title: 'No preview', duration: 200, readable: true, preview: '', artist: { name: 'A' } },
      { id: 2, title: 'Has preview', duration: 200, readable: true, preview: 'http://e/2.mp3', artist: { name: 'A' } },
    ],
  });
  const res = await searchSeeds(db, { queries: ['a'], perQuery: 2, fetchJson, pauseMs: 0 });
  assert.equal(res.added, 1);
  assert.equal(res.skipped, 1);
  assert.equal(countTracks(db), 1);
});

test('isUsable rejects short clips and unreadable tracks', () => {
  assert.equal(isUsable({ title: 'x', preview: 'u', duration: 20, artist: { name: 'a' } }), false);
  assert.equal(isUsable({ title: 'x', preview: 'u', duration: 200, readable: false, artist: { name: 'a' } }), false);
  assert.equal(isUsable({ title: 'x', preview: 'u', duration: 200, artist: { name: 'a' } }), true);
});

test('failed query does not abort the batch', async () => {
  const db = freshDb('seed-fail');
  let calls = 0;
  const fetchJson = async () => {
    calls += 1;
    if (calls === 1) throw new Error('boom');
    return { data: [{ id: 3, title: 'Ok', duration: 180, preview: 'http://e/3.mp3', artist: { name: 'B' } }] };
  };
  const res = await searchSeeds(db, { queries: ['bad', 'good'], perQuery: 1, fetchJson, pauseMs: 0 });
  assert.equal(res.failed, 1);
  assert.equal(res.added, 1);
});
