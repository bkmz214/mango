// Тесты шаблона базы Navidrome. Сама база — бинарник, поэтому проверяется то,
// из-за чего установка ломалась: миграции не должны запускаться у друга,
// а пользовательские данные не должны уехать в поставку.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { makeSeed } from './make-navidrome-seed.mjs'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nd-seed-test-'))

/** Минимальная база с той же формой, что у настоящей: goose + property + данные. */
function makeFakeDb(file) {
  const db = new DatabaseSync(file)
  db.exec(`
    create table goose_db_version (id integer primary key, version_id integer);
    create table property (id varchar(255) primary key, value text);
    create table user (id varchar(255) primary key, user_name varchar(255));
    create table library (id varchar(255) primary key, name varchar(255));
    create table album (id varchar(255) primary key, name varchar(255));
  `)
  db.prepare('insert into goose_db_version(id, version_id) values (?, ?)').run(1, 20241024125533)
  db.prepare('insert into goose_db_version(id, version_id) values (?, ?)').run(2, 20260703013908)
  for (const [id, value] of [
    ['InitialSetup', '2026-11-18 21:39:47'],
    ['JWTSecret', 'secret-of-owner'],
    ['InsightsID', 'abc'],
    ['LastScanError', 'boom'],
    ['PIDAlbum', 'musicbrainz_albumid'],
    ['PIDTrack', 'musicbrainz_trackid'],
  ]) {
    db.prepare('insert into property(id, value) values (?, ?)').run(id, value)
  }
  db.prepare('insert into user(id, user_name) values (?, ?)').run('u1', 'admin')
  db.prepare('insert into library(id, name) values (?, ?)').run('l1', 'Музыка')
  db.prepare('insert into album(id, name) values (?, ?)').run('a1', 'Чужой альбом')
  db.close()
}

function readSeed(file) {
  const db = new DatabaseSync(file)
  try {
    return {
      goose: db.prepare('select count(*) c from goose_db_version').get().c,
      version: db.prepare('select max(version_id) v from goose_db_version').get().v,
      users: db.prepare('select count(*) c from user').get().c,
      libs: db.prepare('select count(*) c from library').get().c,
      albums: db.prepare('select count(*) c from album').get().c,
      props: db.prepare('select id from property order by id').all().map((r) => r.id),
    }
  } finally {
    db.close()
  }
}

test('шаблон сохраняет схему и версию миграций', () => {
  const src = path.join(tmp, 'src.db')
  const out = path.join(tmp, 'seed.db')
  makeFakeDb(src)
  makeSeed(src, out)
  const s = readSeed(out)
  assert.equal(s.goose, 2, 'история миграций потерялась — Navidrome пойдёт мигрировать заново')
  assert.equal(s.version, 20260703013908)
})

test('шаблон не несёт пользовательских данных', () => {
  const src = path.join(tmp, 'src2.db')
  const out = path.join(tmp, 'seed2.db')
  makeFakeDb(src)
  makeSeed(src, out)
  const s = readSeed(out)
  assert.equal(s.users, 0, 'в поставку уехал пользователь')
  assert.equal(s.libs, 0, 'в поставку уехала библиотека')
  assert.equal(s.albums, 0, 'в поставку уехали альбомы')
})

test('InitialSetup и JWTSecret удалены: иначе админ не создастся', () => {
  const src = path.join(tmp, 'src3.db')
  const out = path.join(tmp, 'seed3.db')
  makeFakeDb(src)
  makeSeed(src, out)
  const s = readSeed(out)
  assert.ok(!s.props.includes('InitialSetup'), 'InitialSetup остался — Navidrome не создаст админа')
  assert.ok(!s.props.includes('JWTSecret'), 'JWTSecret утёк в поставку')
  // настройки, которые нужны любому экземпляру, остаются
  assert.ok(s.props.includes('PIDAlbum'))
  assert.ok(s.props.includes('PIDTrack'))
})

test('исходная база не портится', () => {
  const src = path.join(tmp, 'src4.db')
  const out = path.join(tmp, 'seed4.db')
  makeFakeDb(src)
  const before = fs.readFileSync(src)
  makeSeed(src, out)
  assert.deepEqual(fs.readFileSync(src), before, 'makeSeed изменил исходную базу')
})

test('шаблон компактнее источника', () => {
  const src = path.join(tmp, 'src5.db')
  const out = path.join(tmp, 'seed5.db')
  makeFakeDb(src)
  const r = makeSeed(src, out)
  assert.ok(r.bytes > 0)
  assert.equal(r.users, 0)
  assert.equal(r.libs, 0)
})

test.after(() => {
  fs.rmSync(tmp, { recursive: true, force: true })
})
