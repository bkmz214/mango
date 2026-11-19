import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openCatalog, setVector, upsertTrack } from './catalog.mjs';
import {
  buildClusters,
  buildOnboardingProfile,
  kmeansVectors,
  readChoice,
  saveChoice,
} from './onboarding.mjs';

function vec(parts) {
  return Float32Array.from(parts);
}

function norm(v) {
  let s = 0;
  for (const x of v) s += x * x;
  return Math.sqrt(s);
}

function tempDb(t, rows) {
  const dir = mkdtempSync(join(tmpdir(), 'onb-'));
  const db = openCatalog(join(dir, 'catalog.db'));
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  rows.forEach((row, i) => {
    const { id } = upsertTrack(db, {
      artist: row.artist,
      title: row.title,
      album: null,
      cover_url: row.cover_url || null,
      popularity: row.popularity || 0,
    });
    setVector(db, id, row.vec, 'test');
  });
  return db;
}

test('kmeansVectors разделяет две очевидные группы', () => {
  const a = [
    vec([1, 0.05, 0, 0]),
    vec([1, 0.1, 0, 0]),
    vec([0.95, 0, 0.05, 0]),
    vec([1, 0, 0, 0.1]),
  ];
  const b = [
    vec([0, 1, 0.05, 0]),
    vec([0, 1, 0, 0.1]),
    vec([0.05, 0.95, 0, 0]),
    vec([0, 1, 0.1, 0]),
  ];
  const groups = [a, b];
  const { centroids, assign } = kmeansVectors([...a, ...b], 2, { seed: 42 });

  assert.equal(centroids.length, 2);
  assert.equal(assign.length, 8);
  // Все точки одной группы попали в один кластер, разные группы — в разные.
  for (const g of groups) {
    const ids = new Set(assign.slice(groups.indexOf(g) * 4, groups.indexOf(g) * 4 + 4));
    assert.equal(ids.size, 1, 'группа должна быть в одном кластере');
  }
  assert.notEqual(assign[0], assign[4]);
});

test('kmeansVectors детерминирован для одного seed', () => {
  const pts = Array.from({ length: 20 }, (_, i) => vec([i % 4, (i + 1) % 3, 1, i / 20]));
  const first = kmeansVectors(pts, 3, { seed: 7 });
  const second = kmeansVectors(pts, 3, { seed: 7 });
  assert.deepEqual(first.assign, second.assign);
});

test('kmeansVectors прижимает k больше числа векторов', () => {
  const pts = [vec([1, 0]), vec([0, 1]), vec([1, 1])];
  const { centroids, assign } = kmeansVectors(pts, 10);
  assert.equal(centroids.length, 3);
  assert.equal(assign.length, 3);
});

test('buildClusters: k кластеров и стабильные id между вызовами', (t) => {
  const rows = [];
  for (let i = 0; i < 9; i += 1) {
    const third = Math.floor(i / 3);
    const base = [0, 0, 0];
    base[third] = 1;
    rows.push({
      artist: `Артист ${third}`,
      title: `Трек ${i}`,
      vec: vec(base.map((x) => x + (i % 3) * 0.01)),
      cover_url: `https://cover/${third}.jpg`,
    });
  }
  const db = tempDb(t, rows);

  const first = buildClusters(db, { k: 3, perCluster: 40 });
  assert.equal(first.length, 3);
  for (const c of first) {
    assert.equal(typeof c.id, 'number');
    assert.ok(c.count > 0);
    assert.ok(c.samples.length > 0);
    assert.ok(c.label.length > 0);
    assert.ok(c.cover_url === null || typeof c.cover_url === 'string');
    assert.ok(c.samples[0].id >= 1);
  }
  assert.equal(new Set(first.map((c) => c.id)).size, 3);

  const again = buildClusters(db, { k: 3, perCluster: 40 });
  assert.deepEqual(again.map((c) => c.id), first.map((c) => c.id));
  assert.deepEqual(again.map((c) => c.label), first.map((c) => c.label));
  // id кластера = минимальный id участника
  assert.deepEqual(
    first.map((c) => c.id).sort((x, y) => x - y),
    [1, 4, 7],
  );
});

test('buildClusters ограничивает samples через perCluster', (t) => {
  const rows = Array.from({ length: 6 }, (_, i) => ({
    artist: 'Один',
    title: `T${i}`,
    vec: vec([1, i * 0.01, 0]),
  }));
  const db = tempDb(t, rows);
  const clusters = buildClusters(db, { k: 2, perCluster: 2 });
  for (const c of clusters) assert.ok(c.samples.length <= 2);
});

test('buildOnboardingProfile: пустой выбор даёт null', (t) => {
  const db = tempDb(t, [{ artist: 'A', title: 'a', vec: vec([1, 0, 0]) }]);
  for (const choice of [null, {}, { clusterIds: [], artists: [] }]) {
    const p = buildOnboardingProfile(db, choice);
    assert.equal(p.vec, null);
    assert.equal(p.evidence, 0);
    assert.equal(p.clusters, 0);
  }
});

test('buildOnboardingProfile: нормализованный вектор и учёт артистов без регистра', (t) => {
  const rows = [
    { artist: 'Кино', title: 'a', vec: vec([1, 0, 0]) },
    { artist: 'Кино', title: 'b', vec: vec([0.9, 0.1, 0]) },
    { artist: 'Ария', title: 'c', vec: vec([0, 1, 0]) },
    { artist: 'Ария', title: 'd', vec: vec([0, 0.95, 0.05]) },
  ];
  const db = tempDb(t, rows);
  const clusters = buildClusters(db, { k: 2 });
  const target = clusters[0];

  const p = buildOnboardingProfile(db, { clusterIds: [target.id], artists: ['КИНО'] }, { k: 2 });
  assert.ok(p.vec instanceof Float32Array);
  assert.equal(p.vec.length, 3);
  assert.ok(Math.abs(norm(p.vec) - 1) < 1e-5, `норма ${norm(p.vec)}`);
  assert.equal(p.clusters, 1);
  assert.equal(p.artists, 1);
  assert.ok(p.evidence >= 2);
});

test('buildOnboardingProfile: только артисты тоже работают', (t) => {
  const db = tempDb(t, [
    { artist: 'Кино', title: 'a', vec: vec([1, 0, 0]) },
    { artist: 'Ария', title: 'b', vec: vec([0, 1, 0]) },
  ]);
  const p = buildOnboardingProfile(db, { clusterIds: [], artists: ['Ария'] });
  assert.ok(p.vec);
  assert.ok(Math.abs(norm(p.vec) - 1) < 1e-5);
  assert.equal(p.artists, 1);
  assert.equal(p.evidence, 1);
});

test('saveChoice/readChoice: запись, чтение, устойчивость к мусору', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'onb-choice-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'nested', 'onboarding.json');

  assert.equal(readChoice(path), null);

  const saved = saveChoice(path, { clusterIds: [4, 4, '7'], artists: [' Кино ', '', 'Кино'] });
  assert.equal(saved.v, 1);
  assert.deepEqual(saved.clusterIds, [4, 7]);
  assert.deepEqual(saved.artists, ['Кино']);
  assert.ok(saved.ts > 0);

  const read = readChoice(path);
  assert.equal(read.v, 1);
  assert.deepEqual(read.clusterIds, [4, 7]);
  assert.deepEqual(read.artists, ['Кино']);
});
