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
  assert.ok(p.vec[0] < 0.9, `перекос артиста A срезан: ${p.vec[0]}`);
  assert.ok(p.vec[1] > 0.5, 'второй артист не потерялся');
  assert.equal(p.evidence, 22, 'evidence считается по исходному сигналу');
  assert.equal(ARTIST_MASS_CAP, 0.12);
});

test('artistFatigue: свежий активный артист штрафуется сильнее давнего, потолок 0.15', () => {
  const now = Date.now();
  const hot = Array.from({ length: 5 }, () => ({ type: 'finish', artist: 'Hot', title: 'T', ts: now - 3600000 }));
  const old = [{ type: 'finish', artist: 'Old', title: 'T', ts: now - 30 * 24 * 3600000 }];
  const f = artistFatigue([...hot, ...old], now);
  assert.equal(f.get('hot'), 0.15);
  assert.ok(!f.has('old') || f.get('old') < 0.002);
  assert.equal(artistFatigue(feedbackEvents(hot, now), now).get('hot'), 0.15);
});
