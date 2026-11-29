import { test } from 'node:test';
import assert from 'node:assert/strict';
import { affinityMap, artistKeyOf, affinityCoverage, AFFINITY_BOOST } from './artist-affinity.mjs';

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
  assert.ok(AFFINITY_BOOST > 0 && AFFINITY_BOOST < 0.05);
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
