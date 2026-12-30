import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openCatalog, setVector, upsertTrack } from './catalog.mjs';
import {
  buildClusters,
  buildOnboardingProfile,
  buildStyleTiles,
  kmeansVectors,
  readChoice,
  saveChoice,
  STYLE_COVER_OVERRIDES,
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
      tag: row.tag || null,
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

test('buildStyleTiles: «Фонк» получает курируемую обложку, остальные теги — обложку из треков', (t) => {
  const rows = [
    { artist: 'Kids Music Now', title: 'BARNEY THEME SONG (PHONK)', tag: 'phonk', cover_url: 'https://cover/barney.jpg', vec: vec([1, 0, 0]) },
    { artist: 'Maurizzle & Obbley', title: 'Phonk', tag: 'phonk', cover_url: 'https://cover/phonk.jpg', vec: vec([1, 0.1, 0]) },
    { artist: 'Portwave', title: 'Shadow Lady', tag: 'phonk', cover_url: 'https://cover/lady.jpg', vec: vec([1, 0.2, 0]) },
    { artist: 'Кто-то', title: 'Хардстайл', tag: 'hardstyle', cover_url: 'https://cover/hardstyle.jpg', vec: vec([0, 1, 0]) },
  ];
  const db = tempDb(t, rows);
  const tiles = buildStyleTiles(db, { minCount: 1, limit: 60 });
  const phonk = tiles.find((c) => c.tag === 'phonk');
  const hardstyle = tiles.find((c) => c.tag === 'hardstyle');
  assert.ok(phonk);
  assert.equal(phonk.cover_url, STYLE_COVER_OVERRIDES.phonk);
  assert.notEqual(phonk.cover_url, 'https://cover/barney.jpg');
  assert.equal(hardstyle.cover_url, 'https://cover/hardstyle.jpg');
  // Все курируемые обложки — валидные https-URL, а не пустые строки.
  for (const [tag, url] of Object.entries(STYLE_COVER_OVERRIDES)) {
    assert.match(url, /^https:\/\//, `обложка ${tag}`);
  }
});

test('точное совпадение импортированной записи и больший вес лайка', async t => {
  const {matchTasteTracks} = await import('./onboarding.mjs');
  const db = tempDb(t, [{artist:'X',title:'One',vec:vec([1,0,0])},{artist:'Y',title:'Two',vec:vec([0,1,0])}]);
  const rows = db.prepare('SELECT id,artist,title FROM tracks ORDER BY id').all();
  assert.equal(matchTasteTracks([...rows,rows[0]],rows).length,1);
  assert.equal(matchTasteTracks(rows,[{artist:'Z',title:'One'}]).length,0);
  const p = buildOnboardingProfile(db,{likedIds:[rows[0].id],playlistIds:rows.map(r=>r.id)});
  assert.ok(p.vec[0] > p.vec[1]);
  assert.equal(p.evidence,2);
});

test('выбор записи учитывает точный ID версии без повторного голоса', t => {
  const db = tempDb(t, [
    { artist: 'A', title: 'Song (Original)', vec: vec([1, 0, 0]) },
    { artist: 'A', title: 'Song (Nightcore)', vec: vec([0, 1, 0]) },
  ]);
  const id = db.prepare('SELECT id FROM tracks WHERE title = ?').get('Song (Nightcore)').id;
  const profile = buildOnboardingProfile(db, { trackIds: [id, id, -1] });
  assert.equal(profile.evidence, 1);
  assert.equal(profile.vec[1], 1);
  assert.equal(profile.vec[0], 0);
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

test('buildOnboardingProfile: смешанный выбор сохраняет жанры из каталога и styleExtras', (t) => {
  const db = tempDb(t, [{ artist: 'A', title: 'a', tag: 'house', vec: vec([1, 0, 0]) }]);
  const styleExtras = new Map([
    ['house', { vecs: [vec([0, 0, 1])], tracks: 1 }],
    ['techno', { vecs: [vec([0, 1, 0])], tracks: 1 }],
  ]);
  const profile = buildOnboardingProfile(db, { tags: ['house', ' Techno '] }, { styleExtras });
  assert.ok(Math.abs(profile.vec[0] - Math.SQRT1_2) < 1e-6);
  assert.ok(Math.abs(profile.vec[1] - Math.SQRT1_2) < 1e-6);
  assert.equal(profile.vec[2], 0, 'резервный вектор не заменяет жанр из каталога');
  assert.equal(profile.evidence, 2);
  assert.equal(profile.styles, 2);
});

test('buildOnboardingProfile: styleExtras работают без каталога', () => {
  const styleExtras = new Map([['techno', { vecs: [vec([0, 1, 0])], tracks: 1 }]]);
  const profile = buildOnboardingProfile(null, { tags: ['techno'] }, { styleExtras });
  assert.deepEqual(Array.from(profile.vec), [0, 1, 0]);
  assert.equal(profile.evidence, 1);
  assert.equal(profile.styles, 1);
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

test('buildOnboardingProfile: составной кредит артиста считается по любому имени', (t) => {
  const db = tempDb(t, [
    { artist: 'Hardx & NXZE', title: 'a', vec: vec([1, 0, 0]) },
    { artist: 'Илья Содеролов & ArtVaDen', title: 'b', vec: vec([0, 1, 0]) },
    { artist: 'Sorus', title: 'Maskid', vec: vec([0, 0, 1]) },
  ]);
  const p = buildOnboardingProfile(db, {
    artists: ['Hardx, NX!ZE', 'Илья Содеролов, Samik, Eightsight, Intuicia', 'Maskid'],
  });
  assert.equal(p.artists, 2);
  assert.equal(p.evidence, 2);
  assert.ok(Math.abs(p.vec[0] - Math.SQRT1_2) < 1e-5);
  assert.ok(Math.abs(p.vec[1] - Math.SQRT1_2) < 1e-5);
  assert.equal(p.vec[2], 0, 'чужой артист с названием-тёзкой трека не считается');

  const extra = buildOnboardingProfile(null, { artists: ['ViRxSdz, ISAXV, BX3VV'] }, {
    artistExtras: new Map([['virxsdz, isaxv, bx3vv', { vecs: [vec([0, 0, 1])] }]]),
  });
  assert.equal(extra.artists, 1);
  assert.deepEqual(Array.from(extra.vec), [0, 0, 1]);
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

test('buildOnboardingProfile: число артистов не меняет долю жанра', (t) => {
  const db = tempDb(t, [
    { artist: 'Жанр', title: 'g1', vec: vec([0, 1, 0]) },
    { artist: 'Жанр', title: 'g2', vec: vec([0, 1, 0.1]) },
    { artist: 'X', title: 'x1', vec: vec([1, 0, 0]) },
    { artist: 'Y', title: 'y1', vec: vec([1, 0, 0]) },
    { artist: 'Z', title: 'z1', vec: vec([1, 0, 0]) },
  ]);
  const clusters = buildClusters(db, { k: 1 });
  const one = buildOnboardingProfile(db, { clusterIds: [clusters[0].id], artists: ['X'] }, { k: 1 });
  const three = buildOnboardingProfile(db, { clusterIds: [clusters[0].id], artists: ['X', 'Y', 'Z'] }, { k: 1 });
  // Жанр весит 0.6 независимо от того, один артист или три, значит смесь та же.
  for (let i = 0; i < one.vec.length; i += 1) {
    assert.ok(Math.abs(one.vec[i] - three.vec[i]) < 1e-5, `компонент ${i}`);
  }
  assert.equal(three.artists, 3);
});

test('buildOnboardingProfile: снимок центроида переживает смену id кластера', (t) => {
  const db = tempDb(t, [
    { artist: 'Жанр', title: 'g1', vec: vec([0, 1, 0]) },
    { artist: 'Жанр', title: 'g2', vec: vec([0, 1, 0]) },
    { artist: 'Кино', title: 'a', vec: vec([1, 0, 0]) },
  ]);
  const clusters = buildClusters(db, { k: 1 });
  assert.ok(Array.isArray(clusters[0].vec) && clusters[0].vec.length === 3);
  const withSnap = buildOnboardingProfile(db, {
    clusterIds: [999999],
    artists: [],
    clusterVecs: [{ id: 999999, tracks: 2, vec: [0, 1, 0] }],
  });
  assert.ok(withSnap.vec, 'снимок дал профиль без k-means');
  assert.equal(withSnap.clusters, 1);
  assert.equal(withSnap.evidence, 1);
  assert.ok(Math.abs(withSnap.vec[1] - 1) < 1e-5);
});

test('saveChoice/readChoice: снимок кластеров переживает запись', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'onb-choice-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'onboarding.json');
  const saved = saveChoice(file, {
    clusterIds: [7],
    artists: ['Кино'],
    clusterVecs: [{ id: 7, tracks: 12, vec: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8] }],
  });
  assert.equal(saved.clusterVecs.length, 1);
  const back = readChoice(file);
  assert.equal(back.clusterVecs[0].id, 7);
  assert.equal(back.clusterVecs[0].tracks, 12);
  assert.equal(back.clusterVecs[0].vec.length, 8);
});
test('playlist taste does not borrow a vector from a different-length recording', async () => {
  const { matchTasteTracks } = await import('./onboarding.mjs');
  const row = { id: 1, artist: 'Fixture', title: 'Song', duration: 240 };
  const imported = { ...row, id: 'ym:2', duration: 180 };
  assert.deepEqual(matchTasteTracks([row], [imported]), []);
  assert.deepEqual(matchTasteTracks([{ ...row, duration: 182 }], [imported]).map(x => x.id), [1]);
});

test('playlist matches reordered credits without confusing a slowed version with the original', async () => {
  const { matchTasteTracks } = await import('./onboarding.mjs');
  const slowed = { id: 1, artist: 'A, B', title: 'Song (Super Slowed)', duration: 180 };
  const original = { ...slowed, id: 2, title: 'Song' };
  const imported = { ...slowed, id: 'ym:3', artist: 'B feat. A' };
  assert.deepEqual(matchTasteTracks([original, slowed], [imported]).map(x => x.id), [1]);
  assert.deepEqual(matchTasteTracks([slowed, { ...slowed, id: 4, artist: 'B; A' }], [imported]), []);
});
