import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { openCatalog, upsertTrack, setTrend, liveTrends, findByDeezerId } from './catalog.mjs';

function freshDb(name) {
  const path = join(tmpdir(), `mango-trend-test-${name}-${process.pid}.db`);
  rmSync(path, { force: true });
  rmSync(`${path}-wal`, { force: true });
  rmSync(`${path}-shm`, { force: true });
  return openCatalog(path);
}

const add = (db, artist, title) => upsertTrack(db, { artist, title, preview_url: 'https://p/1.m4a' }).id;

test('setTrend: место и время записываются', () => {
  const db = freshDb('set');
  const id = add(db, 'A', 'B');
  setTrend(db, id, 7, 1795900000);
  const row = db.prepare('SELECT trend_rank, trend_at FROM tracks WHERE id = ?').get(id);
  assert.equal(row.trend_rank, 7);
  assert.equal(row.trend_at, 1795900000);
});

test('setTrend: rank 0 снимает отметку', () => {
  const db = freshDb('unset');
  const id = add(db, 'A', 'B');
  setTrend(db, id, 3, 1795900000);
  setTrend(db, id, 0, 1795900000);
  assert.equal(liveTrends(db).size, 0);
});

test('liveTrends: вес по месту в чарте, топ получает 1', () => {
  const now = Date.now();
  const db = freshDb('weight');
  const top = add(db, 'Top', 'One');
  const mid = add(db, 'Mid', 'Two');
  const tail = add(db, 'Tail', 'Three');
  setTrend(db, top, 1, now);
  setTrend(db, mid, 25, now);
  setTrend(db, tail, 50, now);
  const live = liveTrends(db, { now });
  assert.equal(live.size, 3);
  assert.equal(live.get(top), 1);
  assert.ok(live.get(mid) < live.get(top));
  assert.ok(live.get(tail) < live.get(mid));
  assert.ok(live.get(tail) >= 0);
});

test('liveTrends: старый тренд не считается живым', () => {
  const db = freshDb('stale');
  const id = add(db, 'A', 'B');
  const old = Math.floor(Date.now() / 1000) - 30 * 86400;
  setTrend(db, id, 1, old);
  assert.equal(liveTrends(db).size, 0);
});

test('liveTrends: пустой каталог — пустая карта, а не падение', () => {
  const db = freshDb('empty');
  assert.equal(liveTrends(db).size, 0);
});

test('liveTrends: границы TTL уважаются', () => {
  const now = Date.now();
  const db = freshDb('ttl');
  const id = add(db, 'A', 'B');
  setTrend(db, id, 1, Math.floor(now / 1000) - 6 * 86400);
  assert.equal(liveTrends(db, { now }).size, 1);
  assert.equal(liveTrends(db, { now, days: 3 }).size, 0);
});

test('findByDeezerId: находит трек под настоящим названием, когда ключ не сходится', () => {
  // Сценарий чарта: Apple цензурирует мат, Deezer отдаёт оригинал. Ключи разные,
  // deezer_id один — по нему и находим, чтобы не вставлять вторую строку
  // (колонка deezer_id UNIQUE, вставка падала бы).
  const db = freshDb('bydid');
  const id = upsertTrack(db, { deezer_id: '4242', artist: 'madk1d', title: 'так похуй' }).id;
  const found = findByDeezerId(db, '4242');
  assert.equal(found.id, id);
  assert.equal(found.title, 'так похуй');
});

test('findByDeezerId: чужой и пустой id — null, а не падение', () => {
  const db = freshDb('bydid-miss');
  upsertTrack(db, { deezer_id: '1', artist: 'A', title: 'B' });
  assert.equal(findByDeezerId(db, '999'), null);
  assert.equal(findByDeezerId(db, ''), null);
  assert.equal(findByDeezerId(null, '1'), null);
});
