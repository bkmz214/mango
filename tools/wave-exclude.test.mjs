import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waveKeyOf, excludeSetOfParams, dropExcluded, waveWant, heardIdsFromEvents, recentlySkippedKeys, SKIP_COOLDOWN_HOURS } from './wave-exclude.mjs';

const params = (qs) => new URLSearchParams(qs);

test('waveKeyOf: регистр и пробелы не мешают сравнению', () => {
  assert.equal(waveKeyOf('Artist', 'Title'), 'artist|title');
  assert.equal(waveKeyOf('  ARTIST ', 'Title  Name'), 'artist|title name');
  assert.equal(waveKeyOf(undefined, undefined), '|');
});

test('excludeSetOfParams: без параметров фильтра нет', () => {
  assert.equal(excludeSetOfParams(params('')), null);
  assert.equal(excludeSetOfParams(params('limit=24')), null);
});

test('excludeSetOfParams: несколько значений через повтор параметра', () => {
  const ex = excludeSetOfParams(params('exclude=Artist|Title&exclude=Other|Song'));
  assert.equal(ex.size, 2);
  assert.ok(ex.has('artist|title'));
  assert.ok(ex.has('other|song'));
});

test('excludeSetOfParams: запятая в названии не режет ключ', () => {
  const ex = excludeSetOfParams(params('exclude=A,B|Title, with comma'));
  assert.equal(ex.size, 1);
  assert.ok(ex.has('a,b|title, with comma'));
});

test('excludeSetOfParams: вертикальная черта в названии остаётся в title', () => {
  const ex = excludeSetOfParams(params('exclude=Artist|a|b'));
  assert.ok(ex.has('artist|a|b'));
});

test('excludeSetOfParams: пустой ключ не попадает в набор', () => {
  assert.equal(excludeSetOfParams(params('exclude=|')), null);
});

test('dropExcluded: убирает сыгранное и не трогает остальное', () => {
  const list = [
    { artist: 'Artist', title: 'Title' },
    { artist: 'Other', title: 'Song' },
  ];
  const out = dropExcluded(list, excludeSetOfParams(params('exclude=artist|TITLE')));
  assert.deepEqual(out, [{ artist: 'Other', title: 'Song' }]);
});

test('dropExcluded: без фильтра отдаёт список как есть', () => {
  const list = [{ artist: 'A', title: 'B' }];
  assert.equal(dropExcluded(list, null), list);
});

test('waveWant: с фильтром просит запас, но не больше 50', () => {
  assert.equal(waveWant(24, null), 24);
  assert.equal(waveWant(24, new Set(['x'])), 48);
  assert.equal(waveWant(40, new Set(['x'])), 50);
});

test('heardIdsFromEvents: поздний скип не возвращает дослушанный трек, но скип без дослушивания — не прослушивание', () => {
  const now = 10 * 86400000;
  const D = 86400000;
  const ev = (type, daysAgo, extra = {}) => ({ type, ts: now - daysAgo * D, ...extra });
  // start 5 дней назад, скип 1 день назад: как и раньше, остаётся в игре.
  assert.equal(heardIdsFromEvents([ev('start', 5, { catalogId: 1 }), ev('skip', 1, { catalogId: 1 })], { now, days: 14 }).has(1), false);
  // Дослушал 5 дней назад, вчера смахнул скипом: не возвращаем услышанное.
  const afterFinish = heardIdsFromEvents([ev('finish', 5, { catalogId: 2, pos: 100, dur: 120 }), ev('skip', 1, { catalogId: 2 })], { now, days: 14 });
  assert.equal(afterFinish.has(2), true);
  // Лайк тоже не отменяется поздним скипом.
  assert.equal(heardIdsFromEvents([ev('like', 3, { catalogId: 3 }), ev('skip', 1, { catalogId: 3 })], { now, days: 14 }).has(3), true);
  // Дослушивание 20 дней назад вне окна 14 дней + скип вчера — уже можно предлагать.
  assert.equal(heardIdsFromEvents([ev('finish', 20, { catalogId: 4, ratio: 1 }), ev('skip', 1, { catalogId: 4 })], { now, days: 14 }).has(4), false);
  // Дизлайк держится без окна, превью не считается прослушиванием.
  assert.equal(heardIdsFromEvents([ev('dislike', 40, { catalogId: 5 })], { now, days: 14 }).has(5), true);
  assert.equal(heardIdsFromEvents([ev('start', 1, { catalogId: 6, preview: true })], { now, days: 14 }).has(6), false);
});

