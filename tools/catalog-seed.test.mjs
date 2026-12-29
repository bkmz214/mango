import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { openCatalog, countTracks } from './catalog.mjs';
import { searchSeeds, isUsable, coverUrl } from './catalog-seed.mjs';

const track = (over = {}) => ({
  trackId: 1,
  trackName: 'Track',
  artistName: 'Artist',
  previewUrl: 'https://p/x.m4a',
  trackDurationMillis: 200000,
  trackTimeMillis: 200000,
  ...over,
});

test('tracks without preview are skipped', async () => {
  const path = join(tmpdir(), `mango-seed-test-${process.pid}.db`);
  for (const p of [path, `${path}-wal`, `${path}-shm`]) rmSync(p, { force: true });
  const db = openCatalog(path);

  const fetchJson = async () => ({
    results: [track({ trackId: 1, previewUrl: '' }), track({ trackId: 2 })],
  });
  const res = await searchSeeds(db, { queries: ['a'], perQuery: 2, fetchJson, pauseMs: 0 });
  assert.equal(res.added, 1);
  assert.equal(res.skipped, 1);
  assert.equal(countTracks(db), 1);
  assert.equal(db.prepare('SELECT popularity FROM tracks').get().popularity, 0, 'длительность не пишется как popularity');
  db.close();
});

test('isUsable rejects short clips', () => {
  assert.equal(isUsable(track({ trackTimeMillis: 20000 })), false);
  assert.equal(isUsable(track({ trackTimeMillis: 200000 })), true);
  assert.equal(isUsable(track({ previewUrl: '' })), false);
});

test('coverUrl upgrades artwork to 600x600', () => {
  assert.equal(
    coverUrl({ artworkUrl100: 'https://is1.mzstatic.com/image/thumb/x/100x100bb.jpg' }),
    'https://is1.mzstatic.com/image/thumb/x/600x600bb.jpg',
  );
  assert.equal(coverUrl({}), null);
});

test('failed query does not abort the batch', async () => {
  const path = join(tmpdir(), `mango-seed-fail-${process.pid}.db`);
  for (const p of [path, `${path}-wal`, `${path}-shm`]) rmSync(p, { force: true });
  const db = openCatalog(path);
  let calls = 0;
  const fetchJson = async () => {
    calls += 1;
    if (calls === 1) throw new Error('boom');
    return { results: [track({ trackId: 3 })] };
  };
  const res = await searchSeeds(db, { queries: ['bad', 'good'], perQuery: 1, fetchJson, pauseMs: 0 });
  assert.equal(res.failed, 1);
  assert.equal(res.added, 1);
});

test('seeding records full duration in seconds, including for an existing source ID', async t => {
  const db = openCatalog(':memory:');
  t.after(() => db.close());
  const seed = (ms) => searchSeeds(db, {
    queries: ['fixture'], pauseMs: 0,
    fetchJson: async () => ({ results: [track({ trackId: 123, trackTimeMillis: ms })] }),
  });
  await seed(201500);
  assert.equal(db.prepare('SELECT * FROM tracks').get().duration, 201.5);
  await seed(202000);
  const rows = db.prepare('SELECT * FROM tracks').all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].duration, 202);
});
