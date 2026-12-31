import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseLocalShare, localSlotPositions, pickLocalCandidates, mergeLocalInto,
  LOCAL_SHARE_MAX, LOCAL_SHARE_DEFAULT,
} from './wave-local.mjs';

// --- доля ----------------------------------------------------------------

test('parseLocalShare: пустое значение — это «не задано», а не ноль', () => {
  assert.equal(parseLocalShare(''), LOCAL_SHARE_DEFAULT);
  assert.equal(parseLocalShare(null), LOCAL_SHARE_DEFAULT);
  assert.equal(parseLocalShare(undefined), LOCAL_SHARE_DEFAULT);
  // Явный ноль выключает библиотеку — это осознанное действие.
  assert.equal(parseLocalShare('0'), 0);
  assert.equal(parseLocalShare(0), 0);
});

test('parseLocalShare: зажимает в 0..потолок', () => {
  assert.equal(parseLocalShare('5'), LOCAL_SHARE_MAX);
  assert.equal(parseLocalShare('-1'), 0);
  assert.equal(parseLocalShare('0.3'), 0.3);
  assert.equal(parseLocalShare('мусор', 0.4), 0.4);
});

// --- позиции -------------------------------------------------------------

test('localSlotPositions: первый слот не трогаем', () => {
  for (const n of [1, 2, 3, 5]) {
    const pos = localSlotPositions(12, n);
    assert.ok(!pos.includes(0), `при ${n} локальных нулевой слот должен остаться каталогу`);
  }
});

test('localSlotPositions: количество и уникальность', () => {
  const pos = localSlotPositions(20, 5);
  assert.equal(pos.length, 5);
  assert.equal(new Set(pos).size, 5, 'позиции не должны совпадать');
  assert.deepEqual(pos, pos.slice().sort((a, b) => a - b), 'возрастающие');
  for (const p of pos) assert.ok(p > 0 && p < 20);
});

test('localSlotPositions: короткая выдача не ломается', () => {
  assert.deepEqual(localSlotPositions(2, 5), [1]);
  assert.deepEqual(localSlotPositions(1, 3), []);
  assert.deepEqual(localSlotPositions(0, 3), []);
  assert.deepEqual(localSlotPositions(10, 0), []);
});

// --- отбор ---------------------------------------------------------------

const R = (key, artist) => ({ key, artist, sim: 0.5 });

test('pickLocalCandidates: не дублирует уже стоящее в волне', () => {
  const got = pickLocalCandidates([R('a|x', 'A'), R('b|y', 'B')], { count: 2, taken: new Set(['a|x']) });
  assert.deepEqual(got.map((x) => x.key), ['b|y']);
});

test('pickLocalCandidates: услышанное и дизлайкнутое не берём', () => {
  const rows = [R('a|1', 'A'), R('b|2', 'B'), R('c|3', 'C')];
  const got = pickLocalCandidates(rows, { count: 3, heard: new Set(['a|1']), bad: new Set(['b|2']) });
  assert.deepEqual(got.map((x) => x.key), ['c|3']);
});

test('pickLocalCandidates: не больше двух треков одного артиста', () => {
  const rows = [R('a|1', 'A'), R('a|2', 'A'), R('a|3', 'A'), R('b|4', 'B')];
  const got = pickLocalCandidates(rows, { count: 4, perArtist: 2 });
  assert.deepEqual(got.map((x) => x.key), ['a|1', 'a|2', 'b|4']);
});

test('pickLocalCandidates: коллаборация через запятую — это один артист', () => {
  // Правило то же, что у каталога: первый исполнитель до запятой. Это не идеал
  // (A & C и A feat. D тоже про A), но менять его здесь значило бы сделать
  // локальную выдачу строже каталоговой — и она бы отваливалась чаще без причины.
  const rows = [R('a|1', 'A, B'), R('a|2', 'A, C'), R('a|3', 'A, D')];
  const got = pickLocalCandidates(rows, { count: 3, perArtist: 1 });
  assert.equal(got.length, 1, 'все три начинаются с A');
});

test('pickLocalCandidates: artistOf подменяется вызывающим', () => {
  // Когда правило нужно другое, его задают снаружи, а не правят модуль.
  const rows = [R('a|1', 'A & C'), R('a|2', 'A feat. D')];
  const got = pickLocalCandidates(rows, {
    count: 2,
    perArtist: 1,
    artistOf: (r) => String(r.artist).split(/[,&]|feat./i)[0],
  });
  assert.equal(got.length, 1);
});

