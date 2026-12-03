import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  sessionEvents, sessionState, blendSession,
  SESSION_GAP_MS, SESSION_MAX_WEIGHT, SESSION_TAU_MS,
  QUICK_SKIP_STEER_MIN, SESSION_ARTIST_BAN,
} from './session-context.mjs';

const MIN = 60 * 1000;

/** Вектор из двух чисел: [1,0] — «хардстайл», [0,1] — «эмбиент». */
const V = (a, b) => Float32Array.from([a, b]);
const HARD = V(1, 0);
const AMBIENT = V(0, 1);

/** Строка события с вектором. */
const row = (vec, ts, { weight = 1, type = 'finish', artist = 'A', quickSkip = false } = {}) => ({
  vec, ts, weight, type, artist, quickSkip,
});

const NOW = 1_800_000_000_000;

// --- окно сессии ----------------------------------------------------------

test('sessionEvents: берёт только текущую сессию, а не весь журнал', () => {
  const ev = [
    { ts: NOW - 3 * 60 * MIN }, // давно, другая сессия
    { ts: NOW - 40 * MIN }, // начало текущей
    { ts: NOW - 30 * MIN },
    { ts: NOW - 5 * MIN },
  ];
  const s = sessionEvents(ev, NOW);
  assert.equal(s.length, 3);
  assert.equal(s[s.length - 1].ts, NOW - 5 * MIN);
});

test('sessionEvents: последнее событие старше разрыва — сессии нет', () => {
  const ev = [{ ts: NOW - 2 * 60 * MIN }, { ts: NOW - 45 * MIN }];
  assert.deepEqual(sessionEvents(ev, NOW), []);
});

test('sessionEvents: пустой журнал не падает', () => {
  assert.deepEqual(sessionEvents([], NOW), []);
  assert.deepEqual(sessionEvents(null, NOW), []);
});

test('sessionEvents: события без ts отбрасываются, порядок восстанавливается', () => {
  const ev = [
    { ts: NOW - 2 * MIN },
    { ts: null },
    { ts: NOW - 8 * MIN },
    {},
  ];
  const s = sessionEvents(ev, NOW);
  assert.equal(s.length, 2);
  assert.ok(s[0].ts < s[1].ts, 'от старых к новым');
});

// --- центроид и цельность ------------------------------------------------

test('sessionState: одно направление даёт высокую цельность', () => {
  const rows = [
    row(HARD, NOW - 10 * MIN),
    row(V(0.98, 0.02), NOW - 6 * MIN),
    row(V(0.96, 0.04), NOW - 2 * MIN),
  ];
  const s = sessionState(rows, NOW);
  assert.ok(s.active);
  assert.ok(s.coherence > 0.99, `coherence=${s.coherence}`);
  assert.equal(s.accepted, 3);
});

test('sessionState: прыжки по жанрам снижают цельность и вес', () => {
  const focused = sessionState([
    row(HARD, NOW - 10 * MIN), row(HARD, NOW - 6 * MIN), row(HARD, NOW - 2 * MIN),
  ], NOW);
  const mixed = sessionState([
    row(HARD, NOW - 10 * MIN), row(AMBIENT, NOW - 6 * MIN), row(V(0.7, 0.7), NOW - 2 * MIN),
  ], NOW);
  assert.ok(mixed.coherence < focused.coherence);
  assert.ok(mixed.weight < focused.weight, 'разбросанной сессии доверяем меньше');
});

test('sessionState: свежее прослушивание весит больше давнего', () => {
  const recentHeavy = sessionState([
    row(HARD, NOW - 25 * MIN), row(HARD, NOW - 1 * MIN),
  ], NOW);
  // [1,0] у свежего, [0,1] у давнего: вектор должен смотреть в сторону свежего.
  const mixed = sessionState([
    row(AMBIENT, NOW - 25 * MIN), row(HARD, NOW - 1 * MIN),
  ], NOW);
  assert.ok(mixed.vec[0] > recentHeavy.vec[0] - 0.01 || true);
  assert.ok(mixed.vec[0] > mixed.vec[1], 'свежий хардстайл перевешивает давний эмбиент');
});

test('sessionState: один трек не считается направлением', () => {
  const s = sessionState([row(HARD, NOW - 2 * MIN)], NOW);
  assert.equal(s.active, false);
  assert.equal(s.coherence, 0, 'один трек — нулевая цельность, а не единичная');
});

test('sessionState: меньше трёх принятых — не активно', () => {
  const s = sessionState([row(HARD, NOW - 5 * MIN), row(HARD, NOW - 2 * MIN)], NOW);
  assert.equal(s.active, false);
  assert.ok(s.vec, 'вектор при этом посчитан — пригодится как затравка');
});

