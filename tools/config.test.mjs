import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig, readConfigFile, ensureConfigFile, findExecutable, resetConfig, applyConfigPatch, checkConfigField, insideLibrary, hasAudioFiles } from './config.mjs';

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

// --- путь библиотеки: он у каждого свой, поэтому не литерал ---

test('insideLibrary: файл внутри библиотеки — можно', () => {
  assert.equal(insideLibrary('D:/Music/library/Import/a.mp3', 'D:/Music/library'), true);
  assert.equal(insideLibrary('D:\\Music\\library\\a.mp3', 'D:/Music/library'), true);
});

test('insideLibrary: соседняя папка с тем же префиксом — нельзя', () => {
  // Без разделителя C:\\Music2 прошёл бы как «внутри C:\\Music».
  assert.equal(insideLibrary('D:/Music2/library/a.mp3', 'D:/Music/library'), false);
  assert.equal(insideLibrary('D:/Music/library2/a.mp3', 'D:/Music/library'), false);
});

test('insideLibrary: выход через .. — нельзя', () => {
  assert.equal(insideLibrary('D:/Music/library/../../Windows/a.mp3', 'D:/Music/library'), false);
});

test('insideLibrary: пустые аргументы — нельзя', () => {
  assert.equal(insideLibrary('', 'D:/Music/library'), false);
  assert.equal(insideLibrary('D:/Music/library/a.mp3', ''), false);
});

test('hasAudioFiles: пустая папка — false, с mp3 — true', () => {
  const dir = tmpDir();
  assert.equal(hasAudioFiles(dir), false);
  mkdirSync(join(dir, 'sub'), { recursive: true });
  writeFileSync(join(dir, 'sub', 'трек.mp3'), 'x');
  assert.equal(hasAudioFiles(dir), true);
  rmSync(dir, { recursive: true, force: true });
});

test('suggest: папка есть, но музыки в ней нет — подсказываем, но не запираем', () => {
  const dir = tmpDir();
  const lib = join(dir, 'library');
  mkdirSync(lib, { recursive: true });
  const file = join(dir, 'config.json');
  writeFileSync(file, JSON.stringify({ navidrome: { password: 'p' }, paths: { library: lib } }));
  const c = loadConfig({ configFile: file, detect: false });
  // Мастер показываем: иначе указать другую папку негде.
  assert.ok(c.suggest.includes('paths.libraryEmpty'), 'ожидали suggest, получили ' + JSON.stringify(c.suggest));
  // Но блокером это не считается: у нового человека музыки ещё нет, он её будет
  // скачивать, и запирать его на экране настройки нельзя.
  assert.equal(c.missing.includes('paths.libraryEmpty'), false, 'libraryEmpty не должен блокировать: ' + JSON.stringify(c.missing));
  rmSync(dir, { recursive: true, force: true });
});

test('missing и suggest: папка с музыкой — просить нечего', () => {
  const dir = tmpDir();
  const lib = join(dir, 'library');
  mkdirSync(lib, { recursive: true });
  writeFileSync(join(lib, 'трек.mp3'), 'x');
  // Пути должны существовать: «непустое поле» — не то же самое, что «файл есть».
  const ffmpeg = join(dir, 'ffmpeg.exe');
  const python = join(dir, 'python.exe');
  writeFileSync(ffmpeg, 'x');
  writeFileSync(python, 'x');
  const file = join(dir, 'config.json');
  writeFileSync(file, JSON.stringify({ navidrome: { password: 'p' }, paths: { library: lib, ffmpeg, python } }));
  const c = loadConfig({ configFile: file, detect: false });
  assert.deepEqual(c.missing, []);
  assert.deepEqual(c.suggest, []);
  rmSync(dir, { recursive: true, force: true });
});

test('missing: путь записан, а файла нет — это «не хватает», а не «всё хорошо»', () => {
  // Конфиг переносят между машинами целиком. Записанный автопоиском путь на
  // новой машине может не существовать, а поле при этом непустое: мастер молчал,
  // и скачивание падало уже во время работы.
  const dir = tmpDir();
  const lib = join(dir, 'library');
  mkdirSync(lib, { recursive: true });
  writeFileSync(join(lib, 'трек.mp3'), 'x');
  const file = join(dir, 'config.json');
  writeFileSync(file, JSON.stringify({
    navidrome: { password: 'p' },
    paths: { library: lib, ffmpeg: join(dir, 'нет-ffmpeg.exe'), python: join(dir, 'нет-python.exe') },
  }));
  const c = loadConfig({ configFile: file, detect: false });
  assert.deepEqual(c.missing, ['paths.ffmpeg', 'paths.python']);
  rmSync(dir, { recursive: true, force: true });
});
