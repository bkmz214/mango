import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { openCatalog, upsertTrack, setVector } from './catalog.mjs';
import { cosine, buildProfile, profileFromSeed, rankCatalog } from './wave-catalog.mjs';

function freshDb(name) {
  const path = join(tmpdir(), `mango-wave-test-${name}-${process.pid}.db`);
  for (const p of [path, `${path}-wal`, `${path}-shm`]) rmSync(p, { force: true });
  return openCatalog(path);
}

function addTrack(db, artist, title, vec, popularity = 0) {
  const { id } = upsertTrack(db, { artist, title, preview_url: `http://e/${encodeURIComponent(title)}.mp3`, popularity });
  setVector(db, id, vec, 'test');
  return id;
}

test('cosine is orthogonal-safe', () => {
  assert.equal(cosine([1, 0], [0, 1]), 0);
  assert.equal(cosine([1, 0], [1, 0]), 1);
  assert.equal(cosine([0, 0], [1, 0]), 0);
});

test('profile points towards liked track and away from skipped', () => {
  const db = freshDb('profile');
  const liked = addTrack(db, 'A', 'liked', [1, 0, 0]);
  const skipped = addTrack(db, 'B', 'skipped', [0, 1, 0]);
  const now = Date.now();
  const { vec, evidence } = buildProfile(db, [
    { type: 'like', artist: 'A', title: 'liked', ts: now },
    { type: 'skip', artist: 'B', title: 'skipped', ts: now },
  ]);
  assert.ok(vec);
  assert.ok(evidence > 0);
  assert.ok(cosine(vec, [1, 0, 0]) > cosine(vec, [0, 1, 0]));
  assert.ok(cosine(vec, [1, 0, 0]) > 0.5);
  assert.equal(liked !== skipped, true);
});

test('profile ignores tracks that are not in catalog', () => {
  const db = freshDb('profile-miss');
  addTrack(db, 'A', 'known', [1, 0]);
  const { vec, evidence } = buildProfile(db, [{ type: 'like', artist: 'Z', title: 'unknown', ts: Date.now() }]);
  assert.equal(vec, null);
  assert.equal(evidence, 0);
});

test('rankCatalog puts the closest track first and caps per artist', () => {
  const db = freshDb('rank');
  const near = addTrack(db, 'A', 'near', [1, 0, 0]);
  addTrack(db, 'A', 'near2', [0.98, 0.02, 0]);
  addTrack(db, 'B', 'far', [0, 1, 0]);
  const res = rankCatalog(db, { profile: Float32Array.from([1, 0, 0]), limit: 2, perArtist: 1 });
  assert.equal(res.length, 2);
  assert.equal(res[0].id, near);
  assert.equal(new Set(res.map((r) => r.artist)).size, 2);
  assert.ok(res[0].reason.startsWith('похоже') || res[0].reason === 'новое для тебя');
});

test('rankCatalog without profile falls back to popularity', () => {
  const db = freshDb('rank-empty');
  addTrack(db, 'A', 'low', [1, 0], 1);
  const hot = addTrack(db, 'B', 'hot', [0, 1], 100);
  const res = rankCatalog(db, { profile: null, limit: 1 });
  assert.equal(res[0].id, hot);
  assert.equal(res[0].reason, 'старт');
});

test('profileFromSeed uses the seed track vector', () => {
  const db = freshDb('seed');
  const id = addTrack(db, 'A', 'seed', [1, 0, 0]);
  const p = profileFromSeed(db, id);
  assert.ok(p.vec instanceof Float32Array);
  assert.ok(cosine(p.vec, [1, 0, 0]) > 0.99);
});
