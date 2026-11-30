// Ротация бэкапов: разбор имён и план удаления.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isBackupName, isSidecarName, groupBackups, planPrune, pruneBackups, baseOfBackup, KEEP_DEFAULT } from './prune-backups.mjs';

test('isBackupName: узнаёт бэкапы, не путает с рабочей базой', () => {
  assert.equal(isBackupName('catalog.db.bak-before-clean'), true);
  assert.equal(isBackupName('catalog.db.bak-20261129-1302'), true);
  assert.equal(isBackupName('library-vectors.json.bak2-20261128'), true);
  assert.equal(isBackupName('catalog.db.bak'), true);
  assert.equal(isBackupName('catalog.db'), false);
  assert.equal(isBackupName('navidrome.db'), false);
  assert.equal(isBackupName('listen.json'), false);
});

test('isSidecarName: только журналы SQLite', () => {
  assert.equal(isSidecarName('catalog.db.bak-x-shm'), true);
  assert.equal(isSidecarName('catalog.db.bak-x-wal'), true);
  assert.equal(isSidecarName('catalog.db'), false);
});

test('groupBackups: побочные файлы прилипают к своему бэкапу', () => {
  const { groups, orphan } = groupBackups([
    'catalog.db',
    'catalog.db.bak-a',
    'catalog.db.bak-a-shm',
    'catalog.db.bak-a-wal',
    'catalog.db.bak-b',
    'catalog.db.bak-orphan-shm',
  ]);
  const a = groups.find((g) => g.name === 'catalog.db.bak-a');
  assert.deepEqual(a.files.sort(), ['catalog.db.bak-a', 'catalog.db.bak-a-shm', 'catalog.db.bak-a-wal']);
  // Рабочая база в группы не попадает никогда.
  assert.ok(!groups.some((g) => g.name === 'catalog.db'));
  assert.deepEqual(orphan, ['catalog.db.bak-orphan-shm']);
});

test('planPrune: держит N самых свежих, остальное в удаление', () => {
  const groups = [
    { name: 'catalog.db.bak-old', files: ['catalog.db.bak-old'], mtimeMs: 100 },
    { name: 'catalog.db.bak-new', files: ['catalog.db.bak-new'], mtimeMs: 300 },
    { name: 'catalog.db.bak-mid', files: ['catalog.db.bak-mid'], mtimeMs: 200 },
  ];
  const r = planPrune(groups, 2);
  assert.deepEqual(r.keep.map((g) => g.name), ['catalog.db.bak-new', 'catalog.db.bak-mid']);
  assert.deepEqual(r.remove.map((g) => g.name), ['catalog.db.bak-old']);
});

test('planPrune: квота на каждый файл отдельно, а не на всю папку', () => {
  // Живой риск: глобальная квота стирала единственный бэкап library-vectors.json,
  // потому что рядом лежат десять свежих бэкапов catalog.db. Это разные данные.
  const groups = [
    { name: 'catalog.db.bak-a', files: ['catalog.db.bak-a'], mtimeMs: 900 },
    { name: 'catalog.db.bak-b', files: ['catalog.db.bak-b'], mtimeMs: 800 },
    { name: 'catalog.db.bak-c', files: ['catalog.db.bak-c'], mtimeMs: 700 },
    { name: 'catalog.db.bak-d', files: ['catalog.db.bak-d'], mtimeMs: 600 },
    { name: 'library-vectors.json.bak-20260101', files: ['library-vectors.json.bak-20260101'], mtimeMs: 100 },
    { name: 'artist-graph.json.bak-20260101', files: ['artist-graph.json.bak-20260101'], mtimeMs: 50 },
  ];
  const r = planPrune(groups, 3);
  // Единственные бэкапы других файлов остаются, хотя они самые старые.
  const kept = r.keep.map((g) => g.name);
  assert.ok(kept.includes('library-vectors.json.bak-20260101'), 'единственный бэкап векторов нельзя терять');
  assert.ok(kept.includes('artist-graph.json.bak-20260101'), 'единственный бэкап графа нельзя терять');
  assert.deepEqual(
    r.remove.map((g) => g.name),
    ['catalog.db.bak-d'],
    'из четырёх бэкапов каталога удаляется только четвёртый',
  );
});

test('baseOfBackup: имя файла, к которому относится бэкап', () => {
  assert.equal(baseOfBackup('catalog.db.bak-before-clean'), 'catalog.db');
  assert.equal(baseOfBackup('catalog.db.bak-20261129-1302'), 'catalog.db');
  assert.equal(baseOfBackup('library-vectors.json.bak2-20261128'), 'library-vectors.json');
  assert.equal(baseOfBackup('artist-graph.json.bak-20261129'), 'artist-graph.json');
  assert.equal(baseOfBackup('catalog.db'), 'catalog.db');
});

test('planPrune: keep=0 удаляет всё, keep больше числа — не удаляет ничего', () => {
  const groups = [{ name: 'a', files: ['a'], mtimeMs: 1 }];
  assert.equal(planPrune(groups, 0).remove.length, 1);
  assert.equal(planPrune(groups, 9).remove.length, 0);
});

test('pruneBackups: без apply ничего не трогает', () => {
  const dir = mkdtempSync(join(tmpdir(), 'prune-'));
  try {
    for (const n of ['catalog.db', 'catalog.db.bak-a', 'catalog.db.bak-b']) {
      writeFileSync(join(dir, n), 'x');
    }
    const r = pruneBackups(dir, { keep: 1, apply: false });
    assert.equal(r.kept.length, 1);
    assert.equal(r.removed.length, 1);
    // файлы на месте
    assert.equal(readdirSync(dir).length, 3);
    assert.ok(statSync(join(dir, 'catalog.db')).size > 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('pruneBackups: с apply удаляет старое, рабочую базу не трогает', () => {
  const dir = mkdtempSync(join(tmpdir(), 'prune2-'));
  try {
    for (const n of ['catalog.db', 'catalog.db.bak-a', 'catalog.db.bak-b', 'catalog.db.bak-c']) {
      writeFileSync(join(dir, n), 'x');
    }
    const r = pruneBackups(dir, { keep: 1, apply: true });
    const left = readdirSync(dir).sort();
    assert.ok(left.includes('catalog.db'), 'рабочая база должна остаться');
    assert.equal(left.length, 2, 'база + один бэкап, осталось: ' + left.join(','));
    assert.equal(r.removed.length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('pruneBackups: несуществующая папка — ошибка, а не падение', () => {
  const r = pruneBackups(join(tmpdir(), 'нет-такой-папки-12345'), { keep: 1 });
  assert.ok(r.error);
});

test('KEEP_DEFAULT: три, как обещано в комментарии', () => {
  assert.equal(KEEP_DEFAULT, 3);
});
