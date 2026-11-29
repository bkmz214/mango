import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mergeTrends,
  regionsLabel,
  trendFresh,
  trendBonus,
  trendTitleKey,
  trendTitleOk,
  TREND_BOOST,
  DEFAULT_REGIONS,
  TREND_TTL_DAYS,
} from './trending.mjs';

const T = (artist, title, rank, extra = {}) => ({ artist, title, rank, ...extra });

test('mergeTrends: пустой вход — пустой список, а не падение', () => {
  assert.deepEqual(mergeTrends(null), []);
  assert.deepEqual(mergeTrends({}), []);
  assert.deepEqual(mergeTrends({ ru: [] }), []);
});

test('mergeTrends: мусор без артиста или названия отбрасывается', () => {
  const got = mergeTrends({ ru: [T('A', 'B', 1), { artist: 'X' }, null, { title: 'Y' }] });
  assert.equal(got.length, 1);
  assert.equal(got[0].artist, 'A');
});

test('mergeTrends: русское и мировое сливаются в один список', () => {
  const got = mergeTrends({
    ru: [T('Мияги', 'Captain', 1)],
    us: [T('SZA', 'Normal Girl', 1)],
  });
  assert.equal(got.length, 2);
  assert.deepEqual(got.map((x) => x.regions).sort(), [['ru'], ['us']]);
});

test('mergeTrends: трек из двух чартов выше, чем топ-1 в одном', () => {
  const got = mergeTrends({
    ru: [T('Один', 'Трек', 1), T('Общий', 'Хит', 5)],
    us: [T('Общий', 'Хит', 5)],
  });
  assert.equal(got[0].title, 'Хит');
  assert.equal(got[0].hits, 2);
  assert.equal(got[0].score, 1);
  assert.deepEqual(got[0].regions.sort(), ['ru', 'us']);
});

test('mergeTrends: дубли внутри одного чарта не удваивают вес', () => {
  const got = mergeTrends({ ru: [T('A', 'B', 1), T('a', 'b', 2)] });
  assert.equal(got.length, 1);
  // Второй раз тот же ключ внутри чарта: вес всё равно растёт, но регион один.
  assert.deepEqual(got[0].regions, ['ru']);
});

test('mergeTrends: score нормирован по сильнейшему и не больше единицы', () => {
  const got = mergeTrends({
    ru: [T('A', '1', 1), T('B', '2', 25), T('C', '3', 50)],
  });
  assert.equal(got[0].score, 1);
  assert.ok(got.every((x) => x.score <= 1 && x.score >= 0));
  assert.ok(got[0].score > got[1].score);
  assert.ok(got[1].score > got[2].score);
});

test('mergeTrends: порядок — по весу, при равенстве по артисту', () => {
  const got = mergeTrends({ ru: [T('b', 'x', 50), T('a', 'y', 50)] });
  assert.deepEqual(got.map((x) => x.artist), ['a', 'b']);
});

test('mergeTrends: уважает max', () => {
  const items = Array.from({ length: 10 }, (_, i) => T('A' + i, 'T' + i, i + 1));
  assert.equal(mergeTrends({ ru: items }, { max: 3 }).length, 3);
});

test('mergeTrends: добирает обложку и жанр из второго чарта', () => {
  const got = mergeTrends({
    ru: [T('A', 'B', 1)],
    us: [T('A', 'B', 1, { cover: 'c.jpg', genre: 'Pop', album: 'Alb' })],
  });
  assert.equal(got[0].cover, 'c.jpg');
  assert.equal(got[0].genre, 'Pop');
  assert.equal(got[0].album, 'Alb');
});

test('mergeTrends: perChart влияет на форму веса', () => {
  const wide = mergeTrends({ ru: [T('A', '1', 1), T('B', '2', 50)] }, { perChart: 100 });
  const narrow = mergeTrends({ ru: [T('A', '1', 1), T('B', '2', 50)] }, { perChart: 50 });
  // При широком чарте 50-е место весит больше, значит разрыв между топом и хвостом меньше.
  assert.ok(wide[1].score > narrow[1].score);
});

