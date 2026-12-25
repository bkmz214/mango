import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import {
  evaluate, verdict, isPositive, isNegative, splitTracks, rankAll, keyOf, chanceOfAtLeast,
} from './wave-eval.mjs';
import { openCatalog, upsertTrack, setVector } from './catalog.mjs';
import { skipWeight, SKIP_STEPS } from './rank.mjs';

function freshDb(name) {
  const path = join(tmpdir(), `mango-wave-eval-${name}-${process.pid}.db`);
  for (const p of [path, `${path}-wal`, `${path}-shm`]) rmSync(p, { force: true });
  return openCatalog(path);
}

// Три ортогональных направления: «любимое», «чужое», «третье».
function seedDb(db) {
  const tracks = [
    ['Love', 'good', [1, 0, 0]],
    ['Hate', 'bad', [0, 1, 0]],
    ['Other', 'meh', [0, 0, 1]],
  ];
  const ids = {};
  for (const [artist, title, v] of tracks) {
    const { id } = upsertTrack(db, { artist, title, preview_url: `http://e/${title}.mp3` });
    setVector(db, id, v, 'test');
    ids[artist] = id;
  }
  return ids;
}

test('replay: future likes change targets but never the training queue', async () => {
  const { replayAt } = await import('./wave-eval.mjs');
  const db = freshDb('cutoff');
  try {
    seedDb(db);
    const before = { type: 'like', artist: 'Love', title: 'good', ts: 10 };
    const after = { type: 'like', artist: 'Hate', title: 'bad', ts: 20 };
    const baseline = replayAt(db, [before], 20, 30);
    const run = replayAt(db, [after, before, {...before, ts: 25, preview: true}, {...before, ts: 30}], 20, 30);
    assert.deepEqual(run.queue, baseline.queue);
    assert.equal(run.targets, 1);
    assert.equal(run.available, 1);
    assert.equal(run.queue.length, 3);
    assert.equal(run.hits, 1);
  } finally { db.close() }
});

test('replay: defer repeated skips before truncating the personal queue', async () => {
  const { replayAt } = await import('./wave-eval.mjs');
  const db = freshDb('reserve');
  try {
    seedDb(db);
    const song = {artist:'Love', title:'good'};
    const skip = {...song, type:'skip', playedSec:10, duration:180};
    const events = [{...song, type:'like', ts:10}, {...skip, ts:12}, {...skip, ts:14}];
    const raw = replayAt(db,events,20,30);
    assert.equal(raw.queue[0], 'love|good');
    const run = replayAt(db,events,20,30,{personalQueue:true});
    assert.equal(run.queue.at(-1), 'love|good');
  } finally { db.close() }
});

// --- классификация событий ------------------------------------------------

test('isPositive: лайк всегда, дослушивание — только если реально дослушал', () => {
  assert.equal(isPositive({ type: 'like', ratio: 0.05 }), true);
  assert.equal(isPositive({ type: 'finish', ratio: 0.9 }), true);
  assert.equal(isPositive({ type: 'finish', ratio: 0.5 }), true);
  assert.equal(isPositive({ type: 'finish', ratio: 0.2 }), false, 'дослушал на 20% — это не позитив');
  assert.equal(isPositive({ type: 'start' }), false);
  assert.equal(isPositive({ type: 'skip' }), false);
});

test('isPositive: finish без доли считается дослушиванием', () => {
  assert.equal(isPositive({ type: 'finish' }), true);
});

test('isNegative: только skip, не дизлайк', () => {
  assert.equal(isNegative({ type: 'skip', ratio: 0.02 }), true);
  assert.equal(isNegative({ type: 'dislike' }), false, 'дизлайк — отдельный, более тяжёлый сигнал');
  assert.equal(isNegative({ type: 'finish' }), false);
});

test('splitTracks: трек может быть и позитивом, и негативом', () => {
  const { pos, neg } = splitTracks([
    { type: 'like', artist: 'A', title: 'x', ts: 100 },
    { type: 'skip', artist: 'A', title: 'x', ts: 200 },
    { type: 'like', artist: 'B', title: 'y', ts: 300 },
  ]);
  assert.ok(pos.has(keyOf('A', 'x')));
  assert.ok(neg.has(keyOf('A', 'x')), 'противоречивый сигнал не должен прятаться');
  assert.ok(pos.has(keyOf('B', 'y')));
  assert.ok(!neg.has(keyOf('B', 'y')));
});

// --- ядро: вкус находится ------------------------------------------------

test('rankAll: лайкнутый трек стоит выше случайного', () => {
  const db = freshDb('rank');
  seedDb(db);
  const now = Date.now();
  const r = rankAll(db, [{ type: 'like', artist: 'Love', title: 'good', ts: now }], { now });
  assert.ok(r, 'профиль должен построиться');
  assert.equal(r.place.get(keyOf('Love', 'good')), 0, 'единственный лайк — на первом месте');
});

