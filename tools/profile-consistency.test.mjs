import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import {
  buildProfile as rankProfile, trackKey, weightedEvidence, READY_EVIDENCE, eventWeight,
} from './rank.mjs';
import { buildProfile as waveProfile, READY_EVIDENCE as WAVE_READY } from './wave-catalog.mjs';
import { openCatalog, upsertTrack, setVector } from './catalog.mjs';

function freshDb(name) {
  const path = join(tmpdir(), `mango-profile-test-${name}-${process.pid}.db`);
  for (const p of [path, `${path}-wal`, `${path}-shm`]) rmSync(p, { force: true });
  return openCatalog(path);
}

// --- один порог на проект ------------------------------------------------

test('READY_EVIDENCE: у rank и wave одно значение', () => {
  assert.equal(READY_EVIDENCE, WAVE_READY, 'порог должен быть общим, а не двумя разными числами');
  assert.equal(typeof READY_EVIDENCE, 'number');
  assert.ok(READY_EVIDENCE > 0);
});

// --- evidence: одна мера -------------------------------------------------

test('weightedEvidence: взвешенная сумма, а не число событий', () => {
  const now = Date.now();
  const one = [{ type: 'start', ts: now }];
  const like = [{ type: 'like', ts: now }];
  // «Начал слушать» весит 0.15, лайк — 2. Сырой счётчик дал бы 1 и 1.
  assert.ok(weightedEvidence(one, now) < weightedEvidence(like, now));
  assert.ok(Math.abs(weightedEvidence(like, now) - 2) < 0.01);
  assert.ok(Math.abs(weightedEvidence(one, now) - 0.15) < 0.01);
});

test('weightedEvidence: затухание по времени', () => {
  const now = Date.now();
  const DAY = 86400000;
  const fresh = [{ type: 'like', ts: now }];
  const old = [{ type: 'like', ts: now - 30 * DAY }];
  assert.ok(weightedEvidence(fresh, now) > weightedEvidence(old, now));
  assert.ok(weightedEvidence(old, now) > 0, 'старый лайк не исчезает совсем');
});

test('weightedEvidence: скип уменьшает вклад, дизлайк уводит в минус', () => {
  const now = Date.now();
  const skip = weightedEvidence([{ type: 'skip', ratio: 0.05, ts: now }], now);
  const dislike = weightedEvidence([{ type: 'dislike', ts: now }], now);
  // evidence по модулю: скип — тоже сигнал, просто отрицательный по направлению.
  assert.ok(skip > 0, 'скип даёт вклад в объём сигнала');
  assert.ok(dislike > skip, 'дизлайк весит больше скипа');
});

// --- два buildProfile согласованы ---------------------------------------

test('buildProfile: rank и wave дают одинаковый evidence на одних данных', () => {
  const db = freshDb('agree');
  const now = Date.now();
  const tracks = [
    ['A', 'one', [1, 0, 0]],
    ['B', 'two', [0, 1, 0]],
    ['C', 'three', [0, 0, 1]],
  ];
  const index = new Map();
  for (const [artist, title, v] of tracks) {
    const { id } = upsertTrack(db, { artist, title, preview_url: `http://e/${title}.mp3` });
    setVector(db, id, v, 'test');
    index.set(trackKey(artist, title), { v });
  }

  const events = [
    { type: 'like', artist: 'A', title: 'one', ts: now },
    { type: 'finish', artist: 'B', title: 'two', ts: now },
    { type: 'skip', artist: 'C', title: 'three', ratio: 0.05, ts: now },
  ];

  const a = rankProfile(events, index, now);
  const b = waveProfile(db, events, { now });

  assert.ok(a.evidence > 0);
  assert.ok(
    Math.abs(a.evidence - b.evidence) < 1e-6,
    `evidence должен совпадать: rank ${a.evidence}, wave ${b.evidence}`,
  );
});

test('buildProfile: профили смотрят в одну сторону', () => {
  const db = freshDb('dir');
  const now = Date.now();
  const index = new Map();
  for (const [artist, title, v] of [['A', 'good', [1, 0, 0]], ['B', 'bad', [0, 1, 0]]]) {
    const { id } = upsertTrack(db, { artist, title, preview_url: `http://e/${title}.mp3` });
    setVector(db, id, v, 'test');
    index.set(trackKey(artist, title), { v });
  }
  const events = [
    { type: 'like', artist: 'A', title: 'good', ts: now },
    { type: 'dislike', artist: 'B', title: 'bad', ts: now },
  ];
  const a = rankProfile(events, index, now);
  const b = waveProfile(db, events, { now });
  // Лайк тянет к [1,0,0], дизлайк — от [0,1,0]. Профиль выходит на 45°,
  // косинус 0.707: важно не точное число, а что оба модуля дают одно и то же.
  assert.ok(a.v[0] > 0.5, 'rank тянется к лайкнутому');
  assert.ok(a.v[1] < 0, 'rank отталкивается от дизлайкнутого');
  assert.ok(Math.abs(a.v[0] - b.vec[0]) < 1e-6, 'оба модуля смотрят в одну сторону');
});

test('buildProfile: события без вектора не надувают evidence', () => {
  const db = freshDb('novec');
  const now = Date.now();
  const { id } = upsertTrack(db, { artist: 'A', title: 'with', preview_url: 'http://e/a.mp3' });
  setVector(db, id, [1, 0, 0], 'test');

  const events = [
    { type: 'like', artist: 'A', title: 'with', ts: now },
    // Сто прослушиваний того, чего нет в индексе: вектора нет — вклада быть не должно.
    ...Array.from({ length: 100 }, () => ({ type: 'like', artist: 'X', title: 'нет', ts: now })),
  ];
  const index = new Map([[trackKey('A', 'with'), { v: [1, 0, 0] }]]);
  const a = rankProfile(events, index, now);
  assert.ok(Math.abs(a.evidence - 2) < 0.01, 'evidence только по событиям с вектором: ' + a.evidence);
  assert.equal(a.events, 101, 'сырой счётчик событий остаётся отдельно');
  assert.equal(a.matched, 1);
});

test('buildProfile: готовность считается по одной мере в обоих модулях', () => {
  const db = freshDb('ready');
  const now = Date.now();
  const { id } = upsertTrack(db, { artist: 'A', title: 'x', preview_url: 'http://e/x.mp3' });
  setVector(db, id, [1, 0, 0], 'test');
  const index = new Map([[trackKey('A', 'x'), { v: [1, 0, 0] }]]);

  // Один старт: вес 0.15 — ниже порога в обоих модулях.
  const weak = [{ type: 'start', artist: 'A', title: 'x', ts: now }];
  assert.ok(rankProfile(weak, index, now).evidence < READY_EVIDENCE);
  assert.ok(waveProfile(db, weak, { now }).evidence < READY_EVIDENCE);

  // Два лайка: 4 — выше порога в обоих.
  const strong = [
    { type: 'like', artist: 'A', title: 'x', ts: now },
    { type: 'like', artist: 'A', title: 'x', ts: now },
  ];
  assert.ok(rankProfile(strong, index, now).evidence >= READY_EVIDENCE);
  assert.ok(waveProfile(db, strong, { now }).evidence >= READY_EVIDENCE);
});

test('eventWeight: общий для обоих модулей (нет второй копии весов)', () => {
  // Если кто-то вернёт в wave-catalog свою таблицу весов, этот тест не поймает,
  // но предыдущий поймает расхождение evidence.
  assert.equal(eventWeight({ type: 'like' }), 2);
  assert.equal(eventWeight({ type: 'finish', ratio: 1 }), 1);
});