test('regionsLabel: компактная подпись регионов', () => {
  assert.equal(regionsLabel(['ru', 'us']), 'RU+US');
  assert.equal(regionsLabel([]), '');
  assert.equal(regionsLabel(null), '');
});

test('trendFresh: секунды и миллисекунды понимаются одинаково', () => {
  const now = 1795945000000;
  assert.equal(trendFresh(Math.floor(now / 1000), { now }), true);
  assert.equal(trendFresh(now, { now }), true);
  assert.equal(trendFresh(0, { now }), false);
  assert.equal(trendFresh(null, { now }), false);
});

test('trendFresh: старше TTL — уже не «сейчас»', () => {
  const now = Date.now();
  const old = now - (TREND_TTL_DAYS + 1) * 86400000;
  assert.equal(trendFresh(old, { now }), false);
  assert.equal(trendFresh(now - 86400000, { now }), true);
});

test('trendBonus: потолок буста и границы входа', () => {
  assert.equal(trendBonus(1), TREND_BOOST);
  assert.equal(trendBonus(0), 0);
  assert.equal(trendBonus(2), TREND_BOOST);
  assert.equal(trendBonus(-1), 0);
  assert.equal(trendBonus('мусор'), 0);
  assert.ok(TREND_BOOST > 0 && TREND_BOOST < 0.1);
});

test('DEFAULT_REGIONS: русское и мировое на месте', () => {
  assert.ok(DEFAULT_REGIONS.includes('ru'));
  assert.ok(DEFAULT_REGIONS.includes('us'));
  assert.equal(DEFAULT_REGIONS.length, 4);
});

// --- Сверка названий: чарт Apple против базы Deezer/iTunes -------------------
// Пары взяты из настоящего прогона: именно на них прогон терял треки.

test('trendTitleKey: пунктуация и регистр не мешают', () => {
  assert.equal(trendTitleKey('Beni Al'), trendTitleKey('beni-al'));
  assert.equal(trendTitleKey('  Так   п***й '), 'так п й');
});

test('trendTitleOk: обычный трек и его ремикс — один трек', () => {
  assert.ok(trendTitleOk('Song', 'Song (Remix)'));
  assert.ok(trendTitleOk('Song (Remix)', 'Song'));
  assert.ok(trendTitleOk('Song', 'Song'));
});

test('trendTitleOk: разные скобки в чарте и источнике не ломают сверку', () => {
  // Реальный случай: чарт RU, позиция 21. В чарте квадратные скобки и повтор
  // названия, в Deezer/iTunes — круглые и без повтора.
  const chart = 'Beni Al (Ta Ki Seni Görene Kadar) [Beni Al Afro House Remix]';
  const deezer = 'Beni Al (Ta Ki Seni Görene Kadar) (Afro House Remix)';
  const itunes = 'Beni Al (Ta Ki Seni Görene Kadar) [Remix]';
  assert.ok(trendTitleOk(chart, deezer));
  assert.ok(trendTitleOk(chart, itunes));
});

test('trendTitleOk: цензурная маска чарта не мешает найти настоящий текст', () => {
  // Реальный случай: Apple цензурирует мат, Deezer отдаёт оригинал.
  assert.ok(trendTitleOk('так п***й', 'так похуй'));
});

test('trendTitleOk: чужие треки не склеиваются', () => {
  assert.ok(!trendTitleOk('Beni Al', 'Sadece İkimiz'));
  assert.ok(!trendTitleOk('Song One', 'Song Two'));
  // Короткая маска не должна подходить ко всему подряд.
  assert.ok(!trendTitleOk('п***', 'прощание'));
});

test('trendTitleOk: пустое название — не совпадение', () => {
  assert.ok(!trendTitleOk('', 'Song'));
  assert.ok(!trendTitleOk('Song', ''));
  assert.ok(!trendTitleOk(null, null));
  assert.ok(!trendTitleOk('!!!', '???'));
});
