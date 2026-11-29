import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normArtist, artistMatches, pickItunesTracks, itunesTracksFor } from './grow-sources.mjs';

const T = (artist, title, preview = 'https://p/1.m4a') => ({ artist, title, preview, album: '', cover: '' });

test('normArtist: регистр, диакритика и пунктуация не мешают', () => {
  assert.equal(normArtist('CASAP'), 'casap');
  assert.equal(normArtist('  Beyoncé '), 'beyonce');
  assert.equal(normArtist('ZODIVK, YXUNGXROTICA & MC KRAKEN'), 'zodivk yxungxrotica mc kraken');
});

test('artistMatches: тот же артист в другом регистре', () => {
  assert.ok(artistMatches('CASAP', 'Casap'));
  assert.ok(artistMatches('casap', 'CASAP'));
});

test('artistMatches: коллаборация содержит искомого артиста', () => {
  assert.ok(artistMatches('CASAP', 'CASAP & Someone'));
});

test('artistMatches: чужой артист не проходит', () => {
  assert.equal(artistMatches('CASAP', 'Ken Hudnall'), false);
  assert.equal(artistMatches('CASAP', 'Lunatico'), false);
  assert.equal(artistMatches('CASAP', 'Hummer Lema'), false);
});

test('artistMatches: слишком короткий запрос не считается совпадением', () => {
  assert.equal(artistMatches('a', 'A'), false);
  assert.equal(artistMatches('', 'CASAP'), false);
});

test('pickItunesTracks: находит CASAP среди мусора выдачи', () => {
  const list = [
    T('Ken Hudnall', 'The Ken Hudnall Show', ''),
    T('BK', 'World News with BK', ''),
    T('CASAP', 'LUNATIC (Slowed)'),
    T('CASAP', 'LUNATIC (Super Slowed)'),
  ];
  const got = pickItunesTracks(list, 'CASAP', 8);
  assert.deepEqual(got.map((x) => x.title), ['LUNATIC (Slowed)', 'LUNATIC (Super Slowed)']);
});

test('pickItunesTracks: трек без превью не берём — его нельзя посчитать', () => {
  const got = pickItunesTracks([T('CASAP', 'LUNATIC (Slowed)', '')], 'CASAP', 8);
  assert.equal(got.length, 0);
});

test('pickItunesTracks: дубли по artist|title убираются', () => {
  const got = pickItunesTracks([T('CASAP', 'LUNATIC'), T('Casap', 'Lunatic')], 'CASAP', 8);
  assert.equal(got.length, 1);
});

test('pickItunesTracks: уважает perArtist', () => {
  const list = [T('CASAP', 'a'), T('CASAP', 'b'), T('CASAP', 'c')];
  assert.equal(pickItunesTracks(list, 'CASAP', 2).length, 2);
});

test('itunesTracksFor: глотает падение поиска', async () => {
  const got = await itunesTracksFor('CASAP', 8, async () => { throw new Error('сеть') });
  assert.deepEqual(got, []);
});

test('itunesTracksFor: без функции поиска пусто', async () => {
  assert.deepEqual(await itunesTracksFor('CASAP', 8, null), []);
});

test('itunesTracksFor: просит запас и фильтрует', async () => {
  let asked = 0;
  const got = await itunesTracksFor('CASAP', 3, async (q, n) => {
    asked = n;
    return [T('CASAP', 'x'), T('Чужой', 'y')];
  });
  assert.equal(asked, 9);
  assert.deepEqual(got.map((x) => x.title), ['x']);
});
