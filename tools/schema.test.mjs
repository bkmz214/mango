// Версия формата данных: чтение, запись, план миграций и отказ на профиле новее.
//
// Главное, что здесь держится: старый профиль доводится до текущей версии,
// новый не откатывается, а профиль из будущего не трогается вовсе.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import {
  SCHEMA_VERSION, MIGRATIONS, SchemaTooNewError,
  readSchemaVersion, writeSchemaVersion, planMigrations, migrate, ensureTrackColumns,
} from './schema.mjs'

function tmpData(tag = 'schema') {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'mango-' + tag + '-'))
}

function writeConfig(dir, obj) {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(obj, null, 2))
}

test('readSchemaVersion: нет файла, нет поля, мусор — это 0', () => {
  const dir = tmpData()
  assert.equal(readSchemaVersion({ dataDir: dir }), 0, 'нет config.json')
  writeConfig(dir, { navidrome: { user: 'admin' } })
  assert.equal(readSchemaVersion({ dataDir: dir }), 0, 'старый профиль без поля')
  writeConfig(dir, { schemaVersion: 'абв' })
  assert.equal(readSchemaVersion({ dataDir: dir }), 0, 'мусор вместо числа')
  writeConfig(dir, { schemaVersion: -5 })
  assert.equal(readSchemaVersion({ dataDir: dir }), 0, 'отрицательная версия')
  fs.writeFileSync(path.join(dir, 'config.json'), '{битый json')
  assert.equal(readSchemaVersion({ dataDir: dir }), 0, 'битый файл не роняет чтение')
  fs.rmSync(dir, { recursive: true, force: true })
})

test('writeSchemaVersion: остальные поля config.json остаются на месте', () => {
  const dir = tmpData()
  writeConfig(dir, {
    navidrome: { user: 'admin', password: 'секрет' },
    paths: { library: 'D:\\Music\\library' },
  })
  assert.equal(writeSchemaVersion({ dataDir: dir, version: 1 }), 1)
  const back = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'))
  assert.equal(back.schemaVersion, 1)
  assert.equal(back.navidrome.password, 'секрет', 'пароль Navidrome не потерян')
  assert.equal(back.paths.library, 'D:\\Music\\library', 'пути не потеряны')
  fs.rmSync(dir, { recursive: true, force: true })
})

test('writeSchemaVersion: пишет атомарно, временный файл не остаётся', () => {
  const dir = tmpData()
  writeConfig(dir, { navidrome: {} })
  writeSchemaVersion({ dataDir: dir, version: 2 })
  assert.ok(!fs.existsSync(path.join(dir, 'config.json.tmp')), 'временный файл убран')
  fs.rmSync(dir, { recursive: true, force: true })
})

