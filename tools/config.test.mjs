import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig, readConfigFile, ensureConfigFile, findExecutable, resetConfig, applyConfigPatch, checkConfigField } from './config.mjs';

function tmpDir() {
  return mkdtempSync(join(tmpdir(), 'mango-config-'));
}

test('loadConfig: без файла отдаёт безопасные дефолты', () => {
  const dir = tmpDir();
  const file = join(dir, 'нет-такого.json');
  const c = loadConfig({ configFile: file, detect: false });
  assert.equal(c.navidrome.base, 'http://127.0.0.1:4533/rest');
  assert.equal(c.navidrome.user, 'admin');
  assert.equal(c.navidrome.password, '', 'пароля в коде быть не должно');
  assert.equal(c.catalog.minTracks, 100);
  assert.equal(c.catalog.center, true);
  rmSync(dir, { recursive: true, force: true });
});

test('loadConfig: значения из файла подхватываются', () => {
  const dir = tmpDir();
  const file = join(dir, 'config.json');
  writeFileSync(file, JSON.stringify({
    navidrome: { base: 'http://box:4533/rest', user: 'me', password: 'secret' },
    paths: { library: '/music/mine' },
    catalog: { minTracks: 42, center: false },
  }));
  const c = loadConfig({ configFile: file, detect: false });
  assert.equal(c.navidrome.base, 'http://box:4533/rest');
  assert.equal(c.navidrome.user, 'me');
  assert.equal(c.navidrome.password, 'secret');
  assert.equal(c.paths.library, '/music/mine');
  assert.equal(c.catalog.minTracks, 42);
  assert.equal(c.catalog.center, false);
  rmSync(dir, { recursive: true, force: true });
});

test('loadConfig: env перебивает файл', () => {
  const dir = tmpDir();
  const file = join(dir, 'config.json');
  writeFileSync(file, JSON.stringify({ navidrome: { password: 'из-файла' } }));
  process.env.MANGO_NAVI_PASSWORD = 'из-окружения';
  try {
    const c = loadConfig({ configFile: file, detect: false });
    assert.equal(c.navidrome.password, 'из-окружения');
  } finally {
    delete process.env.MANGO_NAVI_PASSWORD;
  }
  rmSync(dir, { recursive: true, force: true });
});

test('loadConfig: NAVI_QUERY из env сохраняет совместимость', () => {
  const dir = tmpDir();
  const file = join(dir, 'config.json');
  writeFileSync(file, '{}');
  process.env.NAVI_QUERY = 'u=old&p=old&v=1.16.1&c=Mango&f=json';
  try {
    const c = loadConfig({ configFile: file, detect: false });
    assert.equal(c.navidrome.query, 'u=old&p=old&v=1.16.1&c=Mango&f=json');
  } finally {
    delete process.env.NAVI_QUERY;
  }
  rmSync(dir, { recursive: true, force: true });
});

test('loadConfig: query собирается из частей, если NAVI_QUERY не задан', () => {
  const dir = tmpDir();
  const file = join(dir, 'config.json');
  writeFileSync(file, JSON.stringify({ navidrome: { user: 'bob', password: 'pw', client: 'Test', version: '1.0' } }));
  delete process.env.NAVI_QUERY;
  const c = loadConfig({ configFile: file, detect: false });
  const q = new URLSearchParams(c.navidrome.query);
  assert.equal(q.get('u'), 'bob');
  assert.equal(q.get('p'), 'pw');
  assert.equal(q.get('c'), 'Test');
  assert.equal(q.get('f'), 'json');
  rmSync(dir, { recursive: true, force: true });
});

test('readConfigFile: битый JSON не роняет загрузку', () => {
  const dir = tmpDir();
  const file = join(dir, 'config.json');
  writeFileSync(file, '{ это не json');
  assert.deepEqual(readConfigFile(file), {});
  rmSync(dir, { recursive: true, force: true });
});

test('ensureConfigFile: создаёт файл один раз и не перезаписывает', () => {
  const dir = tmpDir();
  const file = join(dir, 'nested', 'config.json');
  const first = ensureConfigFile(file);
  assert.equal(first.created, true);
  assert.ok(existsSync(file));
  const written = JSON.parse(readFileSync(file, 'utf8'));
  assert.ok(written.navidrome, 'в файле есть секция navidrome');
  assert.ok(written.paths, 'в файле есть секция paths');

  // Пользователь что-то поправил — второй вызов не должен затирать.
  const edited = { ...written, navidrome: { ...written.navidrome, user: 'правка' } };
  writeFileSync(file, JSON.stringify(edited));
  const second = ensureConfigFile(file);
  assert.equal(second.created, false);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).navidrome.user, 'правка');
  rmSync(dir, { recursive: true, force: true });
});

