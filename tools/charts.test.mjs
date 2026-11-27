import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COUNTRIES, normalizeCountry, countryName, bigArtwork, parseChart, chartUrl } from './charts.mjs';

test('COUNTRIES: без дублей, коды в нижнем регистре и по два символа', () => {
  const codes = COUNTRIES.map((c) => c.code);
  assert.equal(new Set(codes).size, codes.length, 'дубли кодов');
  for (const c of COUNTRIES) {
    assert.match(c.code, /^[a-z]{2}$/, 'код страны: ' + c.code);
    assert.ok(c.name && c.name.length > 1, 'имя страны: ' + c.code);
  }
  assert.ok(COUNTRIES.length >= 30, 'стран должно быть много: ' + COUNTRIES.length);
});

test('normalizeCountry: мусор и пустое дают us', () => {
  assert.equal(normalizeCountry('ru'), 'ru');
  assert.equal(normalizeCountry(' RU '), 'ru');
  assert.equal(normalizeCountry('zz'), 'us');
  assert.equal(normalizeCountry(''), 'us');
  assert.equal(normalizeCountry(null), 'us');
});

test('countryName: известная страна по имени, незнакомая — США', () => {
  assert.equal(countryName('ru'), 'Россия');
  assert.equal(countryName('jp'), 'Япония');
  assert.equal(countryName('zz'), 'США');
});

test('bigArtwork: 100x100 меняется на 600x600, остальное не трогается', () => {
  assert.equal(
    bigArtwork('https://is1.mzstatic.com/image/thumb/a/b/c.jpg/100x100bb.jpg'),
    'https://is1.mzstatic.com/image/thumb/a/b/c.jpg/600x600bb.jpg',
  );
  assert.equal(bigArtwork(''), '');
  assert.equal(bigArtwork(null), '');
  // уже большой размер остаётся как есть
  assert.equal(
    bigArtwork('https://x/y.jpg/600x600bb.jpg'),
    'https://x/y.jpg/600x600bb.jpg',
  );
});

test('parseChart: нормальный фид разбирается в элементы', () => {
  const payload = {
    feed: {
      results: [
        {
          id: '1', name: 'Song A', artistName: 'Artist A',
          artworkUrl100: 'https://x/a.jpg/100x100bb.jpg',
          genres: [{ name: 'Pop' }], url: 'https://music.apple.com/a',
        },
        {
          id: '2', name: 'Song B', artistName: 'Artist B',
          artworkUrl100: 'https://x/b.jpg/100x100bb.jpg',
          genres: [], url: 'https://music.apple.com/b',
        },
      ],
    },
  };
  const items = parseChart(payload);
  assert.equal(items.length, 2);
  assert.equal(items[0].id, 'chart:1');
  assert.equal(items[0].artist, 'Artist A');
  assert.equal(items[0].title, 'Song A');
  assert.equal(items[0].genre, 'Pop');
  assert.equal(items[0].rank, 1);
  assert.equal(items[1].rank, 2);
  assert.equal(items[0].cover, 'https://x/a.jpg/600x600bb.jpg');
  assert.equal(items[1].genre, '', 'пустые жанры не ломают разбор');
});

test('parseChart: мусор вместо фида даёт пустой массив', () => {
  assert.deepEqual(parseChart(null), []);
  assert.deepEqual(parseChart({}), []);
  assert.deepEqual(parseChart({ feed: {} }), []);
  assert.deepEqual(parseChart({ feed: { results: 'не массив' } }), []);
  assert.deepEqual(parseChart('<html>502</html>'), []);
});

test('parseChart: записи без названия или артиста отбрасываются', () => {
  const items = parseChart({
    feed: { results: [{ id: '1', name: 'X' }, { id: '2', artistName: 'Y' }, { id: '3', name: 'Z', artistName: 'W' }] },
  });
  assert.equal(items.length, 1);
  assert.equal(items[0].id, 'chart:3');
});

test('parseChart: дубли схлопываются, ранги идут подряд', () => {
  const items = parseChart({
    feed: {
      results: [
        { id: '1', name: 'Same', artistName: 'A' },
        { id: '2', name: 'Same', artistName: 'A' },
        { id: '3', name: 'Other', artistName: 'B' },
      ],
    },
  });
  assert.equal(items.length, 2, 'дубль artist+title убран');
  assert.deepEqual(items.map((x) => x.rank), [1, 2]);
});

test('parseChart: без id элемент получает составной ключ', () => {
  const items = parseChart({ feed: { results: [{ name: 'N', artistName: 'A' }] } });
  assert.equal(items[0].id, 'chart:a|n');
});

test('chartUrl: страна нормализуется, limit зажимается в 1..100', () => {
  assert.match(chartUrl('ru', 50), /\/ru\/music\/most-played\/50\/songs\.json$/);
  assert.match(chartUrl('zz', 50), /\/us\/music\/most-played\/50\/songs\.json$/, 'незнакомая страна -> us');
  assert.match(chartUrl('ru', 0), /\/1\/songs\.json$/, 'ноль зажимается в 1');
  assert.match(chartUrl('ru', 500), /\/100\/songs\.json$/, 'больше 100 Apple не отдаёт');
  assert.match(chartUrl('ru', 'abc'), /\/50\/songs\.json$/, 'мусор -> дефолт 50');
});
