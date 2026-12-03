import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { eventsForGenres, catalogGenrePool, genreMatches, normalizeGenres, trackKey } from './station-taste.mjs';

/** Каталог в памяти: схема как у настоящего (нужны artist/title/genre). */
function makeDb(rows) {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE tracks (artist TEXT, title TEXT, genre TEXT)');
  const ins = db.prepare('INSERT INTO tracks (artist, title, genre) VALUES (?, ?, ?)');
  for (const r of rows) ins.run(r.artist || '', r.title || '', r.genre || '');
  return db;
}

const catalog = makeDb([
  { artist: 'S3RL', title: 'Pretty Rave Girl', genre: 'Hardcore' },
  { artist: 'N-Vitral', title: 'Hyper', genre: 'Hardcore' },
  { artist: 'Aphex Twin', title: 'Xtal', genre: 'Electronic' },
  { artist: 'Yelawolf', title: "Till It's Gone", genre: 'Hip-Hop/Rap' },
  { artist: 'Nobody', title: 'Unknown', genre: '' },
]);

// --- genreMatches ---------------------------------------------------------

test('genreMatches: точное совпадение без учёта регистра', () => {
  assert.equal(genreMatches('Hardcore', ['hardcore']), true);
  assert.equal(genreMatches('HARDCORE', ['hardcore']), true);
});

test('genreMatches: подстрока в обе стороны', () => {
  // Станция «Hip-Hop» должна находить трек с жанром 'Hip-Hop/Rap'.
  assert.equal(genreMatches('Hip-Hop/Rap', ['hip-hop']), true);
  // И наоборот: станция 'hip-hop/rap' находит трек с жанром 'Hip-Hop'.
  assert.equal(genreMatches('Hip-Hop', ['hip-hop/rap']), true);
});

test('genreMatches: пустой жанр не совпадает ни с чем', () => {
  assert.equal(genreMatches('', ['hardcore']), false);
  assert.equal(genreMatches(null, ['hardcore']), false);
  assert.equal(genreMatches('Electronic', ['hardcore']), false);
});

// --- normalizeGenres ------------------------------------------------------

test('normalizeGenres: строка, массив, мусор', () => {
  assert.deepEqual(normalizeGenres('Hardcore'), ['hardcore']);
  assert.deepEqual(normalizeGenres([' A ', 'B', '']), ['a', 'b']);
  assert.deepEqual(normalizeGenres(null), []);
  assert.deepEqual(normalizeGenres([]), []);
});

// --- catalogGenrePool -----------------------------------------------------

test('catalogGenrePool: считает треки жанра', () => {
  // Главный тест: до починки SELECT не брал genre и функция всегда давала 0.
  assert.equal(catalogGenrePool(catalog, ['Hardcore']), 2);
  assert.equal(catalogGenrePool(catalog, ['Electronic']), 1);
});

test('catalogGenrePool: несколько жанров суммируются', () => {
  assert.equal(catalogGenrePool(catalog, ['Hardcore', 'Electronic']), 3);
});

test('catalogGenrePool: подстрока работает', () => {
  assert.equal(catalogGenrePool(catalog, ['Hip-Hop']), 1);
});

test('catalogGenrePool: пустые аргументы дают 0, а не падение', () => {
  assert.equal(catalogGenrePool(null, ['Hardcore']), 0);
  assert.equal(catalogGenrePool(catalog, []), 0);
  assert.equal(catalogGenrePool(catalog, null), 0);
});

test('catalogGenrePool: трек с пустым жанром не считается', () => {
  assert.equal(catalogGenrePool(catalog, ['']), 0);
  const total = catalogGenrePool(catalog, ['Hardcore', 'Electronic', 'Hip-Hop/Rap']);
  assert.equal(total, 4, 'всего четыре трека с жанром');
});

test('catalogGenrePool: несуществующий жанр даёт 0', () => {
  assert.equal(catalogGenrePool(catalog, ['Ambient']), 0);
});

// --- eventsForGenres ------------------------------------------------------

test('eventsForGenres: находит события по жанру', () => {
  const events = [
    { artist: 'S3RL', title: 'Pretty Rave Girl' },
    { artist: 'Aphex Twin', title: 'Xtal' },
    { artist: 'Yelawolf', title: "Till It's Gone" },
  ];
  const got = eventsForGenres(catalog, events, ['Hardcore']);
  assert.equal(got.length, 1);
  assert.equal(got[0].artist, 'S3RL');
});

test('eventsForGenres: несколько жанров сразу', () => {
  const events = [
    { artist: 'S3RL', title: 'Pretty Rave Girl' },
    { artist: 'Aphex Twin', title: 'Xtal' },
  ];
  assert.equal(eventsForGenres(catalog, events, ['Hardcore', 'Electronic']).length, 2);
});

test('eventsForGenres: регистр не важен', () => {
  const events = [{ artist: 'S3RL', title: 'Pretty Rave Girl' }];
  assert.equal(eventsForGenres(catalog, events, ['HARDCORE']).length, 1);
});

test('eventsForGenres: трек не из жанра не попадает', () => {
  const events = [{ artist: 'Aphex Twin', title: 'Xtal' }];
  assert.equal(eventsForGenres(catalog, events, ['Hardcore']).length, 0);
});

test('eventsForGenres: пустые аргументы не роняют', () => {
  assert.deepEqual(eventsForGenres(null, [{ artist: 'A', title: 'B' }], ['Hardcore']), []);
  assert.deepEqual(eventsForGenres(catalog, [], ['Hardcore']), []);
  assert.deepEqual(eventsForGenres(catalog, [{ artist: 'S3RL', title: 'Pretty Rave Girl' }], []), []);
  assert.deepEqual(eventsForGenres(catalog, [{ artist: 'S3RL', title: 'Pretty Rave Girl' }], null), []);
});

test('eventsForGenres: сохраняет порядок событий', () => {
  const events = [
    { artist: 'N-Vitral', title: 'Hyper' },
    { artist: 'S3RL', title: 'Pretty Rave Girl' },
  ];
  const got = eventsForGenres(catalog, events, ['Hardcore']);
  assert.deepEqual(got.map((e) => e.artist), ['N-Vitral', 'S3RL']);
});

// --- trackKey -------------------------------------------------------------

test('trackKey: регистр и лишние пробелы не мешают', () => {
  assert.equal(trackKey('S3RL', 'Pretty  Rave Girl'), trackKey('s3rl', 'pretty rave girl'));
  assert.equal(trackKey(null, undefined), '|');
});