// Регрессия на баг, из-за которого центроид разворачивался ОТ вкуса:
// 62 одиночных скипа весили втрое больше 17 лайков, и любимое падало в дно.
test('rankAll: много одиночных скипов не переворачивают вкус', () => {
  const db = freshDb('skips');
  seedDb(db);
  const now = Date.now();
  const events = [
    { type: 'like', artist: 'Love', title: 'good', ts: now },
    // Двадцать скипов ЧУЖОГО трека: каждый по разу, как в реальной истории.
    ...Array.from({ length: 20 }, (_, i) => ({
      type: 'skip', artist: 'Hate', title: 'bad', ratio: 0.02, ts: now - i * 1000,
    })),
  ];
  const r = rankAll(db, events, { now });
  const good = r.place.get(keyOf('Love', 'good'));
  const bad = r.place.get(keyOf('Hate', 'bad'));
  assert.ok(good < bad, `любимое (${good}) должно быть выше скинутого (${bad})`);
  assert.equal(good, 0, 'вкус должен смотреть на лайкнутое, а не от него');
});

test('rankAll: третий скип трека топит его сильнее первого', () => {
  const db = freshDb('repeat');
  seedDb(db);
  const now = Date.now();
  const base = [{ type: 'like', artist: 'Love', title: 'good', ts: now }];
  const once = rankAll(db, [
    ...base,
    { type: 'skip', artist: 'Other', title: 'meh', ratio: 0.02, ts: now },
  ], { now });
  const thrice = rankAll(db, [
    ...base,
    { type: 'skip', artist: 'Other', title: 'meh', ratio: 0.02, ts: now - 3000 },
    { type: 'skip', artist: 'Other', title: 'meh', ratio: 0.02, ts: now - 2000 },
    { type: 'skip', artist: 'Other', title: 'meh', ratio: 0.02, ts: now - 1000 },
  ], { now });
  const k = keyOf('Other', 'meh');
  assert.ok(thrice.place.get(k) >= once.place.get(k), 'повтор не должен поднимать трек');
  assert.equal(skipWeight({ skipRepeat: 3 }), SKIP_STEPS[2]);
});

// --- метрики --------------------------------------------------------------

test('evaluate: без событий честно говорит, что мерить нечего', () => {
  const db = freshDb('empty');
  seedDb(db);
  const r = evaluate(db, [], { now: Date.now() });
  assert.equal(r.ok, false);
  assert.match(r.error, /вектор/);
  assert.match(verdict(r), /замер невозможен/);
});

test('evaluate: отдаёт два пула и leave-one-out', () => {
  const db = freshDb('pools');
  seedDb(db);
  const now = Date.now();
  const events = [
    { type: 'like', artist: 'Love', title: 'good', ts: now },
    { type: 'finish', artist: 'Other', title: 'meh', ratio: 0.9, ts: now },
    { type: 'skip', artist: 'Hate', title: 'bad', ratio: 0.02, ts: now },
  ];
  const r = evaluate(db, events, {
    now,
    // Библиотека: один вектор, совпадающий с любимым.
    libVectors: { lib1: { artist: 'Love', title: 'good', vec: [1, 0, 0] } },
  });
  assert.equal(r.ok, true);
  assert.ok(r.catalog, 'должен быть пул каталога');
  assert.ok(r.library, 'должен быть пул библиотеки');
  assert.equal(r.positivesKnown, 2);
  assert.equal(r.negativesKnown, 1);
  assert.ok(r.catalog.topK >= 3, 'порог не должен схлопываться в ноль');
  assert.ok(r.library.topK >= 3);
  assert.ok(r.leaveOneOut.catalog.n >= 1, 'leave-one-out должен посчитать хотя бы один трек');
  assert.equal(typeof verdict(r), 'string');
  assert.ok(verdict(r).length > 10);
});

test('evaluate: leave-one-out не даёт треку найти сам себя', () => {
  const db = freshDb('loo');
  seedDb(db);
  const now = Date.now();
  // Один лайк: если бы трек оставался в профиле, он был бы ровно первым.
  const events = [{ type: 'like', artist: 'Love', title: 'good', ts: now }];
  const r = evaluate(db, events, { now });
  const loo = r.leaveOneOut.catalog;
  // После выкидывания единственного события профиля не остаётся — значит и
  // оценивать нечего. Это честнее, чем «нашёл сам себя на первом месте».
  assert.equal(loo.n, 0, 'из одного события leave-one-out профиля не даёт');
});