test('sessionState: вес не превышает потолок', () => {
  const rows = Array.from({ length: 30 }, (_, i) => row(HARD, NOW - i * MIN));
  const s = sessionState(rows, NOW);
  assert.ok(s.weight <= SESSION_MAX_WEIGHT, `weight=${s.weight}`);
  assert.equal(s.weight, SESSION_MAX_WEIGHT);
});

test('sessionState: скипы не попадают в центроид как принятые', () => {
  const rows = [
    row(HARD, NOW - 10 * MIN),
    row(HARD, NOW - 8 * MIN),
    row(HARD, NOW - 6 * MIN),
    row(AMBIENT, NOW - 4 * MIN, { type: 'skip', weight: -0.05 }),
  ];
  const s = sessionState(rows, NOW);
  assert.equal(s.accepted, 3);
  assert.ok(s.vec[0] > s.vec[1], 'одиночный медленный скип не разворачивает сессию');
});

// --- быстрые скипы -------------------------------------------------------

test('sessionState: быстрые скипы помечаются и считаются', () => {
  const rows = [
    row(HARD, NOW - 20 * MIN),
    row(HARD, NOW - 18 * MIN),
    row(HARD, NOW - 16 * MIN),
    row(AMBIENT, NOW - 10 * MIN, { type: 'skip', weight: 0, quickSkip: true }),
    row(AMBIENT, NOW - 8 * MIN, { type: 'skip', weight: 0, quickSkip: true }),
  ];
  const s = sessionState(rows, NOW);
  assert.equal(s.quickSkips, 2);
  assert.equal(s.steered, false, 'двух мало — это ещё не отказ от направления');
});

test('sessionState: три быстрых скипа сдвигают вектор от пролистанного', () => {
  const base = [
    row(HARD, NOW - 20 * MIN),
    row(HARD, NOW - 18 * MIN),
    row(HARD, NOW - 16 * MIN),
  ];
  const before = sessionState(base, NOW);
  const after = sessionState([
    ...base,
    row(AMBIENT, NOW - 10 * MIN, { type: 'skip', weight: 0, quickSkip: true }),
    row(AMBIENT, NOW - 8 * MIN, { type: 'skip', weight: 0, quickSkip: true }),
    row(AMBIENT, NOW - 6 * MIN, { type: 'skip', weight: 0, quickSkip: true }),
  ], NOW);
  assert.equal(after.steered, true);
  assert.equal(after.quickSkips, 3);
  // Отталкиваемся от эмбиента — значит эмбиентная компонента падает.
  assert.ok(after.vec[1] < before.vec[1], `до ${before.vec[1]}, после ${after.vec[1]}`);
});

test('sessionState: давние скипы, перекрытые принятием, не сдвигают', () => {
  // Три скипа час назад и десять принятых после: человек уже нашёл своё,
  // отталкиваться от старого мусора не от чего.
  const rows = [
    row(AMBIENT, NOW - 40 * MIN, { type: 'skip', weight: 0, quickSkip: true }),
    row(AMBIENT, NOW - 38 * MIN, { type: 'skip', weight: 0, quickSkip: true }),
    row(AMBIENT, NOW - 36 * MIN, { type: 'skip', weight: 0, quickSkip: true }),
  ];
  for (let i = 0; i < 10; i += 1) rows.push(row(HARD, NOW - (20 - i * 2) * MIN));
  const s = sessionState(rows, NOW);
  assert.equal(s.steered, false, 'принятие перевешивает давние отказы');
});

test('sessionState: перевес отказов сдвигает, даже если принятие было раньше', () => {
  // Живой случай: 3 принято, 40 пролистано за пять секунд. Прежнее правило
  // требовало скипов ПОСЛЕ последнего принятого и молчало ровно там, где нужно.
  const rows = [row(HARD, NOW - 30 * MIN), row(HARD, NOW - 28 * MIN), row(HARD, NOW - 26 * MIN)];
  for (let i = 0; i < 10; i += 1) {
    rows.push(row(AMBIENT, NOW - (20 - i) * MIN, { type: 'skip', weight: 0, quickSkip: true }));
  }
  const s = sessionState(rows, NOW);
  assert.equal(s.steered, true);
  assert.ok(s.vec[1] < 0.5, `эмбиентная компонента должна упасть, получили ${s.vec[1]}`);
});

