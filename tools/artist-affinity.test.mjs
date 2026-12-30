import { test } from 'node:test';
import assert from 'node:assert/strict';
import { affinityMap, artistKeyOf, artistGroupKey, affinityCoverage, affinitySeeds, graphReserve, AFFINITY_BOOST } from './artist-affinity.mjs';

/** Маленький граф в том же виде, что data/artist-graph.json. */
const graph = (edges) => {
  const nodes = {};
  const ensure = (k, name) => (nodes[k] ||= { name, deezerId: null, related: {} });
  for (const [from, fromName, to, toName] of edges) {
    ensure(from, fromName);
    ensure(to, toName);
    nodes[from].related[to] = { name: toName, deezerId: null, source: 'deezer' };
  }
  return { nodes };
};

test('artistKeyOf: нормализует регистр и пунктуацию', () => {
  assert.equal(artistKeyOf('Massive Attack'), artistKeyOf('massive  attack'));
  assert.equal(artistKeyOf(''), '');
  assert.equal(artistKeyOf(null), '');
});

test('artistGroupKey: feat./&/,///+ дают одну группу', () => {
  const key = artistGroupKey('A');
  for (const name of ['A & B', 'A feat. B', 'A feat.B', 'A ft. B', 'A, B', 'A; B', 'A / B', 'A + B', 'A x B', 'A with B', 'a']) {
    assert.equal(artistGroupKey(name), key, name);
  }
  assert.notEqual(artistGroupKey('AC/DC'), artistGroupKey('AC'));
  assert.notEqual(artistGroupKey('R&B'), artistGroupKey('R'));
  assert.equal(artistGroupKey(''), '');
  assert.equal(artistGroupKey(null), '');
});

test('affinityMap: соседи любимых артистов попадают в карту', () => {
  const g = graph([
    ['portishead', 'Portishead', 'massive attack', 'Massive Attack'],
    ['portishead', 'Portishead', 'tricky', 'Tricky'],
  ]);
  const m = affinityMap(g, ['Portishead']);
  assert.ok(m.has('massive attack'));
  assert.ok(m.has('tricky'));
  assert.equal(m.size, 2);
});

test('affinityMap: сам любимый артист не поднимается', () => {
  const g = graph([['portishead', 'Portishead', 'massive attack', 'Massive Attack']]);
  const m = affinityMap(g, ['Portishead']);
  assert.ok(!m.has('portishead'));
});

test('affinityMap: сосед двух любимых весит больше соседа одного', () => {
  const g = graph([
    ['portishead', 'Portishead', 'massive attack', 'Massive Attack'],
    ['tricky', 'Tricky', 'massive attack', 'Massive Attack'],
    ['portishead', 'Portishead', 'sneaker pimps', 'Sneaker Pimps'],
  ]);
  const m = affinityMap(g, ['Portishead', 'Tricky']);
  // massive attack назвали двое из двух, sneaker pimps — один из двух.
  assert.equal(m.get('massive attack'), 1);
  assert.equal(m.get('sneaker pimps'), 0.5);
});

test('affinityMap: веса всегда в 0..1 и потолок буста не превышен', () => {
  const g = graph([
    ['a', 'A', 'x', 'X'],
    ['b', 'B', 'x', 'X'],
    ['c', 'C', 'x', 'X'],
  ]);
  const m = affinityMap(g, ['A', 'B', 'C']);
  for (const v of m.values()) assert.ok(v > 0 && v <= 1);
  // 0.05 — документированный потолок (дока №8): выше граф перебивает вкус.
  assert.ok(AFFINITY_BOOST > 0 && AFFINITY_BOOST <= 0.05);
});

test('affinityMap: артиста нет в графе — пустая карта, а не падение', () => {
  const g = graph([['a', 'A', 'x', 'X']]);
  assert.equal(affinityMap(g, ['Неизвестный']).size, 0);
  assert.equal(affinityMap(g, []).size, 0);
  assert.equal(affinityMap(null, ['A']).size, 0);
  assert.equal(affinityMap({}, ['A']).size, 0);
  assert.equal(affinityMap({ nodes: {} }, ['A']).size, 0);
});

