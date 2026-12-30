import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openCatalog, upsertTrack, setVector } from './catalog.mjs';
import { buildProfile, ARTIST_MASS_CAP } from './wave-catalog.mjs';
import { artistFatigue, feedbackEvents } from './rank.mjs';

test('профиль: один артист не занимает больше 12% положительной массы', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'profile-balance-'));
  const db = openCatalog(join(dir, 'catalog.db'));
  t.after(() => { try { db.close() } catch { /* уже закрыта */ } rmSync(dir, { recursive: true, force: true }) });
  const a = upsertTrack(db, { deezer_id: 'it:a', artist: 'A', title: 'A1', preview_url: 'http://p/a' }).id;
  const b = upsertTrack(db, { deezer_id: 'it:b', artist: 'B', title: 'B1', preview_url: 'http://p/b' }).id;
  setVector(db, a, Float32Array.from([1, 0, 0, 0]));
  setVector(db, b, Float32Array.from([0, 1, 0, 0]));
  const now = Date.now();
  const events = [
    ...Array.from({ length: 10 }, () => ({ type: 'like', artist: 'A', title: 'A1', ts: now })),
    { type: 'like', artist: 'B', title: 'B1', ts: now },
  ];
  const p = buildProfile(db, events, { now });
  // При двух артистах максимум — равные доли 50/50, а не 90/10.
  assert.ok(Math.abs(p.vec[0] - Math.SQRT1_2) < 0.02, `доля A срезана до 50%: ${p.vec[0]}`);
  assert.ok(Math.abs(p.vec[1] - Math.SQRT1_2) < 0.02, 'доля B выровнена до 50%');
  assert.equal(p.evidence, 22, 'evidence считается по исходному сигналу');
  assert.equal(ARTIST_MASS_CAP, 0.12);

  // Негатив того же артиста масштабируется тем же множителем (2/20 = 0.1);
  // без этого дизлайк -2 стал бы относительно в 10 раз сильнее.
  const withDislike = buildProfile(db, [...events, { type: 'dislike', artist: 'A', title: 'A1', ts: now }], { now });
  assert.ok(withDislike.vec[0] > 0.6 && withDislike.vec[0] < 0.75, `дизлайк не перевернул A: ${withDislike.vec[0]}`);
  assert.ok(withDislike.vec[1] > 0.7, 'B остался положительным');
  assert.equal(withDislike.evidence, 24, 'evidence учитывает и дизлайк');
});

test('профиль: при 10 артистах доминирующий занимает не больше 12%', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'profile-balance-many-'));
  const db = openCatalog(join(dir, 'catalog.db'));
  t.after(() => { try { db.close() } catch { /* уже закрыта */ } rmSync(dir, { recursive: true, force: true }) });
  const now = Date.now();
  const events = [];
  for (let i = 0; i < 10; i += 1) {
    const artist = i === 0 ? 'Dominant' : 'Other ' + i;
    const id = upsertTrack(db, { deezer_id: 'it:' + i, artist, title: 'T' + i, preview_url: 'http://p/' + i }).id;
    const v = new Float32Array(16);
    if (i === 0) v[0] = 1;
    else v[1] = 1;
    setVector(db, id, v);
    const likes = i === 0 ? 20 : 1;
    for (let k = 0; k < likes; k += 1) events.push({ type: 'like', artist, title: 'T' + i, ts: now });
  }
  const p = buildProfile(db, events, { now });
  // Остальные 9 артистов смотрят в одну сторону: их масса 9×2=18.
  // Доля A после cap — 12% от положительной массы, т.е. ~2.45 из 20.45.
  // В нормированном векторе это 2.45/sqrt(2.45²+18²) ≈ 0.135 (без cap было бы 0.91).
  assert.ok(p.vec[0] > 0.12 && p.vec[0] < 0.15, `доля доминирующего артиста ~12%: ${p.vec[0]}`);
});

test('artistFatigue: свежий активный артист штрафуется сильнее давнего, потолок 0.15', () => {
  const now = Date.now();
  const hot = Array.from({ length: 5 }, () => ({ type: 'finish', artist: 'Hot', title: 'T', ts: now - 3600000 }));
  const old = [{ type: 'finish', artist: 'Old', title: 'T', ts: now - 30 * 24 * 3600000 }];
  const f = artistFatigue([...hot, ...old], now);
  assert.equal(f.get('hot'), 0.119);
  assert.ok(!f.has('old') || f.get('old') < 0.002);
  assert.equal(artistFatigue(feedbackEvents(hot, now), now).get('hot'), 0.119);
});