test('pickLocalCandidates: keyOf сверяет по artist|title, а не по id файла', () => {
  // Живой баг: у кандидата key — id файла в Navidrome, а taken и ?exclude=
  // собраны из artist|title. Без keyOf локальный трек приезжал второй раз
  // при каждой догрузке волны.
  const rows = [
    { key: 'qgwp08v6ogcl', artist: 'Natsajk', title: 'Зачем___' },
    { key: 'xtbqulasde5a', artist: 'SXLSH', title: 'panamera x hoodtrap' },
  ];
  const keyOf = (r) => (r.artist + '|' + r.title).toLowerCase();
  const taken = new Set(['natsajk|зачем___']);
  const got = pickLocalCandidates(rows, { count: 2, keyOf, taken });
  assert.deepEqual(got.map((x) => x.key), ['xtbqulasde5a']);

  const bad = new Set(['sxlsh|panamera x hoodtrap']);
  const got2 = pickLocalCandidates(rows, { count: 2, keyOf, bad });
  assert.deepEqual(got2.map((x) => x.key), ['qgwp08v6ogcl']);
});

test('pickLocalCandidates: без keyOf ключ остаётся id файла', () => {
  const rows = [{ key: 'abc123', artist: 'A', title: 'X' }];
  const got = pickLocalCandidates(rows, { count: 1, taken: new Set(['abc123']) });
  assert.deepEqual(got, []);
});
test('pickLocalCandidates: пустой запрос не падает', () => {
  assert.deepEqual(pickLocalCandidates(null, { count: 3 }), []);
  assert.deepEqual(pickLocalCandidates([], { count: 3 }), []);
  assert.deepEqual(pickLocalCandidates([R('a|1', 'A')], { count: 0 }), []);
});

// --- вставка -------------------------------------------------------------

test('mergeLocalInto: локальные встают в слоты, каталог сохраняется', () => {
  const list = Array.from({ length: 8 }, (_, i) => ({ id: 'cat' + i }));
  const picked = [R('l|1', 'L'), R('l|2', 'L2')];
  const { results, added } = mergeLocalInto(list, picked, (r) => ({ id: r.key }));
  assert.equal(added, 2);
  assert.equal(results.length, 8, 'длина не меняется');
  const locals = results.filter((x) => String(x.id).startsWith('l|'));
  assert.equal(locals.length, 2);
  // Каталог не потерялся: вытеснены ровно два элемента.
  const cats = results.filter((x) => String(x.id).startsWith('cat'));
  assert.equal(cats.length, 6);
});

test('mergeLocalInto: первый элемент остаётся каталоговым', () => {
  const list = Array.from({ length: 10 }, (_, i) => ({ id: 'cat' + i }));
  const picked = [R('l|1', 'L')];
  const { results } = mergeLocalInto(list, picked, (r) => ({ id: r.key }));
  assert.equal(results[0].id, 'cat0');
});

test('mergeLocalInto keeps the close opening without dropping available local slots', () => {
  const list = Array.from({ length: 8 }, (_, id) => ({ id }));
  const picks = ['local-a','local-b','local-c'].map(id => ({ id }));
  const { results, added } = mergeLocalInto(list, picks, null, 3);
  assert.deepEqual(results.slice(0,3), list.slice(0,3));
  assert.equal(added, 3);
  assert.equal(results.length, list.length);
  assert.equal(mergeLocalInto(list.slice(0,3), picks, null, 3).added, 0);
});

test('mergeLocalInto: пустые входы — пустой результат без падения', () => {
  assert.deepEqual(mergeLocalInto([], [R('a', 'A')], (r) => r).added, 0);
  assert.deepEqual(mergeLocalInto([{ id: 1 }], [], (r) => r).added, 0);
  const r = mergeLocalInto(null, null, (x) => x);
  assert.equal(r.added, 0);
  assert.deepEqual(r.results, []);
});

test('mergeLocalInto: protect сохраняет слоты сессии и исследования', () => {
  const protectedIdx = new Set([2, 5, 8]);
  const list = Array.from({ length: 12 }, (_, id) => ({
    id: 'cat' + id, arm: { bucket: protectedIdx.has(id) ? (id === 5 ? 'session' : 'explore') : 'core' },
  }));
  const picks = [R('l|1', 'L'), R('l|2', 'L2'), R('l|3', 'L3')];
  const { results, added } = mergeLocalInto(list, picks, (r) => ({ id: r.key }), 1, {
    protect: (item) => item.arm && item.arm.bucket !== 'core',
  });
  assert.equal(added, 3);
  assert.equal(results.length, 12);
  for (const i of protectedIdx) assert.equal(results[i].id, list[i].id, `слот ${i} защищён`);
  assert.equal(results[0].id, 'cat0');
  assert.equal(results.filter((x) => String(x.id).startsWith('l|')).length, 3);
});
