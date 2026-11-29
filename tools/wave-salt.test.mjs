import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openCatalog, upsertTrack, setVector } from './catalog.mjs';
import { rankCatalog } from './wave-catalog.mjs';

// Соль: «Обновить» при новизне 0% должно давать другой набор, но запрос с той же
// солью — воспроизводимый. Иначе это лотерея, которую нечем проверить.

function makeCatalog(n = 60) {
  const dir = mkdtempSync(join(tmpdir(), 'salt-'));
  const db = openCatalog(join(dir, 'catalog.db'));
  for (let i = 0; i < n; i += 1) {
    const { id } = upsertTrack(db, {
      deezer_id: 'it:' + i,
      artist: 'Artist ' + (i % 6),
      title: 'Track ' + i,
      preview_url: 'http://p/' + i + '.m4a',
      popularity: i,
    });
    // Векторы: близкие друг к другу, чтобы near-tie был реальным.
    const v = new Float32Array(8);
    for (let k = 0; k < 8; k += 1) v[k] = Math.cos((i + 1) * (k + 1) * 0.11);
    setVector(db, id, v);
  }
  return { db, dir };
}

const profile = Float32Array.from([1, 0.2, 0.1, 0, 0.3, 0.1, 0, 0.2]);

test('salt=0 по умолчанию: поведение прежнее, без разброса', () => {
  const { db, dir } = makeCatalog();
  try {
    const a = rankCatalog(db, { profile, limit: 12 }).map((x) => x.id);
    const b = rankCatalog(db, { profile, limit: 12, salt: 0 }).map((x) => x.id);
    assert.deepEqual(a, b);
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }); }
});

test('salt: одна и та же соль даёт один и тот же набор', () => {
  const { db, dir } = makeCatalog();
  try {
    const a = rankCatalog(db, { profile, limit: 12, salt: 12345 }).map((x) => x.id);
    const b = rankCatalog(db, { profile, limit: 12, salt: 12345 }).map((x) => x.id);
    assert.deepEqual(a, b);
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }); }
});

test('salt: разные соли дают разные наборы', () => {
  const { db, dir } = makeCatalog();
  try {
    const a = rankCatalog(db, { profile, limit: 12, salt: 1 }).map((x) => x.id).join(',');
    const b = rankCatalog(db, { profile, limit: 12, salt: 999999 }).map((x) => x.id).join(',');
    assert.notEqual(a, b);
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }); }
});

test('salt: вкус остаётся главным — лучший трек всё ещё в выдаче', () => {
  const { db, dir } = makeCatalog();
  try {
    const plain = rankCatalog(db, { profile, limit: 12 }).map((x) => x.id);
    const salted = rankCatalog(db, { profile, limit: 12, salt: 7 }).map((x) => x.id);
    // Пересечение заметное: соль переставляет near-tie, а не сносит выдачу.
    const overlap = salted.filter((id) => plain.includes(id)).length;
    assert.ok(overlap >= 6, 'пересечение ' + overlap + ' из 12');
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }); }
});