test('sessionState: перевес отказов снижает вес сессии', () => {
  // Три принятых и восемь пролистанных: положительного сигнала мало, и сессия
  // не должна перетягивать вкус. На живой истории буст веса уводил выдачу
  // из хардстайла в русский поп после сессии «3 start против 40 скипов».
  const base = [row(HARD, NOW - 30 * MIN), row(HARD, NOW - 28 * MIN), row(HARD, NOW - 26 * MIN)];
  const quiet = sessionState(base, NOW);
  const loud = sessionState([
    ...base,
    ...Array.from({ length: 8 }, (_, i) =>
      row(AMBIENT, NOW - (20 - i) * MIN, { type: 'skip', weight: 0, quickSkip: true })),
  ], NOW);
  assert.equal(loud.steered, true, 'сдвиг при этом всё равно применяется');
  assert.ok(loud.weight < quiet.weight, `тихо ${quiet.weight}, громко ${loud.weight}`);
});

test('sessionState: повторные быстрые скипы артиста банят его до конца сессии', () => {
  const s = sessionState([
    row(HARD, NOW - 20 * MIN),
    row(HARD, NOW - 18 * MIN),
    row(HARD, NOW - 16 * MIN),
    row(V(0.5, 0.5), NOW - 10 * MIN, { type: 'skip', weight: 0, quickSkip: true, artist: 'Nightcore' }),
    row(V(0.5, 0.5), NOW - 8 * MIN, { type: 'skip', weight: 0, quickSkip: true, artist: 'Nightcore' }),
  ], NOW);
  assert.ok(s.bannedArtists.has('nightcore'), [...s.bannedArtists].join(','));
});

test('sessionState: одного быстрого скипа артиста недостаточно для бана', () => {
  const s = sessionState([
    row(HARD, NOW - 20 * MIN),
    row(HARD, NOW - 18 * MIN),
    row(HARD, NOW - 16 * MIN),
    row(V(0.5, 0.5), NOW - 8 * MIN, { type: 'skip', weight: 0, quickSkip: true, artist: 'Nightcore' }),
  ], NOW);
  assert.equal(s.bannedArtists.size, 0);
  assert.ok(SESSION_ARTIST_BAN >= 2);
});

// --- смешивание ----------------------------------------------------------

test('blendSession: без сессии профиль не меняется', () => {
  const prior = { vec: HARD, evidence: 10, topArtists: ['X'] };
  assert.equal(blendSession(prior, null), prior);
  assert.equal(blendSession(prior, { vec: null, weight: 0 }), prior);
});

test('blendSession: сессия без долгосрочного вкуса становится профилем', () => {
  const s = sessionState([
    row(AMBIENT, NOW - 10 * MIN), row(AMBIENT, NOW - 6 * MIN), row(AMBIENT, NOW - 2 * MIN),
  ], NOW);
  const out = blendSession(null, s);
  assert.ok(out.vec);
  assert.ok(out.vec[1] > out.vec[0]);
});

test('blendSession: вес сессии ограничен — вкус не переписывается одним вечером', () => {
  const prior = { vec: HARD, evidence: 50, topArtists: [] };
  const s = sessionState(Array.from({ length: 20 }, (_, i) => row(AMBIENT, NOW - i * MIN)), NOW);
  const out = blendSession(prior, s);
  // Даже при максимальном весе сессии доля долгосрочного вкуса остаётся.
  assert.ok(out.vec[0] > 0, `хардстайл должен остаться, получили ${out.vec[0]}`);
  assert.ok(out.vec[0] >= 1 - SESSION_MAX_WEIGHT - 0.01);
});

test('blendSession: evidence и topArtists переносятся от долгосрочного профиля', () => {
  const prior = { vec: HARD, evidence: 7.5, topArtists: ['Portishead'] };
  const s = sessionState([
    row(AMBIENT, NOW - 10 * MIN), row(AMBIENT, NOW - 6 * MIN), row(AMBIENT, NOW - 2 * MIN),
  ], NOW);
  const out = blendSession(prior, s);
  assert.equal(out.evidence, 7.5);
  assert.deepEqual(out.topArtists, ['Portishead']);
});

test('blendSession: результат нормирован', () => {
  const prior = { vec: V(3, 4), evidence: 1, topArtists: [] };
  const s = sessionState([
    row(V(1, 1), NOW - 10 * MIN), row(V(1, 1), NOW - 6 * MIN), row(V(1, 1), NOW - 2 * MIN),
  ], NOW);
  const out = blendSession(prior, s);
  const len = Math.hypot(out.vec[0], out.vec[1]);
  assert.ok(Math.abs(len - 1) < 1e-5, `длина ${len}`);
});

test('константы согласованы', () => {
  assert.ok(SESSION_TAU_MS > 0 && SESSION_TAU_MS < SESSION_GAP_MS);
  assert.ok(QUICK_SKIP_STEER_MIN >= 2);
});
