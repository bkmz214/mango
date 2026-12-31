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
    create table library (
      id integer primary key autoincrement, name text not null unique,
      path text not null unique, default_new_users boolean default false
    );
    create table album (
      id varchar(255) primary key, name varchar(255),
      library_id integer not null default 1 references library(id) on delete cascade
    );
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
  const addLibrary = db.prepare('insert into library(id, name, path) values (?, ?, ?)')
  addLibrary.run(1, 'Личная музыка', 'C:/private/music')
  addLibrary.run(2, 'Вторая библиотека', 'D:/private/archive')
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
      libraries: db.prepare('select id, name, path, default_new_users from library order by id').all().map(row => ({ ...row })),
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
  assert.deepEqual(s.libraries, [{ id: 1, name: 'Music Library', path: '', default_new_users: 1 }])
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

test('шаблон можно собрать из базы, в которой уже нет библиотек', () => {
  const src = path.join(tmp, 'src5.db')
  const out = path.join(tmp, 'seed5.db')
  makeFakeDb(src)
  const db = new DatabaseSync(src)
  db.exec('delete from library')
  db.close()
  const r = makeSeed(src, out)
  assert.ok(r.bytes > 0)
  assert.equal(r.users, 0)
  assert.equal(r.libs, 1)
  assert.deepEqual(readSeed(out).libraries, [{ id: 1, name: 'Music Library', path: '', default_new_users: 1 }])
})

test('поставляемый navidrome-seed.db содержит библиотеку по умолчанию', (t) => {
  // Без строки library Navidrome 0.63.x не сканирует MusicFolder: на чистой
  // установке «Библиотека» навсегда оставалась с нулём треков.
  const file = path.join(import.meta.dirname, '..', 'navidrome-seed.db')
  // Шаблон собирается локально и не хранится в git — на чистом клоне его нет.
  if (!fs.existsSync(file)) return t.skip('navidrome-seed.db не собран в этом чекауте')
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    const libraries = db.prepare('select id, name, path, default_new_users from library').all()
    assert.equal(libraries.length, 1, 'в шаблоне должна быть ровно одна библиотека по умолчанию')
    assert.equal(libraries[0].id, 1)
    assert.equal(libraries[0].path, '', 'путь не должен быть привязан к чужой машине')
    assert.equal(Number(libraries[0].default_new_users), 1)
    assert.equal(db.prepare('select count(*) c from user').get().c, 0, 'пользователи в шаблон не попадают')
  } finally {
    db.close()
  }
})

test.after(() => {
  fs.rmSync(tmp, { recursive: true, force: true })
})
