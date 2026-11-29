import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waveKeyOf, excludeSetOfParams, dropExcluded, waveWant } from './wave-exclude.mjs';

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