test('evaluate: topK масштабируется от размера пула, а не берётся абсолютом', () => {
  const db = freshDb('topk');
  seedDb(db);
  const now = Date.now();
  const events = [
    { type: 'like', artist: 'Love', title: 'good', ts: now },
    { type: 'like', artist: 'Other', title: 'meh', ts: now },
  ];
  const libVectors = {};
  for (let i = 0; i < 40; i += 1) {
    libVectors['l' + i] = { artist: 'L' + i, title: 't' + i, vec: [0.5, 0.5, 0.7] };
  }
  const r = evaluate(db, events, { now, libVectors });
  // 5% от 40 = 2, но минимум 3.
  assert.equal(r.library.topK, 3);
  assert.equal(r.catalog.topK, Math.max(3, Math.round(3 * 0.05)), 'каталог из 3 треков');
});

test('keyOf: регистр и лишние пробелы не мешают', () => {
  assert.equal(keyOf('  RL   Grime ', 'Core'), keyOf('rl grime', 'core'));
  assert.equal(keyOf('', ''), '|');
});

// --- значимость lift: «0x» при малом пуле это шум, а не сломанный вкус ---
//
// Замер 2026-12-11, из-за которого это появилось: wave-eval печатал
// «библиотека lift 0x» и это читалось как «вкус сломан». На деле в пуле 107
// треков всего 8 позитивов, топ-5 из 107 — ожидание 0.39 попадания,
// вероятность нуля 67 %. Ноль там нормален, и делать вывод нельзя.

test('chanceOfAtLeast: ноль попаданий никогда не значим', () => {
  assert.equal(chanceOfAtLeast(0, 107, 8, 5), 1);
});

test('chanceOfAtLeast: попадание в топ при малом ожидании значимо', () => {
  // Каталог: 4731 трек, 10 позитивов, топ-237 (5 %). Ожидание 0.5 попадания.
  // 7 попаданий из 10 случайно практически невозможны.
  const p = chanceOfAtLeast(7, 4731, 10, 237);
  assert.ok(p < 0.001, `p должен быть крошечным, получили ${p}`);
  assert.ok(p >= 0, 'p не бывает отрицательным');
});

test('chanceOfAtLeast: библиотека 0 из 8 при топ-5 из 107 — неотличимо от случая', () => {
  const p = chanceOfAtLeast(0, 107, 8, 5);
  assert.equal(p, 1, 'ноль попаданий не даёт оснований говорить о регрессии');
});

test('chanceOfAtLeast: результат ограничен отрезком [0, 1]', () => {
  for (const [h, n, m, k] of [[1, 10, 5, 3], [5, 10, 5, 3], [3, 100, 20, 10], [0, 5, 5, 5]]) {
    const p = chanceOfAtLeast(h, n, m, k);
    assert.ok(p >= 0 && p <= 1, `p=${p} вне [0,1] для ${h}/${n}/${m}/${k}`);
  }
});

test('chanceOfAtLeast: чем больше попаданий, тем меньше p', () => {
  const a = chanceOfAtLeast(2, 1000, 10, 50);
  const b = chanceOfAtLeast(5, 1000, 10, 50);
  assert.ok(b < a, `p при 5 попаданиях (${b}) обязан быть меньше, чем при 2 (${a})`);
});

test('chanceOfAtLeast: пустые аргументы не роняют замер', () => {
  assert.equal(chanceOfAtLeast(3, 0, 5, 3), 1);
  assert.equal(chanceOfAtLeast(3, 100, 0, 3), 1);
  assert.equal(chanceOfAtLeast(3, 100, 5, 0), 1);
});

test('evaluate: в выдаче есть признак значимости', () => {
  const db = freshDb('signif');
  try {
    seedDb(db);
    const now = Date.now();
    const events = [];
    for (let i = 0; i < 30; i += 1) {
      events.push({ type: 'finish', artist: 'Love', title: 'good', ratio: 1, pos: 200, dur: 200, at: now - i * 1000 });
    }
    const r = evaluate(db, events, { now });
    assert.equal(typeof r.catalog.significant, 'boolean', 'признак значимости обязан быть числом-флагом');
    assert.equal(typeof r.catalog.p, 'number');
    assert.ok(r.catalog.p >= 0 && r.catalog.p <= 1);
  } finally { db.close?.(); rmSync(db.path || '', { force: true }); }
});

test('parseEvalNow: миллисекунды строкой не становятся NaN, ISO-дата парсится', async () => {
  const { parseEvalNow } = await import('./wave-eval.mjs');
  assert.equal(typeof parseEvalNow, 'function');
  assert.equal(parseEvalNow('1796928000000'), 1796928000000);
  assert.equal(parseEvalNow('2026-12-10T18:40:00.000Z'), 1796928000000);
  assert.equal(Number.isNaN(parseEvalNow('')), true);
  assert.equal(Number.isNaN(parseEvalNow('не-дата')), true);
});
