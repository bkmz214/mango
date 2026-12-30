// Плитки жанров в мастере первого запуска.
//
// История: на чистой установке мастер показывал 16 захардкоженных жанров
// вместо 96 из seeds.txt, а на разреженном каталоге (183 трека после первого
// прохода) не показывал вообще ничего — порог minCount: 8 резал все теги, и
// включался k-means с метками по артистам.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openCatalog, setVector, upsertTrack } from './catalog.mjs';
import { buildStyleTiles } from './onboarding.mjs';
import { readSeedQueries, seedTags } from './first-run-seed.mjs';
import { ALWAYS_TILE_TAGS } from './genre-styles.mjs';

const VEC = Float32Array.from([1, 0.2, 0.1, 0.05]);

function tempDb(t) {
  const dir = mkdtempSync(join(tmpdir(), 'tiles-'));
  const db = openCatalog(join(dir, 'catalog.db'));
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return db;
}

// Счётчик сквозной: пара «артист + название» — ключ дедупликации, и при
// повторном add() с теми же именами трек не добавится, а обновится.
let seq = 0;
function add(db, tag, n, prefix = 'A') {
  for (let i = 0; i < n; i += 1) {
    seq += 1;
    const { id } = upsertTrack(db, {
      artist: `${prefix}${seq}`,
      title: `T${seq}`,
      tag,
      cover_url: `http://cover/${tag}/${seq}.jpg`,
    });
    setVector(db, id, Array.from(VEC), 'test');
  }
}

test('seedTags: все теги, а не первые 40', () => {
  const tags = seedTags();
  const first = readSeedQueries({ limit: 40 });
  assert.ok(tags.length > first.length, `seedTags ${tags.length} должен быть больше ${first.length}`);
  assert.ok(tags.length >= 90, `ожидалось ~96 тегов, получено ${tags.length}`);
  assert.ok(tags.includes('hardtekk'));
  assert.ok(tags.every((t) => !t.startsWith('#')));
});

test('холодный старт: плитки берутся из seeds.txt, а не из константы на 16', (t) => {
  const db = tempDb(t);
  const tiles = buildStyleTiles(db, { minCount: 8, limit: 60 });
  assert.ok(tiles.length > 16, `на холодном старте ${tiles.length} плиток, а было 16`);
  assert.ok(tiles.length <= 60, 'лимит соблюдается');
  // Широкие жанры остаются первыми: на полном каталоге экран не меняется.
  assert.equal(tiles[0].tag, 'hip hop');
  assert.equal(tiles[0].count, 0);
  // А ниша из seeds.txt теперь тоже здесь, и с русской подписью.
  const hard = tiles.find((x) => x.tag === 'hardtekk');
  assert.ok(hard, 'хардтек из seeds.txt должен попасть в мастер');
  assert.equal(hard.label, 'Хардтек');
  const phonk = tiles.find((x) => x.tag === 'phonk');
  assert.ok(phonk, 'фонк должен быть в списке');
  assert.equal(phonk.label, 'Фонк');
});

test('разреженный каталог: плитки не пропадают после первого прохода засева', (t) => {
  const db = tempDb(t);
  const tags = seedTags();
  // 183 трека на 96 тегов — ровно состояние «первый проход закончился».
  for (let i = 0; i < 183; i += 1) add(db, tags[i % tags.length], 1, 'S');
  const tiles = buildStyleTiles(db, { minCount: 8, limit: 60 });
  assert.ok(tiles.length >= 8, `плиток ${tiles.length}: мастер снова уйдёт в k-means`);
  // Широкие жанры (поп, рок, джаз…) показываются и с одним треком — их
  // добирает онлайн-радио; нишевые одиночки по-прежнему отсекаются порогом.
  assert.ok(tiles.every((x) => x.count >= 2 || ALWAYS_TILE_TAGS.has(x.tag)), 'порог всё-таки режет одиночек');
  assert.ok(tiles.every((x) => x.kind === 'style' && x.tag), 'плитки — жанры, а не кластеры');
  assert.ok(tiles.every((x) => !/^[AS]S/.test(x.label)), 'подпись — жанр, а не имя артиста');
});

test('полный каталог: штатный порог minCount соблюдается', (t) => {
  const db = tempDb(t);
  add(db, 'phonk', 400, 'P');
  add(db, 'ambient', 1, 'Q');
  const tiles = buildStyleTiles(db, { minCount: 8, limit: 60 });
  const tags = tiles.map((x) => x.tag);
  assert.ok(tags.includes('phonk'));
  assert.ok(!tags.includes('ambient'), 'тег с одним треком не должен становиться плиткой');
});

test('minCount: 1 уважается — resolveChoiceTags ищет по всем тегам', (t) => {
  const db = tempDb(t);
  add(db, 'drift phonk', 1, 'D');
  const tiles = buildStyleTiles(db, { minCount: 1, limit: 999 });
  assert.equal(tiles.length, 1);
  assert.equal(tiles[0].tag, 'drift phonk');
});

test('пустая база и пустой тег не ломают сборку плиток', (t) => {
  const db = tempDb(t);
  const { id } = upsertTrack(db, { artist: 'Без тега', title: 'x', tag: null });
  setVector(db, id, Array.from(VEC), 'test');
  const tiles = buildStyleTiles(db, { minCount: 8, limit: 60 });
  assert.ok(Array.isArray(tiles));
  assert.equal(tiles.filter((x) => x.tag).length, 0);
});
