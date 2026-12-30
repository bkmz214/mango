// Тесты ручных дизлайков в профиле вкуса.
//
// Регресс, который здесь закрыт: дизлайк из data/dislikes.json влиял только на
// фильтр выдачи (filterDisliked) и НЕ попадал в профиль. Пользователь говорил
// «не надо этого артиста», выдача это соблюдала, а центроид вкуса оставался
// прежним — и алгоритм продолжал подсовывать похожих.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { manualDislikeEvents, withManualDislikes, eventWeight, WEIGHTS } from './rank.mjs';
import { openCatalog, upsertTrack, setVector } from './catalog.mjs';
import { buildProfile } from './wave-catalog.mjs';

test('manualDislikeEvents: превращает записи в события dislike', () => {
  const out = manualDislikeEvents([{ artist: 'Кто-то', title: 'Трек' }], 1000);
  assert.equal(out.length, 1);
  assert.equal(out[0].type, 'dislike');
  assert.equal(out[0].artist, 'Кто-то');
  assert.equal(out[0].title, 'Трек');
  assert.equal(out[0].ts, 1000, 'без ts берём now');
  assert.equal(out[0].manual, true);
});

test('manualDislikeEvents: сохраняет исходный ts, если он есть', () => {
  const out = manualDislikeEvents([{ artist: 'A', title: 'B', ts: 555 }], 1000);
  assert.equal(out[0].ts, 555, 'время дизлайка не подменяется на now');
});

test('manualDislikeEvents: понимает поле at вместо ts', () => {
  const out = manualDislikeEvents([{ artist: 'A', title: 'B', at: 777 }], 1000);
  assert.equal(out[0].ts, 777);
});

test('manualDislikeEvents: записи без артиста отбрасываются', () => {
  const out = manualDislikeEvents([{ title: 'B' }, null, { artist: '' }, { artist: 'A', title: 'C' }], 1);
  assert.equal(out.length, 1);
  assert.equal(out[0].artist, 'A');
});

test('manualDislikeEvents: пустой список и undefined не падают', () => {
  assert.deepEqual(manualDislikeEvents([]), []);
  assert.deepEqual(manualDislikeEvents(undefined), []);
  assert.deepEqual(manualDislikeEvents(null), []);
});

test('дизлайк имеет отрицательный вес — иначе он не сможет штрафовать', () => {
  const ev = manualDislikeEvents([{ artist: 'A', title: 'B' }], 1)[0];
  const w = eventWeight(ev);
  assert.equal(w, WEIGHTS.dislike);
  assert.ok(w < 0, 'вес дизлайка обязан быть отрицательным');
});

test('withManualDislikes: добавляет дизлайки к журналу, не теряя события', () => {
  const events = [
    { type: 'finish', artist: 'X', title: 'Y', ts: 10 },
    { type: 'like', artist: 'Z', title: 'W', ts: 20 },
  ];
  const out = withManualDislikes(events, [{ artist: 'A', title: 'B' }], 1000);
  assert.equal(out.length, 3);
  assert.equal(out[0].artist, 'X', 'исходные события идут первыми и в том же порядке');
  assert.equal(out[2].type, 'dislike');
});

test('withManualDislikes: без дизлайков возвращает тот же массив', () => {
  const events = [{ type: 'finish', artist: 'X', title: 'Y', ts: 10 }];
  assert.equal(withManualDislikes(events, [], 1), events, 'лишняя копия не нужна');
});

test('withManualDislikes: пустой журнал + дизлайки = только дизлайки', () => {
  const out = withManualDislikes([], [{ artist: 'A', title: 'B' }], 1);
  assert.equal(out.length, 1);
  assert.equal(out[0].type, 'dislike');
});

test('withManualDislikes: не мутирует исходный журнал', () => {
  const events = [{ type: 'finish', artist: 'X', title: 'Y', ts: 10 }];
  const copy = [...events];
  withManualDislikes(events, [{ artist: 'A', title: 'B' }], 1);
  assert.deepEqual(events, copy);
});

test('ручной дизлайк артиста (без title) сдвигает центр вкуса', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dislike-artist-'));
  t.after(() => { try { db.close() } catch { /* уже закрыта */ } rmSync(dir, { recursive: true, force: true }) });
  const db = openCatalog(join(dir, 'catalog.db'));
  const good = upsertTrack(db, { deezer_id: 'it:good', artist: 'Good', title: 'G', preview_url: 'http://p/g' }).id;
  const bad1 = upsertTrack(db, { deezer_id: 'it:bad1', artist: 'Bad', title: 'B1', preview_url: 'http://p/b1' }).id;
  const bad2 = upsertTrack(db, { deezer_id: 'it:bad2', artist: 'Bad & Friend', title: 'B2', preview_url: 'http://p/b2' }).id;
  setVector(db, good, Float32Array.from([1, 0, 0, 0]));
  setVector(db, bad1, Float32Array.from([0, 1, 0, 0]));
  setVector(db, bad2, Float32Array.from([0, 0, 1, 0]));
  const now = Date.now();
  const listened = [{ type: 'like', artist: 'Good', title: 'G', ts: now }];
  const before = buildProfile(db, listened, { now });
  const after = buildProfile(db, withManualDislikes(listened, [{ artist: 'Bad', title: '', scope: 'artist' }], now), { now });
  assert.ok(before.vec[1] === 0 && after.vec[1] < -0.2, 'вектор ушёл от трека дизлайкнутого артиста');
  assert.ok(after.vec[2] < -0.2, 'второй трек той же группы артистов тоже учтён');
  assert.ok(after.evidence > before.evidence, 'дизлайк виден в объёме сигнала');
});
