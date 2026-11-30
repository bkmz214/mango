// Годы выпуска как мягкий сигнал: доли, множители, порог и нейтральность.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  decadeOfYear, decadeName, yearProfile, yearShares, catalogYearShares,
  yearMultiplier, yearMultipliers, yearBonus, topDecades,
  YEAR_MAX_BOOST, YEAR_BONUS_MAX, YEAR_MIN_WEIGHT, YEAR_DEAD_ZONE,
} from './year-signal.mjs';

test('decadeOfYear: десятилетие и мусор', () => {
  assert.equal(decadeOfYear(1995), 1990);
  assert.equal(decadeOfYear(2000), 2000);
  assert.equal(decadeOfYear(2024), 2020);
  assert.equal(decadeOfYear(0), 0);
  assert.equal(decadeOfYear(null), 0);
  assert.equal(decadeOfYear(1899), 0);
  assert.equal(decadeOfYear(2101), 0);
});

test('decadeName: подпись совпадает с полкой эр', () => {
  assert.equal(decadeName(1990), '90-е');
  assert.equal(decadeName(1980), '80-е');
  assert.equal(decadeName(2000), '2000-е');
  assert.equal(decadeName(2020), '2020-е');
  assert.equal(decadeName(0), '');
});

test('yearProfile: взвешивает события по десятилетиям', () => {
  const events = [
    { artist: 'A', title: 'a', type: 'like' },
    { artist: 'B', title: 'b', type: 'start' },
    { artist: 'C', title: 'c', type: 'like' },
  ];
  const yearOf = (ev) => ({ A: 1995, B: 1999, C: 2015 })[ev.artist];
  const p = yearProfile(events, (ev) => (ev.type === 'like' ? 2 : 1), yearOf);
  // A(лайк, 1995)=2 и B(start, 1999)=1 оба в девяностые; C(лайк, 2015)=2 в двадцатые.
  assert.equal(p.get(1990), 3);
  assert.equal(p.get(2010), 2);
});

test('yearProfile: трек без года не попадает в профиль', () => {
  const p = yearProfile([{ artist: 'X', title: 'x', type: 'like' }], () => 2, () => 0);
  assert.equal(p.size, 0);
});

test('yearShares: доли суммируются в единицу', () => {
  const s = yearShares(new Map([[1990, 3], [2010, 1]]));
  assert.equal(s.get(1990), 0.75);
  assert.equal(s.get(2010), 0.25);
});

test('catalogYearShares: треки без года не разбавляют доли', () => {
  // Иначе доля каждого десятилетия зависела бы от полноты бэкфилла,
  // и буст полз бы сам по мере добивания годов.
  const rows = [
    { release_year: 1990 }, { release_year: 1990 },
    { release_year: 2010 },
    { release_year: 0 }, { release_year: 0 }, { release_year: 0 },
  ];
  const s = catalogYearShares(rows);
  assert.equal(s.get(1990), 2 / 3);
  assert.equal(s.get(2010), 1 / 3);
});

test('yearMultiplier: дефицит поднимает, профицит не наказывает', () => {
  // Слушаю 60% девяностых, каталог даёт 10% — подъём.
  const m = yearMultiplier(0.6, 0.1);
  assert.ok(m > 1 && m <= YEAR_MAX_BOOST, 'ожидался подъём, пришло ' + m);
  // Слушаю 5%, каталог даёт 50% — не трогаем, не опускаем.
  assert.equal(yearMultiplier(0.05, 0.5), 1);
});

test('yearMultiplier: мёртвая зона не дёргает выдачу на шуме', () => {
  // Дефицит 1.04 — меньше YEAR_DEAD_ZONE, множитель 1.
  assert.equal(yearMultiplier(0.104, 0.1), 1);
  assert.ok(yearMultiplier(0.2, 0.1) > 1);
  assert.ok(YEAR_DEAD_ZONE > 1);
});

test('yearMultiplier: потолок не превышается никогда', () => {
  assert.equal(yearMultiplier(1, 0.001), YEAR_MAX_BOOST);
});

test('yearMultipliers: мало данных — пустая карта, волна не меняется', () => {
  const weak = new Map([[1990, YEAR_MIN_WEIGHT - 1]]);
  assert.equal(yearMultipliers(weak, new Map([[1990, 0.1]])).size, 0);
});

test('yearMultipliers: достаточно данных — множитель появляется', () => {
  const p = new Map([[1990, YEAR_MIN_WEIGHT], [2010, 2]]);
  const catalog = new Map([[1990, 0.05], [2010, 0.5]]);
  const m = yearMultipliers(p, catalog);
  assert.ok(m.has(1990), 'девяностые в дефиците — должны подняться');
  assert.ok(m.get(1990) > 1);
  assert.ok(!m.has(2010), 'двадцатые в профиците — не трогаем');
});

test('yearBonus: нулевой для множителя <= 1 и ограничен потолком', () => {
  assert.equal(yearBonus(1), 0);
  assert.equal(yearBonus(0.4), 0);
  assert.equal(yearBonus(YEAR_MAX_BOOST), YEAR_BONUS_MAX);
  assert.ok(yearBonus(YEAR_MAX_BOOST) <= 0.02, 'потолок 0.02: выше год начинает решать за вкус');
});

test('topDecades: пусто при малом сигнале, иначе по убыванию доли', () => {
  assert.deepEqual(topDecades(new Map([[1990, 5]])), []);
  const top = topDecades(new Map([[1990, 30], [2010, 10]]));
  assert.equal(top[0].decade, 1990);
  assert.equal(top[0].label, '90-е');
  assert.equal(top[1].label, '2010-е');
  assert.ok(top[0].share > top[1].share);
});

test('topDecades: ограничение по числу элементов', () => {
  const p = new Map([[1980, 10], [1990, 10], [2000, 10], [2010, 10]]);
  assert.equal(topDecades(p, 2).length, 2);
});
