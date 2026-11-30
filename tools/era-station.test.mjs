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

// --- год как мягкий сигнал в ранжировании ------------------------------------

test('rankCatalog: yearMults поднимает своё десятилетие, но не выкидывает чужое', () => {
  const { db, dir } = makeCatalog();
  try {
    const base = rankCatalog(db, { profile, limit: 10, excludeIds: new Set() });
    const boosted = rankCatalog(db, {
      profile, limit: 10, excludeIds: new Set(),
      yearMults: new Map([[1990, 1.15]]),
    });
    // Ничего не потеряно: сигнал мягкий, это не фильтр.
    assert.equal(boosted.length, base.length, 'год не должен вырезать треки');
    const posOf = (list, artist) => list.findIndex((t) => t.artist === artist);
    // Девяностые поднялись относительно двадцатых.
    assert.ok(
      posOf(boosted, 'Rave 92') < posOf(boosted, 'Hardstyle 3'),
      'трек из поднятого десятилетия должен обогнать трек из неподнятого',
    );
    // А трек без года не наказан: он остаётся в выдаче.
    assert.ok(boosted.some((t) => t.artist === 'Mystery'), 'трек без года не должен исчезнуть');
  } finally {
    db.close?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('rankCatalog: пустой yearMults не меняет выдачу', () => {
  const { db, dir } = makeCatalog();
  try {
    const a = rankCatalog(db, { profile, limit: 6, excludeIds: new Set() });
    const b = rankCatalog(db, { profile, limit: 6, excludeIds: new Set(), yearMults: new Map() });
    assert.deepEqual(a.map((t) => t.id), b.map((t) => t.id));
  } finally {
    db.close?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('rankCatalog: yearMults работает и в многопрофильной ветке', () => {
  // Тот же живой баг, что у langs и yearFrom: ветка шла мимо фильтра.
  const { db, dir } = makeCatalog();
  try {
    const a = Float32Array.from([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const b = Float32Array.from([0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const profiles = [{ vec: a, share: 0.5, evidence: 5 }, { vec: b, share: 0.5, evidence: 5 }];
    const out = rankCatalog(db, {
      profile: a, profiles, limit: 10, excludeIds: new Set(),
      yearMults: new Map([[1990, 1.15]]),
    });
    const posOf = (artist) => out.findIndex((t) => t.artist === artist);
    assert.ok(posOf('Rave 92') < posOf('Hardstyle 3'), 'сигнал должен применяться и здесь');
  } finally {
    db.close?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('rankCatalog: добавка за год не выносит трек выше вкуса', () => {
  // Потолок 0.02 против косинуса — год двигает соседей, но не решает за вкус.
  const { db, dir } = makeCatalog();
  try {
    const out = rankCatalog(db, {
      profile, limit: 3, excludeIds: new Set(),
      yearMults: new Map([[1990, 1.15], [2000, 1.15], [2010, 1.15]]),
    });
    assert.equal(out.length, 3);
    // Все треки с вектором, близким к профилю, а не «все подряд из 90-х».
    for (const t of out) assert.ok(t.score > 0, 'выдача не должна состоять из случайных треков');
  } finally {
    db.close?.();
    rmSync(dir, { recursive: true, force: true });
  }
});
