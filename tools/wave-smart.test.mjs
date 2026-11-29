import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openCatalog, upsertTrack, setVector } from './catalog.mjs';
import { rankCatalog, buildProfiles } from './wave-catalog.mjs';

// Две правки под «умную выдачу»: соль должна доставать новые треки из полосы
// близких по вкусу, а доли направлений — не давать одному жанру съесть выдачу.

function makeCatalog(perDir = 40) {
  const dir = mkdtempSync(join(tmpdir(), 'smart-'));
  const db = openCatalog(join(dir, 'catalog.db'));
  const dirs = [];
  for (let d = 0; d < 4; d += 1) {
    const ids = [];
    for (let i = 0; i < perDir; i += 1) {
      const { id } = upsertTrack(db, {
        deezer_id: 'it:' + d + ':' + i,
        artist: 'A' + d + '_' + i,
        title: 'T' + d + '_' + i,
        preview_url: 'http://p/' + d + '/' + i + '.m4a',
      });
      const v = new Float32Array(16);
      v[d] = 1;
      // Небольшой разброс внутри направления, чтобы ранжирование было не вырожденным.
      v[(d + 1) % 16] = 0.05 * i;
      setVector(db, id, v);
      ids.push(id);
    }
    dirs.push(ids);
  }
  return { db, dir, dirs };
}

const profile = Float32Array.from([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

test('соль достаёт больше разных треков, чем один и тот же топ', () => {
  const { db, dir } = makeCatalog(60);
  try {
    const plain = new Set();
    for (let i = 0; i < 4; i += 1) {
      rankCatalog(db, { profile, limit: 12 }).forEach((x) => plain.add(x.id));
    }
    const salted = new Set();
    for (const salt of [11, 22, 33, 44]) {
      rankCatalog(db, { profile, limit: 12, salt }).forEach((x) => salted.add(x.id));
    }
    // Без соли четыре запроса дают ровно один набор, с солью — заметно больше.
    assert.equal(plain.size, 12, 'без соли набор не должен меняться');
    assert.ok(salted.size > 20, 'с солью ожидали больше 20 разных треков, получили ' + salted.size);
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }); }
});


test('доли направлений сжимаются: один жанр не забирает почти всё', () => {
  const { db, dir, dirs } = makeCatalog(30);
  try {
    const now = Date.now();
    // Меломан с сильным перекосом: 18 прослушиваний первого направления, по 2 остальных.
    const events = [];
    for (let i = 0; i < 18; i += 1) events.push({ type: 'like', catalogId: dirs[0][i], ts: now });
    for (let d = 1; d < 4; d += 1) for (let i = 0; i < 2; i += 1) events.push({ type: 'like', catalogId: dirs[d][i], ts: now });

    const { profiles } = buildProfiles(db, events);
    assert.ok(profiles.length >= 3, 'ожидали несколько направлений, получили ' + profiles.length);

    const res = rankCatalog(db, { profiles, limit: 20, perArtist: 4 });
    const byDir = [0, 0, 0, 0];
    for (const r of res) {
      const d = Number(String(r.artist).slice(1).split('_')[0]);
      if (Number.isFinite(d)) byDir[d] += 1;
    }
    const topShare = byDir[0] / res.length;
    // Перекос 18:2:2:2 — это 75% «по-честному». Сжатие долей слегка выравнивает,
    // но главное направление обязано остаться главным: человек правда слушает
    // его чаще. Задача не «уравнять», а не дать одному съесть почти всё.
    assert.ok(topShare < 0.8, 'главное направление заняло ' + Math.round(topShare * 100) + '% выдачи');
    assert.ok(byDir[0] > byDir[1], 'перевес главного направления должен сохраниться');
    for (let d = 1; d < 4; d += 1) {
      assert.ok(byDir[d] >= 1, 'направление ' + d + ' не попало в выдачу вовсе');
    }
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }); }
});
