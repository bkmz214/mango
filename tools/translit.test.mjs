import { test } from 'node:test';
import assert from 'node:assert/strict';
import { translitRu, sameName, artistMatches } from './grow-sources.mjs';

test('translitRu: кириллица в латиницу', () => {
  assert.equal(translitRu('Дора'), 'dora');
  assert.equal(translitRu('Кино'), 'kino');
  assert.equal(translitRu('МАЯК'), 'mayak');
  assert.equal(translitRu('Щербаков'), 'scherbakov');
  assert.equal(translitRu(''), '');
  assert.equal(translitRu(null), '');
});

test('translitRu: латиница проходит насквозь', () => {
  assert.equal(translitRu('Dora'), 'dora');
  assert.equal(translitRu('Toxi$ & Dora'), 'toxi dora');
});

test('sameName: «Дора» и «Dora» — один артист', () => {
  assert.equal(sameName('Дора', 'Dora'), true);
  assert.equal(sameName('Кино', 'Kino'), true);
  assert.equal(sameName('МАЯК X', 'Mayak X'), true);
});

test('sameName: разные артисты в разных алфавитах не склеиваются', () => {
  assert.equal(sameName('Дора', 'Kino'), false);
  assert.equal(sameName('Молчат Дома', 'Dora'), false);
});

test('sameName: латиница как раньше', () => {
  assert.equal(sameName('CASAP', 'casap'), true);
  assert.equal(sameName('CASAP', 'CASAP & Someone'), true);
  assert.equal(sameName('CASAP', 'Ken Hudnall'), false);
});

test('sameName: слишком короткие имена не совпадают', () => {
  assert.equal(sameName('a', 'A'), false);
  assert.equal(sameName('', 'Кино'), false);
});

test('artistMatches: транслит работает через обёртку', () => {
  assert.equal(artistMatches('Дора', 'Dora'), true);
  assert.equal(artistMatches('Кино', 'Kino'), true);
  assert.equal(artistMatches('Кино', 'Molchat Doma'), false);
});
