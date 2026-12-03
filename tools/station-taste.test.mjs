import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { eventsForGenres, trackKey } from './station-taste.mjs';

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
  { artist: 'Yelawolf', title: 'Till It\'s Gone', genre: 'Hip-Hop/Rap' },
  { artist: 'Nobody', title: 'Unknown', genre: '' },
]);

test('eventsForGenres: находит события по жанру', () => {
  // Главный тест: до починки SELECT не брал genre, и здесь всегда было [].
  const events = [
    { artist: 'S3RL', title: 'Pretty Rave Girl' },
    { artist: 'Aphex Twin', title: 'Xtal' },
    { artist: 'Yelawolf', title: 'Till It\'s Gone' },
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

test('eventsForGenres: подстрока работает в обе стороны', () => {
  const events = [{ artist: 'Yelawolf', title: 'Till It\'s Gone' }];
  // Станция «Hip-Hop» должна находить трек с жанром 'Hip-Hop/Rap'.
  assert.equal(eventsForGenres(catalog, events, ['Hip-Hop']).length, 1);
  // И наоборот: 'Hip-Hop/Rap' находит станцию с жанром 'Hip-Hop'.
  assert.equal(eventsForGenres(catalog, events, ['hip-hop/rap']).length, 1);
});

test('eventsForGenres: регистр не важен', () => {
  const events = [{ artist: 'S3RL', title: 'Pretty Rave Girl' }];
  assert.equal(eventsForGenres(catalog, events, ['HARDCORE']).length, 1);
});

test('eventsForGenres: трек не из жанра не попадает', () => {
  const events = [{ artist: 'Aphex Twin', title: 'Xtal' }];
  assert.equal(eventsForGenres(catalog, events, ['Hardcore']).length, 0);
});

test('eventsForGenres: трек с пустым жанром не попадает никуда', () => {
  const events = [{ artist: 'Nobody', title: 'Unknown' }];
  assert.equal(eventsForGenres(catalog, events, ['Hardcore']).length, 0);
  assert.equal(eventsForGenres(catalog, events, ['']).length, 0);
});

test('eventsForGenres: пустые аргументы не роняют', () => {
  assert.deepEqual(eventsForGenres(null, [{ artist: 'A', title: 'B' }], ['Hardcore']), []);
  assert.deepEqual(eventsForGenres(catalog, [], ['Hardcore']), []);
  assert.deepEqual(eventsForGenres(catalog, [{ artist: 'S3RL', title: 'Pretty Rave Girl' }], []), []);
  assert.deepEqual(eventsForGenres(catalog, [{ artist: 'S3RL', title: 'Pretty Rave Girl' }], null), []);
});

test('eventsForGenres: жанр строкой, а не массивом', () => {
  const events = [{ artist: 'S3RL', title: 'Pretty Rave Girl' }];
  assert.equal(eventsForGenres(catalog, events, 'Hardcore').length, 1);
});

test('eventsForGenres: сохраняет порядок событий', () => {
  const events = [
    { artist: 'N-Vitral', title: 'Hyper' },
    { artist: 'S3RL', title: 'Pretty Rave Girl' },
  ];
  const got = eventsForGenres(catalog, events, ['Hardcore']);
  assert.deepEqual(got.map((e) => e.artist), ['N-Vitral', 'S3RL']);
});

test('trackKey: регистр и лишние пробелы не мешают', () => {
  assert.equal(trackKey('S3RL', 'Pretty  Rave Girl'), trackKey('s3rl', 'pretty rave girl'));
  assert.equal(trackKey(null, undefined), '|');
});
