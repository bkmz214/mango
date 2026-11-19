import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { openCatalog, upsertTrack, setVector, countWithVectors } from './catalog.mjs';
import { embedMissing } from './catalog-embed.mjs';

function freshDb(name) {
  const path = join(tmpdir(), `mango-embed-test-${name}-${process.pid}.db`);
  for (const p of [path, `${path}-wal`, `${path}-shm`]) rmSync(p, { force: true });
  return openCatalog(path);
}

test('embedMissing skips already embedded and survives failures', async () => {
  const db = freshDb('embed');
  const a = upsertTrack(db, { artist: 'A', title: 'already', preview_url: 'http://e/a.mp3' });
  setVector(db, a.id, [1, 0, 0], 'test');
  upsertTrack(db, { artist: 'B', title: 'good', preview_url: 'http://e/b.mp3' });
  upsertTrack(db, { artist: 'C', title: 'bad', preview_url: 'http://e/c.mp3' });

  const calls = [];
  const embed = async (url) => {
    calls.push(url);
    if (url.endsWith('c.mp3')) throw new Error('422');
    return { dim: 3, vec: [0.1, 0.2, 0.3], model: 'test' };
  };

  const res = await embedMissing(db, { batch: 10, concurrency: 1, embed });
  assert.equal(res.done, 1);
  assert.equal(res.failed, 1);
  assert.equal(res.remaining, 0);
  assert.equal(countWithVectors(db), 2);
  assert.equal(calls.includes('http://e/a.mp3'), false, 'уже посчитанный трек не должен уходить в сервис');
});

test('embedMissing stops when there is nothing left', async () => {
  const db = freshDb('embed-empty');
  const embed = async () => {
    throw new Error('не должен вызываться');
  };
  const res = await embedMissing(db, { batch: 10, concurrency: 2, embed });
  assert.deepEqual(res, { done: 0, failed: 0, remaining: 0 });
});
