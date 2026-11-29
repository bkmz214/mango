// Год выпуска: разбор без сети + бэкфилл на временной базе.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openCatalog, upsertTrack } from './catalog.mjs';
import {
  yearFromAlbum, yearFromDate, decadeOf, decadeLabel, eraStationList,
  itunesIdOf, deezerIdOf, deezerYear, itunesYears, deezerSearchYear, backfill, yearCoverage,
  ERA_STATION_MIN,
} from './release-year.mjs';

test('yearFromAlbum: явные маркеры года', () => {
  assert.equal(yearFromAlbum('Greatest Hits (1987)'), 1987);
  assert.equal(yearFromAlbum('Album [1995]'), 1995);
  assert.equal(yearFromAlbum('Nevermind - 1991'), 1991);
  assert.equal(yearFromAlbum('In Utero 1993 Remaster'), 1993);
  assert.equal(yearFromAlbum('2003 Remastered Edition'), 2003);
});

test('yearFromAlbum: номер части — не год', () => {
  assert.equal(yearFromAlbum('Blade Runner 2049'), 0);
  assert.equal(yearFromAlbum('Formula'), 0);
  assert.equal(yearFromAlbum(''), 0);
  assert.equal(yearFromAlbum(null), 0);
  // 1899 и 2100+ отбрасываются: это не год выпуска музыки.
  assert.equal(yearFromAlbum('Recorded 1899'), 0);
});

test('yearFromDate: ISO и мусор', () => {
  assert.equal(yearFromDate('2001-03-12'), 2001);
  assert.equal(yearFromDate('1995'), 1995);
  assert.equal(yearFromDate(''), 0);
  assert.equal(yearFromDate('не дата'), 0);
});

test('decadeOf / decadeLabel', () => {
  assert.equal(decadeOf(1995), 1990);
  assert.equal(decadeOf(2000), 2000);
  assert.equal(decadeOf(0), 0);
  assert.equal(decadeLabel(1990), '90-е');
  assert.equal(decadeLabel(1980), '80-е');
  assert.equal(decadeLabel(2000), '2000-е');
  assert.equal(decadeLabel(2010), '2010-е');
});

test('eraStationList: порог и подписи', () => {
  const counts = new Map([[1990, { n: 120, cover: 'c1' }], [2000, { n: ERA_STATION_MIN - 1 }], [2010, { n: 50 }]]);
  const list = eraStationList(counts);
  assert.deepEqual(list.map((s) => s.id), ['era:1990', 'era:2010']);
  const first = list[0];
  assert.equal(first.kind, 'era');
  assert.equal(first.name, '90-е');
  assert.equal(first.yearFrom, 1990);
  assert.equal(first.yearTo, 1999);
  assert.equal(first.cover, 'c1');
  assert.equal(list[1].name, '2010-е');
});

test('id источников: it: и настоящий deezer', () => {
  assert.equal(itunesIdOf('it:12345'), '12345');
  assert.equal(itunesIdOf('2347016595'), '');
  assert.equal(itunesIdOf(null), '');
  assert.equal(deezerIdOf('2347016595'), '2347016595');
  assert.equal(deezerIdOf('it:12345'), '');
});

test('deezerYear: берёт release_date альбома, ошибку глотает', async () => {
  const fake = async () => ({ album: { release_date: '2001-03-12' } });
  assert.equal(await deezerYear('1', fake), 2001);
  const broken = async () => ({ error: 'no data' });
  assert.equal(await deezerYear('1', broken), 0);
});

test('itunesYears: пачка id одним запросом и разбор releaseDate', async () => {
  const seen = [];
  const fake = async (url) => {
    seen.push(url);
    return { results: [{ trackId: 11, releaseDate: '1997-05-01T07:00:00Z' }, { trackId: 12, releaseDate: '2004-01-01T08:00:00Z' }] };
  };
  const got = await itunesYears(['11', '12', '11'], fake);
  assert.equal(seen.length, 1, 'должен быть один запрос на пачку');
  assert.match(seen[0], /id=11,12/);
  assert.equal(got.get('11'), 1997);
  assert.equal(got.get('12'), 2004);
});

test('deezerSearchYear: сверяет артиста и название, кэширует альбом', async () => {
  const urls = [];
  const fake = async (url) => {
    urls.push(url);
    if (url.includes('/search?')) {
      return { data: [
        // Первый результат — одноимённый трек чужого артиста: его брать нельзя.
        { title: 'Big Beat', artist: { name: 'Some Cover Band' }, album: { id: 111 } },
        { title: 'Big Beat', artist: { name: 'Goon' }, album: { id: 222 } },
      ] };
    }
    if (url.endsWith('/album/222')) return { release_date: '1997-04-01' };
    if (url.endsWith('/album/111')) return { release_date: '2015-01-01' };
    return {};
  };
  const albumYears = new Map();
  const y = await deezerSearchYear('Goon', 'Big Beat', { albumYears, fetchJsonImpl: fake });
  assert.equal(y, 1997);
  assert.ok(!urls.some((u) => u.endsWith('/album/111')), 'чужой артист не должен запрашиваться');
  // Второй вызов того же альбома — без сетевого запроса.
  const before = urls.length;
  assert.equal(await deezerSearchYear('Goon', 'Big Beat', { albumYears, fetchJsonImpl: fake }), 1997);
  assert.equal(urls.length, before + 1, 'альбом должен браться из кэша');
});

test('deezerSearchYear: чужое название не даёт год', async () => {
  const fake = async () => ({ data: [{ title: 'Совсем другое', artist: { name: 'Goon' }, album: { id: 1 } }] });
  assert.equal(await deezerSearchYear('Goon', 'Big Beat', { albumYears: new Map(), fetchJsonImpl: fake }), 0);
});

test('backfill: проход по альбомам пишет только пустые годы', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rel-'));
  const db = openCatalog(join(dir, 'catalog.db'));
  try {
    const a = upsertTrack(db, { artist: 'A', title: 'a', album: 'Hits (1987)' }).id;
    const b = upsertTrack(db, { artist: 'B', title: 'b', album: 'Formula' }).id;
    const c = upsertTrack(db, { artist: 'C', title: 'c', album: 'X (1999)', release_year: 2001 }).id;
    const stats = await backfill(db, { album: true, deezer: false, itunes: false });
    assert.equal(stats.album, 1);
    const rows = db.prepare('SELECT id, release_year FROM tracks ORDER BY id').all();
    assert.equal(rows[0].release_year, 1987);
    assert.equal(rows[1].release_year, 0);
    // Уже известный год проход не перезаписывает.
    assert.equal(rows[2].release_year, 2001);
    assert.ok(a && b && c);
    const cov = yearCoverage(db);
    assert.equal(cov.withYear, 2);
    assert.equal(cov.total, 3);
  } finally {
    db.close?.();
    rmSync(dir, { recursive: true, force: true });
  }
});