test('вся история: реальные старты и дослушивания не отменяются скипом', () => {
  const events = [
    { catalogId: 1, type: 'start', ts: 1 },
    { catalogId: 1, type: 'skip', ts: 2 },
    { catalogId: 2, type: 'finish', ts: 1 },
    { catalogId: 2, type: 'skip', ts: 2 },
    { catalogId: 3, type: 'start', technical: true, ts: 1 },
    { catalogId: 4, type: 'start', preview: true, ts: 1 },
    { catalogId: 5, type: 'skip', ts: 2 },
  ];
  assert.deepEqual(heardIdsFromEvents(events, { days: null }), new Set([1, 2]));
});

test('скип даёт перерыв 5 часов, затем трек снова доступен', () => {
  const now = 10 * 86400000;
  const H = 3600000;
  const skip4h = [{ catalogId: 1, type: 'start', ts: now - 6 * H }, { catalogId: 1, type: 'skip', ts: now - 4 * H }];
  assert.equal(heardIdsFromEvents(skip4h, { now, days: 14 }).has(1), true);
  const skip6h = [{ catalogId: 2, type: 'start', ts: now - 8 * H }, { catalogId: 2, type: 'skip', ts: now - 6 * H }];
  assert.equal(heardIdsFromEvents(skip6h, { now, days: 14 }).has(2), false);
  // Даже когда лестница сняла фильтр услышанного (days = 0), 5-часовой штраф остаётся.
  assert.equal(heardIdsFromEvents([{ catalogId: 3, type: 'skip', ts: now - H }], { now, days: 0 }).has(3), true);
  assert.equal(heardIdsFromEvents([{ catalogId: 4, type: 'skip', ts: now - 6 * H }], { now, days: 0 }).has(4), false);
});

test('повторный старт после скипа не блокируется штрафом, лайк исключает надолго, превью не считается', () => {
  const now = 10 * 86400000;
  const H = 3600000;
  const restarted = [{ catalogId: 1, type: 'skip', ts: now - 2 * H }, { catalogId: 1, type: 'start', ts: now - H }];
  assert.equal(heardIdsFromEvents(restarted, { now, days: 0 }).has(1), false);
  const liked = [{ catalogId: 1, type: 'skip', ts: now - 2 * H }, { catalogId: 1, type: 'like', ts: now - H }];
  assert.equal(heardIdsFromEvents(liked, { now, days: 14 }).has(1), true);
  assert.equal(heardIdsFromEvents([{ catalogId: 2, type: 'skip', ts: now - H, preview: true }], { now, days: 14 }).has(2), false);
});

test('recentlySkippedKeys: ключи недавних скипов для онлайна и внешних источников', () => {
  const now = 10 * 86400000;
  const H = 3600000;
  const events = [
    { type: 'skip', artist: 'A', title: 'One', ts: now - 2 * H },
    { type: 'start', artist: 'A', title: 'One', ts: now - 3 * H },
    { type: 'skip', artist: 'B', title: 'Two', ts: now - 6 * H },
    { type: 'skip', artist: 'C', title: 'Three', ts: now - 1 * H },
    { type: 'start', artist: 'C', title: 'Three', ts: now - 30 * 60000 },
    { type: 'skip', artist: 'D', title: 'Preview', ts: now - 1 * H, preview: true },
    { type: 'skip', artist: 'E', title: 'Tech', ts: now - 1 * H, technical: true },
    { type: 'skip', artist: 'F', title: 'Future', ts: now + H },
  ];
  assert.deepEqual([...recentlySkippedKeys(events, { now })].sort(), ['a|one']);
  assert.equal(SKIP_COOLDOWN_HOURS, 5);
});
