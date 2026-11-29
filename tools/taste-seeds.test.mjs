import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normSeed,
  seedsFromSearches,
  seedsFromPlaylists,
  seedsFromLikes,
  seedsFromHistory,
  mergeTasteSeeds,
  SEED_WEIGHTS,
} from './taste-seeds.mjs';

test('normSeed: регистр, диакритика и пунктуация не плодят дубли', () => {
  assert.equal(normSeed('ZANY'), 'zany');
  assert.equal(normSeed('  Beyoncé '), 'beyonce');
  assert.equal(normSeed('ZODIVK, YXUNGXROTICA & MC KRAKEN'), 'zodivk yxungxrotica mc kraken');
});

test('seedsFromSearches: вес поиска выше истории, короткое и длинное отсекается', () => {
  const got = seedsFromSearches(['zany', 'a', '  hardtekk  ', 'x'.repeat(90)]);
  assert.deepEqual(got.map((x) => x.name), ['zany', 'hardtekk']);
  assert.ok(got.every((x) => x.w === SEED_WEIGHTS.search && x.source === 'search'));
});

test('seedsFromSearches: не массив — пусто, а не падение', () => {
  assert.deepEqual(seedsFromSearches(null), []);
  assert.deepEqual(seedsFromSearches('zany'), []);
});

test('seedsFromPlaylists: артисты треков всех плейлистов', () => {
  const got = seedsFromPlaylists([
    { tracks: [{ artist: 'Radera' }, { artist: '' }, { title: 'без артиста' }] },
    { tracks: [{ artist: 'N9PXLUS' }] },
    null,
  ]);
  assert.deepEqual(got.map((x) => x.name), ['Radera', 'N9PXLUS']);
  assert.ok(got.every((x) => x.w === SEED_WEIGHTS.playlist && x.source === 'playlist'));
});

test('seedsFromLikes: только лайки, старт и скип мимо', () => {
  const got = seedsFromLikes([
    { type: 'like', artist: 'ZANY' },
    { type: 'start', artist: 'Nope' },
    { kind: 'like', artist: 'CASAP' },
    { type: 'skip', artist: 'Nope2' },
  ]);
  assert.deepEqual(got.map((x) => x.name), ['ZANY', 'CASAP']);
});

test('seedsFromHistory: вес берётся из rank.mjs, отрицательный не проходит', () => {
  const got = seedsFromHistory(
    [{ artist: 'A' }, { artist: 'B' }, { artist: 'C' }],
    (ev) => (ev.artist === 'A' ? 2 : ev.artist === 'B' ? -1 : 0),
  );
  assert.deepEqual(got.map((x) => [x.name, x.w]), [['A', 2]]);
});

test('seedsFromHistory: без weightFn работает на базовом весе', () => {
  const got = seedsFromHistory([{ artist: 'A' }]);
  assert.equal(got.length, 1);
  assert.equal(got[0].w, SEED_WEIGHTS.history);
});

test('mergeTasteSeeds: одинаковый артист из разных сигналов — одна затравка с суммой', () => {
  const got = mergeTasteSeeds([
    ...seedsFromSearches(['ZANY']),
    ...seedsFromHistory([{ artist: 'Zany' }], () => 2),
    ...seedsFromLikes([{ type: 'like', artist: 'zany' }]),
  ]);
  assert.equal(got.length, 1);
  assert.equal(got[0].w, SEED_WEIGHTS.search + 2 + SEED_WEIGHTS.like);
  assert.deepEqual(got[0].sources.sort(), ['history', 'like', 'search']);
});

test('mergeTasteSeeds: показываем полное написание, а не обрезанное', () => {
  const got = mergeTasteSeeds([
    { name: 'ZODIVK, YXUNGXROTICA & MC KRAKEN', w: 3, source: 'search' },
    { name: 'Zodivk Yxungxrotica Mc Kraken', w: 1, source: 'history' },
  ]);
  assert.equal(got.length, 1);
  assert.equal(got[0].name, 'ZODIVK, YXUNGXROTICA & MC KRAKEN');
  assert.equal(got[0].w, 4);
});

test('mergeTasteSeeds: сортировка по весу, при равенстве — по имени', () => {
  const got = mergeTasteSeeds([
    { name: 'b', w: 1, source: 'history' },
    { name: 'a', w: 1, source: 'history' },
    { name: 'c', w: 5, source: 'search' },
  ]);
  assert.deepEqual(got.map((x) => x.name), ['c', 'a', 'b']);
});

test('mergeTasteSeeds: уважает limit и отдаёт have из каталога', () => {
  const counts = new Map([['zany', 4]]);
  const got = mergeTasteSeeds(
    [{ name: 'ZANY', w: 3 }, { name: 'B', w: 2 }, { name: 'C', w: 1 }],
    { limit: 2, counts },
  );
  assert.equal(got.length, 2);
  assert.equal(got[0].have, 4);
  assert.equal(got[1].have, 0);
});

test('mergeTasteSeeds: пустые и нулевые веса не создают затравок', () => {
  const got = mergeTasteSeeds([{ name: '   ' }, { name: 'A', w: 0 }, null, { name: 'B', w: -3 }]);
  assert.deepEqual(got, []);
});
