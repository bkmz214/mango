import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cancelSkips } from './rank.mjs';

const skip = (title, ts, pos = 4, dur = 200) => ({ type: 'skip', artist: 'A', title, pos, dur, ts });
const finish = (title, ts, ratio = 1) => ({ type: 'finish', artist: 'A', title, pos: 200 * ratio, dur: 200, ts });
const like = (title, ts) => ({ type: 'like', artist: 'A', title, ts });

test('cancelSkips: без событий список не меняется', () => {
  assert.deepEqual(cancelSkips([]), []);
  assert.deepEqual(cancelSkips(null), []);
});

test('cancelSkips: скип без возврата остаётся — сигнал есть', () => {
  const ev = [skip('X', 100)];
  assert.equal(cancelSkips(ev).length, 1);
});

test('cancelSkips: вернулся и дослушал — минус за скип снимается', () => {
  const ev = [skip('X', 100), finish('X', 500)];
  const out = cancelSkips(ev);
  assert.equal(out.length, 1);
  assert.equal(out[0].type, 'finish');
});

test('cancelSkips: лайк после скипа тоже снимает минус', () => {
  const out = cancelSkips([skip('X', 100), like('X', 400)]);
  assert.deepEqual(out.map((e) => e.type), ['like']);
});

test('cancelSkips: скип ПОСЛЕ дослушивания не отменяется — «не сейчас»', () => {
  const out = cancelSkips([finish('X', 100), skip('X', 500)]);
  assert.deepEqual(out.map((e) => e.type), ['finish', 'skip']);
});

test('cancelSkips: дослушал на 20% — это не дослушивание', () => {
  const out = cancelSkips([skip('X', 100), finish('X', 500, 0.2)]);
  assert.deepEqual(out.map((e) => e.type), ['skip', 'finish']);
});

test('cancelSkips: отмена действует только на свой трек', () => {
  const ev = [skip('X', 100), skip('Y', 150), finish('Y', 500)];
  const out = cancelSkips(ev);
  assert.equal(out.length, 2);
  assert.equal(out[0].title, 'X');
  assert.equal(out[1].type, 'finish');
});

test('cancelSkips: два скипа и одно дослушивание — оба скипа снимаются', () => {
  const ev = [skip('X', 100), skip('X', 200), finish('X', 500)];
  const out = cancelSkips(ev);
  assert.equal(out.length, 1);
  assert.equal(out[0].type, 'finish');
});

test('cancelSkips: порядок остальных событий сохраняется', () => {
  const ev = [
    { type: 'start', artist: 'A', title: 'X', ts: 10 },
    skip('X', 100),
    { type: 'start', artist: 'A', title: 'Y', ts: 200 },
    finish('X', 500),
  ];
  const out = cancelSkips(ev);
  assert.deepEqual(out.map((e) => e.type), ['start', 'start', 'finish']);
});