test('missing: перечисляет чего не хватает, но не падает', () => {
  const dir = tmpDir();
  const file = join(dir, 'config.json');
  writeFileSync(file, JSON.stringify({ navidrome: { password: '' }, paths: { library: '/нет/такого/пути' } }));
  const c = loadConfig({ configFile: file, detect: false });
  assert.ok(c.missing.includes('navidrome.password'));
  assert.ok(c.missing.includes('paths.library'));
  rmSync(dir, { recursive: true, force: true });
});

test('findExecutable: находит существующий файл и не находит выдуманный', () => {
  const dir = tmpDir();
  const fake = join(dir, 'mango-test-bin.exe');
  writeFileSync(fake, 'x');
  assert.equal(findExecutable('mango-test-bin', [dir]), fake);
  assert.equal(findExecutable('mango-нет-такого-бинаря', [dir]), '');
  rmSync(dir, { recursive: true, force: true });
});

test('cfg: кэширует, resetConfig сбрасывает', () => {
  resetConfig();
  const dir = tmpDir();
  const file = join(dir, 'config.json');
  writeFileSync(file, JSON.stringify({ catalog: { minTracks: 7 } }));
  const a = loadConfig({ configFile: file, detect: false });
  assert.equal(a.catalog.minTracks, 7);
  resetConfig();
  rmSync(dir, { recursive: true, force: true });
});

// --- мастер первого запуска ---

test('applyConfigPatch: пишет поле и не теряет остальное', () => {
  const dir = tmpDir();
  const file = join(dir, 'config.json');
  writeFileSync(file, JSON.stringify({
    navidrome: { base: 'http://127.0.0.1:4533/rest', user: 'admin', password: '' },
    paths: { library: dir },
    catalog: { minTracks: 42 },
  }));
  const res = applyConfigPatch({ navidrome: { password: 'p@ss' } }, file);
  assert.equal(res.ok, true);
  const after = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(after.navidrome.password, 'p@ss');
  assert.equal(after.navidrome.user, 'admin', 'чужие поля не трогаем');
  assert.equal(after.catalog.minTracks, 42, 'незнакомые секции остаются');
  rmSync(dir, { recursive: true, force: true });
});

test('applyConfigPatch: нет каталога — файл не меняется вообще', () => {
  const dir = tmpDir();
  const file = join(dir, 'config.json');
  const before = JSON.stringify({ navidrome: { password: 'old' }, paths: { library: dir } });
  writeFileSync(file, before);
  const res = applyConfigPatch({ navidrome: { password: 'new' }, paths: { library: join(dir, 'нет-такого') } }, file);
  assert.equal(res.ok, false);
  assert.equal(res.field, 'paths.library');
  assert.equal(readFileSync(file, 'utf8'), before, 'атомарно: ни одно поле не записано');
  rmSync(dir, { recursive: true, force: true });
});

test('applyConfigPatch: пустой путь — это «авто», а не ошибка', () => {
  const dir = tmpDir();
  const file = join(dir, 'config.json');
  writeFileSync(file, JSON.stringify({ paths: { ffmpeg: 'C:/ffmpeg/bin/ffmpeg.exe' } }));
  const res = applyConfigPatch({ paths: { ffmpeg: '' } }, file);
  assert.equal(res.ok, true);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).paths.ffmpeg, '');
  rmSync(dir, { recursive: true, force: true });
});

test('applyConfigPatch: мусор вместо пути отвергается', () => {
  const dir = tmpDir();
  const file = join(dir, 'config.json');
  writeFileSync(file, '{}');
  const res = applyConfigPatch({ paths: { python: 'C:/нет/python.exe' } }, file);
  assert.equal(res.ok, false);
  assert.equal(res.field, 'paths.python');
  rmSync(dir, { recursive: true, force: true });
});

test('applyConfigPatch: base без схемы не принимается', () => {
  const dir = tmpDir();
  const file = join(dir, 'config.json');
  writeFileSync(file, '{}');
  const res = applyConfigPatch({ navidrome: { base: '127.0.0.1:4533' } }, file);
  assert.equal(res.ok, false);
  assert.equal(res.field, 'navidrome.base');
  rmSync(dir, { recursive: true, force: true });
});

test('applyConfigPatch: после записи cfg() видит новые значения', () => {
  const dir = tmpDir();
  const file = join(dir, 'config.json');
  writeFileSync(file, JSON.stringify({ navidrome: { password: 'old' } }));
  applyConfigPatch({ navidrome: { password: 'new' } }, file);
  const c = loadConfig({ configFile: file, detect: false });
  assert.equal(c.navidrome.password, 'new', 'кэш сброшен — файл перечитан');
  rmSync(dir, { recursive: true, force: true });
});

test('checkConfigField: minTracks должен быть положительным числом', () => {
  assert.equal(checkConfigField('catalog', 'minTracks', 50).ok, true);
  assert.equal(checkConfigField('catalog', 'minTracks', 0).ok, false);
  assert.equal(checkConfigField('catalog', 'minTracks', 'abc').ok, false);
});
