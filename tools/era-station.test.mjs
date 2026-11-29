// Станции эр: фильтр по десятилетию в ранжировании.
// Главное правило: трек без года не попадает в станцию эр никогда —
// иначе «90-е» показывали бы случайные треки и врали про остальное.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openCatalog, upsertTrack, setVector } from './catalog.mjs';
import { rankCatalog } from './wave-catalog.mjs';

function makeCatalog() {
  const dir = mkdtempSync(join(tmpdir(), 'era-'));
  const db = openCatalog(join(dir, 'catalog.db'));
  const rows = [
    ['Rave 92', 'Old Skool', 1992],
    ['Rave 95', 'Old Skool', 1995],
    ['Hardstyle', 'Now', 2005],
    ['Hardstyle 2', 'Now', 2009],
    ['Hardstyle 3', 'Now', 2019],
    ['Mystery', 'NoYear', 0],
    ['Mystery 2', 'NoYear', 0],
  ];
  let i = 0;
  for (const [artist, title, year] of rows) {
    const { id } = upsertTrack(db, { artist, title, album: 'A', preview_url: 'http://p/' + i + '.m4a', release_year: year });
    const v = new Float32Array(16);
    v[0] = 1;
    v[(i % 4) + 1] = 0.01 * i;
    setVector(db, id, v);
    i += 1;
  }
  return { db, dir };
}

const profile = Float32Array.from([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

test('rankCatalog: станция «90-е» отдаёт только 1990–1999', () => {
  const { db, dir } = makeCatalog();
  try {
    const out = rankCatalog(db, { profile, limit: 10, excludeIds: new Set(), yearFrom: 1990, yearTo: 1999 });
    assert.equal(out.length, 2);
    for (const t of out) assert.ok(t.artist === 'Rave 92' || t.artist === 'Rave 95', `${t.artist} — ${t.title}`);
  } finally {
    db.close?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('rankCatalog: трек без года не попадает в эру', () => {
  const { db, dir } = makeCatalog();
  try {
    const out = rankCatalog(db, { profile, limit: 10, excludeIds: new Set(), yearFrom: 1990, yearTo: 2019 });
    assert.equal(out.length, 5, 'все с годом, но без «Mystery»');
    assert.ok(!out.some((t) => t.artist === 'Mystery'), 'трек без года попал в эру');
  } finally {
    db.close?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('rankCatalog: без диапазона фильтра нет', () => {
  const { db, dir } = makeCatalog();
  try {
    const out = rankCatalog(db, { profile, limit: 10, excludeIds: new Set() });
    assert.equal(out.length, 7);
  } finally {
    db.close?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('rankCatalog: фильтр эр работает и в многопрофильной ветке', () => {
  // Тот же живой баг, что был у языковых станций: многопрофильная ветка
  // вызывала ранжирование без фильтра и отдавала весь каталог.
  const { db, dir } = makeCatalog();
  try {
    const a = Float32Array.from([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const b = Float32Array.from([0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const profiles = [{ vec: a, share: 0.5, evidence: 5 }, { vec: b, share: 0.5, evidence: 5 }];
    const out = rankCatalog(db, { profile: a, profiles, limit: 10, excludeIds: new Set(), yearFrom: 2000, yearTo: 2009 });
    assert.equal(out.length, 2);
    for (const t of out) assert.ok(t.artist === 'Hardstyle' || t.artist === 'Hardstyle 2', `${t.artist} — ${t.title}`);
  } finally {
    db.close?.();
    rmSync(dir, { recursive: true, force: true });
  }
});
