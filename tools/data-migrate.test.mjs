// Куда хаб пишет историю, дизлайки и события прослушивания.
//
// Баг, который эти тесты стерегут: FEATURES считался от C.root, а в собранном
// exe C.root — папка установки. История и дизлайки ложились в <установка>/data,
// и обновление (оно заменяет папку установки) их стирало. В дереве разработчика
// не видно: там ROOT/data и DATA_DIR — одна папка.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LEGACY_DATA_FILES, migrateLegacyDataDir } from './config.mjs';

function tmpDir() {
  return mkdtempSync(join(tmpdir(), 'mango-data-'));
}

test('LEGACY_DATA_FILES: история, дизлайки и прослушивания в списке переезда', () => {
  for (const name of ['history.json', 'listen.json', 'dislikes.json', 'features.json']) {
    assert.ok(LEGACY_DATA_FILES.includes(name), `${name} должен переноситься`);
  }
});

test('migrateLegacyDataDir: переносит отсутствующие файлы в профиль', (t) => {
  const legacy = tmpDir();
  const target = tmpDir();
  t.after(() => {
    rmSync(legacy, { recursive: true, force: true });
    rmSync(target, { recursive: true, force: true });
  });
  writeFileSync(join(legacy, 'history.json'), '[{"artist":"A","title":"B"}]');
  writeFileSync(join(legacy, 'listen.json'), '{"v":2,"events":[{"type":"start"}]}');

  const moved = migrateLegacyDataDir(legacy, target);
  assert.equal(moved, 2);
  assert.ok(existsSync(join(target, 'history.json')));
  assert.ok(existsSync(join(target, 'listen.json')));
  assert.equal(readFileSync(join(target, 'history.json'), 'utf8'), '[{"artist":"A","title":"B"}]');
});

test('migrateLegacyDataDir: свежий профиль важнее старой копии', (t) => {
  const legacy = tmpDir();
  const target = tmpDir();
  t.after(() => {
    rmSync(legacy, { recursive: true, force: true });
    rmSync(target, { recursive: true, force: true });
  });
  writeFileSync(join(legacy, 'history.json'), 'старое');
  writeFileSync(join(target, 'history.json'), 'новое');

  const moved = migrateLegacyDataDir(legacy, target);
  assert.equal(moved, 0, 'существующий файл не трогаем');
  assert.equal(readFileSync(join(target, 'history.json'), 'utf8'), 'новое');
});

test('migrateLegacyDataDir: та же папка — нечего переносить', () => {
  const dir = tmpDir();
  try {
    writeFileSync(join(dir, 'history.json'), '[]');
    assert.equal(migrateLegacyDataDir(dir, dir), 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('migrateLegacyDataDir: нет старой папки — тихо ничего не делает', (t) => {
  const target = tmpDir();
  t.after(() => rmSync(target, { recursive: true, force: true }));
  const gone = join(target, 'нет-такой-папки');
  assert.equal(migrateLegacyDataDir(gone, join(target, 'profile')), 0);
  assert.equal(migrateLegacyDataDir('', target), 0);
  assert.equal(migrateLegacyDataDir(target, ''), 0);
});

test('migrateLegacyDataDir: папка обложек переезжает целиком', (t) => {
  const legacy = tmpDir();
  const target = tmpDir();
  t.after(() => {
    rmSync(legacy, { recursive: true, force: true });
    rmSync(target, { recursive: true, force: true });
  });
  mkdirSync(join(legacy, 'covers'), { recursive: true });
  writeFileSync(join(legacy, 'covers', 'a.jpg'), 'jpg');

  const moved = migrateLegacyDataDir(legacy, target);
  assert.equal(moved, 1);
  assert.equal(readFileSync(join(target, 'covers', 'a.jpg'), 'utf8'), 'jpg');
});
test('migrateLegacyDataDir: в дереве разработчика ROOT/data не копируется в чужой профиль', (t) => {
  // Старая папка — это ROOT/data проекта. При MANGO_DATA_DIR профиль другой,
  // и перенос туда утащил бы живые dev-данные в тестовый каталог.
  const target = tmpDir();
  t.after(() => rmSync(target, { recursive: true, force: true }));
  const moved = migrateLegacyDataDir(new URL('../data', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), target);
  assert.equal(moved, 0, 'dev-дерево не должно мигрировать');
  assert.equal(existsSync(join(target, 'history.json')), false);
});

test('hub-server: файлы фич считаются от DATA_DIR, а не от папки установки', () => {
  // Структурная проверка: hub-server.mjs поднимает сервер, импортировать его
  // в тесте нельзя, поэтому стережём строку-источник бага.
  const src = readFileSync(new URL('./hub-server.mjs', import.meta.url), 'utf8');
  assert.ok(
    src.includes("const FEATURES = path.join(DATA_DIR, 'features.json')"),
    'FEATURES должен считаться от DATA_DIR',
  );
  assert.ok(
    !src.includes("path.join(C.root, 'data', 'features.json')"),
    'старый путь в папку установки вернулся',
  );
  // От FEATURES висят остальные файлы фич — все они должны идти в профиль.
  const derived = src.match(/path\.dirname\(FEATURES\)/g) || [];
  assert.ok(derived.length >= 8, `от FEATURES должно зависеть ≥8 файлов, найдено ${derived.length}`);
});