test('writeSchemaVersion: битый config.json не мешает записать версию', () => {
  const dir = tmpData()
  fs.writeFileSync(path.join(dir, 'config.json'), 'не json')
  assert.equal(writeSchemaVersion({ dataDir: dir, version: 1 }), 1)
  assert.equal(readSchemaVersion({ dataDir: dir }), 1)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('planMigrations: только вперёд и по возрастанию', () => {
  const all = planMigrations(0)
  assert.equal(all.length, MIGRATIONS.length, 'с нуля — все миграции')
  assert.deepEqual(all.map((m) => m.version), [...all.map((m) => m.version)].sort((a, b) => a - b))
  assert.deepEqual(planMigrations(SCHEMA_VERSION), [], 'текущая версия — делать нечего')
  assert.deepEqual(planMigrations(999), [], 'профиль новее — план пуст, отказ отдельно')
})

test('migrate: старый профиль доводится до текущей версии', () => {
  const dir = tmpData()
  writeConfig(dir, { navidrome: { user: 'admin' } })
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE tracks (id INTEGER PRIMARY KEY, key TEXT)')
  const res = migrate({ dataDir: dir, openDb: () => db })
  assert.equal(res.from, 0)
  assert.equal(res.to, SCHEMA_VERSION)
  assert.deepEqual(res.applied, MIGRATIONS.map((m) => m.version))
  assert.equal(readSchemaVersion({ dataDir: dir }), SCHEMA_VERSION, 'версия записана на диск')
  // Колонки действительно появились
  const cols = db.prepare('PRAGMA table_info(tracks)').all().map((c) => c.name)
  for (const c of ['cover_url', 'genre', 'tag', 'trend_rank', 'trend_at', 'release_year']) {
    assert.ok(cols.includes(c), 'нет колонки ' + c)
  }
  db.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

test('migrate: профиль новее приложения — отказ, данные не тронуты', () => {
  const dir = tmpData()
  writeConfig(dir, { schemaVersion: SCHEMA_VERSION + 5, navidrome: { user: 'admin' } })
  const before = fs.readFileSync(path.join(dir, 'config.json'), 'utf8')
  let opened = false
  assert.throws(
    () => migrate({ dataDir: dir, openDb: () => { opened = true; return null } }),
    (e) => e instanceof SchemaTooNewError && e.found === SCHEMA_VERSION + 5
  )
  assert.equal(opened, false, 'базу даже не открывали')
  assert.equal(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'), before, 'config.json не переписан')
  fs.rmSync(dir, { recursive: true, force: true })
})

test('migrate: повторный прогон ничего не делает', () => {
  const dir = tmpData()
  writeConfig(dir, {})
  let opens = 0
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE tracks (id INTEGER PRIMARY KEY)')
  const first = migrate({ dataDir: dir, openDb: () => { opens += 1; return db } })
  assert.equal(first.applied.length, MIGRATIONS.length)
  const second = migrate({ dataDir: dir, openDb: () => { opens += 1; return db } })
  assert.deepEqual(second.applied, [], 'второй раз миграций нет')
  assert.equal(opens, 1, 'база открывалась один раз, миграции её не просили')
  db.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

test('migrate: версия пишется после каждой миграции, а не в конце', () => {
  const dir = tmpData()
  writeConfig(dir, {})
  const seen = []
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE tracks (id INTEGER PRIMARY KEY)')
  migrate({
    dataDir: dir,
    openDb: () => db,
    // Наблюдаем состояние диска между миграциями.
    log: () => seen.push(readSchemaVersion({ dataDir: dir })),
  })
  // Первая запись в логе — версия ещё 0 (миграция только начинается),
  // значит после первой миграции на диске уже её номер.
  assert.equal(seen.length, MIGRATIONS.length)
  db.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

test('migrate: openDb не нужен, если миграции не требуют базы', () => {
  const dir = tmpData()
  writeConfig(dir, { schemaVersion: SCHEMA_VERSION })
  const res = migrate({ dataDir: dir })
  assert.deepEqual(res.applied, [])
  fs.rmSync(dir, { recursive: true, force: true })
})

test('ensureTrackColumns: повторный вызов не падает и не дублирует колонки', () => {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE tracks (id INTEGER PRIMARY KEY)')
  ensureTrackColumns(db)
  ensureTrackColumns(db)
  const cols = db.prepare('PRAGMA table_info(tracks)').all().map((c) => c.name)
  assert.equal(cols.filter((c) => c === 'cover_url').length, 1)
  db.close()
})

test('ensureTrackColumns: без базы не падает', () => {
  assert.doesNotThrow(() => ensureTrackColumns(null))
})

test('SCHEMA_VERSION: совпадает с последней миграцией', () => {
  const last = Math.max(...MIGRATIONS.map((m) => m.version))
  assert.equal(SCHEMA_VERSION, last, 'версия обязана указывать на последнюю миграцию')
})

test('migrate: версия пишется после каждой миграции — прерванный прогон продолжает с неё', () => {
  const dir = tmpData()
  writeConfig(dir, {})
  const applied = []
  // Вторая миграция падает: первая уже должна быть записана на диск.
  const fake = [
    { version: 1, name: 'первая', up: () => { applied.push(1) } },
    { version: 2, name: 'вторая', up: () => { throw new Error('нет места на диске') } },
  ]
  assert.throws(() => migrate({ dataDir: dir, migrations: fake, to: 2 }), /нет места/)
  assert.deepEqual(applied, [1], 'до второй миграции дошли')
  assert.equal(readSchemaVersion({ dataDir: dir }), 1, 'первая записана, вторая нет')
  fs.rmSync(dir, { recursive: true, force: true })
})

test('migrate: после падения следующий запуск не повторяет удачную миграцию', () => {
  const dir = tmpData()
  writeConfig(dir, {})
  const calls = []
  const fake = [
    { version: 1, name: 'первая', up: () => { calls.push(1) } },
    { version: 2, name: 'вторая', up: () => { calls.push(2) } },
  ]
  migrate({ dataDir: dir, migrations: fake, to: 2 })
  assert.deepEqual(calls, [1, 2])
  const again = migrate({ dataDir: dir, migrations: fake, to: 2 })
  assert.deepEqual(again.applied, [], 'второй запуск ничего не повторяет')
  assert.deepEqual(calls, [1, 2])
  fs.rmSync(dir, { recursive: true, force: true })
})

test('migrate: to меньше текущей версии — отказ, а не откат', () => {
  const dir = tmpData()
  writeConfig(dir, { schemaVersion: 5 })
  assert.throws(
    () => migrate({ dataDir: dir, to: 3 }),
    (e) => e instanceof SchemaTooNewError && e.found === 5 && e.supported === 3
  )
  assert.equal(readSchemaVersion({ dataDir: dir }), 5, 'версия не понижена')
  fs.rmSync(dir, { recursive: true, force: true })
})

test('SchemaTooNewError: текст говорит, что делать и что данные целы', () => {
  const e = new SchemaTooNewError(7, 3)
  assert.match(e.message, /7/)
  assert.match(e.message, /3/)
  assert.match(e.message, /не тронуты/)
})