test('affinityMap: битые рёбра не ломают карту', () => {
  const g = { nodes: { a: { name: 'A', related: { '': {}, b: {} } } } };
  const m = affinityMap(g, ['A']);
  assert.ok(!m.has(''));
  assert.ok(m.has('b'));
});

test('affinityCoverage: доля любимых артистов, у которых есть рёбра', () => {
  const g = graph([['a', 'A', 'x', 'X']]);
  assert.equal(affinityCoverage(g, ['A', 'B']), 0.5);
  assert.equal(affinityCoverage(g, ['B']), 0);
  assert.equal(affinityCoverage(g, []), 0);
});

// --- Квота по дефициту --------------------------------------------------------
// Фиксированное число было ошибкой: дыра в каталоге меняется вместе с вкусом
// и пополнением, и квота должна меняться вместе с ней.

test('graphReserve: дефицит 18 даёт потолок 4', () => {
  assert.equal(graphReserve(18), 4);
  assert.equal(graphReserve(20), 4);
  assert.equal(graphReserve(100), 4);
});

test('graphReserve: квота убывает вместе с дефицитом', () => {
  assert.equal(graphReserve(10), 2);
  assert.equal(graphReserve(6), 2);
  assert.equal(graphReserve(5), 1);
  assert.equal(graphReserve(1), 1);
});

test('graphReserve: дыры нет — квота ноль, а не минимум один', () => {
  // Иначе граф тратит слоты на артистов, которые уже в каталоге.
  assert.equal(graphReserve(0), 0);
  assert.equal(graphReserve(-5), 0);
  assert.equal(graphReserve(null), 0);
  assert.equal(graphReserve(NaN), 0);
});

test('graphReserve: параметры можно менять, мусор не ломает', () => {
  assert.equal(graphReserve(18, { cap: 2 }), 2);
  assert.equal(graphReserve(18, { per: 1 }), 4);
  assert.equal(graphReserve(3, { per: 1, cap: 2 }), 2);
  assert.equal(graphReserve(18, { cap: 0 }), 0);
  assert.equal(graphReserve(5, { per: 0 }), 1);
});

// --- Затравки из графа --------------------------------------------------------

test('affinitySeeds: отдаёт имена из рёбер, а не ключи', () => {
  const g = graph([['portishead', 'Portishead', 'massive attack', 'Massive Attack']]);
  const seeds = affinitySeeds(g, ['Portishead']);
  assert.equal(seeds.length, 1);
  // В графе ключ нормализован, а имя — как у Deezer: в каталог нужно имя.
  assert.equal(seeds[0].name, 'Massive Attack');
  assert.equal(seeds[0].source, 'graph');
});

test('affinitySeeds: сосед двух любимых весит больше соседа одного', () => {
  const g = graph([
    ['portishead', 'Portishead', 'massive attack', 'Massive Attack'],
    ['tricky', 'Tricky', 'massive attack', 'Massive Attack'],
    ['portishead', 'Portishead', 'sneaker pimps', 'Sneaker Pimps'],
  ]);
  const seeds = affinitySeeds(g, ['Portishead', 'Tricky']);
  const by = new Map(seeds.map((s) => [s.name, s.w]));
  assert.equal(by.get('Massive Attack'), 1);
  assert.equal(by.get('Sneaker Pimps'), 0.5);
});

test('affinitySeeds: любимый артист не попадает в свои же затравки', () => {
  const g = graph([
    ['portishead', 'Portishead', 'tricky', 'Tricky'],
    ['tricky', 'Tricky', 'portishead', 'Portishead'],
  ]);
  const seeds = affinitySeeds(g, ['Portishead']);
  assert.equal(seeds.some((s) => s.name === 'Portishead'), false);
});

test('affinitySeeds: пустой граф и пустой профиль — пустой список', () => {
  assert.deepEqual(affinitySeeds(null, ['A']), []);
  assert.deepEqual(affinitySeeds({ nodes: {} }, ['A']), []);
  assert.deepEqual(affinitySeeds(graph([['a', 'A', 'x', 'X']]), []), []);
});
