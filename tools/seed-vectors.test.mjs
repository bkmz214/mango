// Дырка: прослушивания треков вне каталога (SoundCloud) не влияли на вкус.
//
// Механика бага: событие прослушивания есть, но вектор трека лежит не в
// каталоге и не в library-vectors.json, а в seed-vectors.json. collectEvents
// вектор не находил → строка молча выбрасывалась → профиль не менялся.
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openCatalog, upsertTrack, setVector } from './catalog.mjs';
import { buildProfile, buildProfiles } from './wave-catalog.mjs';

function freshDb(name) {
  const path = join(tmpdir(), `mango-seedvec-test-${name}-${process.pid}.db`);
  for (const p of [path, `${path}-wal`, `${path}-shm`]) rmSync(p, { force: true });
  return openCatalog(path);
}

function addTrack(db, artist, title, vec) {
  const { id } = upsertTrack(db, { artist, title, preview_url: `http://e/${encodeURIComponent(title)}.mp3` });
  setVector(db, id, vec, 'test');
  return id;
}

/** Событие прослушивания вне каталога: только artist+title, без catalogId. */
function listenEvent(artist, title, type = 'finish', ts = Date.now()) {
  return { type, artist, title, ts };
}

test('событие трека вне каталога без seedVectors профиль не строит', () => {
  const db = freshDb('novec');
  addTrack(db, 'В каталоге', 'Трек', [1, 0, 0, 0]);
  const events = [listenEvent('Только на SC', 'Андеграунд')];
  const p = buildProfile(db, events, {});
  assert.equal(p.evidence, 0, 'без вектора событие не должно давать вклад');
  assert.equal(p.vec, null);
  rmSync(db.name || '', { force: true });
});

test('с seedVectors событие трека вне каталога даёт вклад в профиль', () => {
  const db = freshDb('withvec');
  addTrack(db, 'В каталоге', 'Трек', [1, 0, 0, 0]);
  const events = [listenEvent('Только на SC', 'Андеграунд')];
  const seedVectors = {
    'только на sc|андеграунд': { vec: [0, 1, 0, 0], model: 'sc', source: 'soundcloud' },
  };
  const p = buildProfile(db, events, { seedVectors });
  assert.ok(p.evidence > 0, 'событие с вектором обязано дать evidence');
  // aggregateRows отдаёт Float32Array, не Array: проверяем длину, а не тип.
  assert.ok(p.vec && p.vec.length > 0, 'профиль должен получить вектор');
});

test('вектор из seedVectors реально влияет на направление профиля', () => {
  const db = freshDb('direction');
  addTrack(db, 'В каталоге', 'Трек', [1, 0, 0, 0]);
  const events = [listenEvent('Только на SC', 'Андеграунд')];
  const p = buildProfile(db, events, {
    seedVectors: { 'только на sc|андеграунд': { vec: [0, 0, 1, 0], source: 'soundcloud' } },
  });
  assert.ok(p.vec[2] > 0.9, 'профиль должен смотреть в сторону SC-трека, а не каталога');
  assert.ok(Math.abs(p.vec[0]) < 0.1, 'компонента каталога не должна доминировать');
});

test('каталожный вектор приоритетнее seed-вектора с тем же ключом', () => {
  const db = freshDb('priority');
  addTrack(db, 'Артист', 'Трек', [1, 0, 0, 0]);
  const events = [listenEvent('Артист', 'Трек')];
  const p = buildProfile(db, events, {
    // Тот же ключ, но другое направление: каталог должен выиграть.
    seedVectors: { 'артист|трек': { vec: [0, 0, 0, 1], source: 'soundcloud' } },
  });
  assert.ok(p.vec[0] > 0.9, 'должен использоваться каталожный вектор');
});

test('мусор в seedVectors не роняет расчёт', () => {
  const db = freshDb('garbage');
  addTrack(db, 'Артист', 'Трек', [1, 0, 0, 0]);
  const events = [listenEvent('Артист', 'Трек'), listenEvent('SC', 'Трек2')];
  const p = buildProfile(db, events, {
    seedVectors: {
      'sc|трек2': { vec: null, source: 'soundcloud' },
      'пусто': {},
      'битый': { vec: [] },
    },
  });
  assert.ok(p.evidence > 0, 'живое событие должно посчитаться несмотря на мусор');
});

test('buildProfiles учитывает seedVectors в мемо-ключе', () => {
  const db = freshDb('memo');
  addTrack(db, 'Артист', 'Трек', [1, 0, 0, 0]);
  const events = [listenEvent('SC', 'Трек2', 'finish', 1000)];
  // Первый вызов: вектора ещё нет — событие не в счёте.
  const before = buildProfiles(db, events, { seedVectors: {} });
  // Вектор появился (пользователь включил «радио от трека»). Мемо не должно отдать старое.
  const after = buildProfiles(db, events, {
    seedVectors: { 'sc|трек2': { vec: [0, 1, 0, 0], source: 'soundcloud' } },
  });
  assert.notEqual(before.evidence, after.evidence, 'кэш обязан пересчитаться при новом векторе');
  assert.ok(after.evidence > before.evidence);
});

test('несколько SC-треков складываются в один профиль', () => {
  const db = freshDb('multi');
  addTrack(db, 'Артист', 'Трек', [1, 0, 0, 0]);
  const events = [
    listenEvent('SC1', 'Первый'),
    listenEvent('SC2', 'Второй'),
  ];
  const p = buildProfile(db, events, {
    seedVectors: {
      'sc1|первый': { vec: [0, 1, 0, 0], source: 'soundcloud' },
      'sc2|второй': { vec: [0, 0, 1, 0], source: 'soundcloud' },
    },
  });
  assert.ok(p.evidence > 0);
  assert.ok(p.vec[1] > 0.1 && p.vec[2] > 0.1, 'оба направления должны попасть в профиль');
});
