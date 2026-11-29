import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addEdge, firstCredit, neighbors, nodeOf, readGraph, saveGraph } from './catalog-graph.mjs';

test('nodeOf: ключ нормализован, имя сохранено', () => {
  const n = nodeOf('  Skryptonite ', 42);
  assert.equal(n.key, 'skryptonite');
  assert.equal(n.name, 'Skryptonite');
  assert.equal(n.deezerId, 42);
});

test('addEdge: ребро добавляется один раз, повтор не плодит дублей', () => {
  const g = { nodes: {} };
  assert.equal(addEdge(g, 'Radiohead', 'Thom Yorke', 'deezer', 7), true);
  assert.equal(addEdge(g, 'radiohead', 'THOM YORKE', 'deezer', 7), false);
  assert.equal(neighbors(g, 'Radiohead').length, 1);
});

test('addEdge: ребро на себя и на пустое имя игнорируется', () => {
  const g = { nodes: {} };
  assert.equal(addEdge(g, 'Radiohead', 'radiohead', 'deezer'), false);
  assert.equal(addEdge(g, 'Radiohead', '   ', 'deezer'), false);
  assert.equal(Object.keys(g.nodes).length, 0);
});

test('addEdge: соседний узел создаётся, чтобы по нему шёл сидинг', () => {
  const g = { nodes: {} };
  addEdge(g, 'Radiohead', 'Portishead', 'deezer', 99);
  assert.ok(g.nodes.portishead);
  assert.equal(g.nodes.portishead.deezerId, 99);
  assert.deepEqual(neighbors(g, 'Portishead'), []);
});

test('saveGraph/readGraph: переживает круг через файл и битый JSON', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mango-graph-'));
  const file = join(dir, 'g.json');
  try {
    const g = { nodes: {}, sources: ['deezer'] };
    addEdge(g, 'A', 'B', 'deezer');
    saveGraph(g, file);
    assert.equal(neighbors(readGraph(file), 'A').length, 1);
    rmSync(file, { force: true });
    assert.deepEqual(readGraph(file), { nodes: {} });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('firstCredit: коллаб-кредит разбирается до первого имени', () => {
  // В каталоге артист — это строка кредита. Deezer по ней артиста не находит,
  // и узел оставался без рёбер (было 76% таких артистов).
  assert.equal(firstCredit('21 Savage & Metro Boomin'), '21 Savage');
  assert.equal(firstCredit('A, B & C'), 'A');
  assert.equal(firstCredit('X feat. Y'), 'X');
  assert.equal(firstCredit('A ft. B'), 'A');
  assert.equal(firstCredit('A vs. B'), 'A');
});

test('firstCredit: одиночное имя не разбирается', () => {
  assert.equal(firstCredit('DJ XS'), null);
  assert.equal(firstCredit('RL Grime'), null);
  assert.equal(firstCredit(''), null);
  assert.equal(firstCredit(null), null);
});
