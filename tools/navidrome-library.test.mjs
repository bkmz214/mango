import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { ensureNavidromeLibrary } from './navidrome-library.mjs'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nd-library-test-'))
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }))

function makeDb(name, withTable = true) {
  const file = path.join(tmp, name)
  const db = new DatabaseSync(file)
  if (withTable) {
    db.exec(`create table library (
      id integer primary key autoincrement,
      name text not null unique,
      path text not null unique,
      default_new_users boolean default false
    )`)
  }
  db.close()
  return file
}

test('ensureNavidromeLibrary: пустая база получает библиотеку с путём, повтор идемпотентен', () => {
  const db = makeDb('empty.db')
  const first = ensureNavidromeLibrary({ dbPath: db, libraryPath: 'C:/Music/Mango Music' })
  assert.deepEqual({ ok: first.ok, changed: first.changed, libraries: first.libraries }, { ok: true, changed: true, libraries: 1 })
  const second = ensureNavidromeLibrary({ dbPath: db, libraryPath: 'D:/Other' })
  assert.deepEqual({ ok: second.ok, changed: second.changed, libraries: second.libraries }, { ok: true, changed: false, libraries: 1 })
  const check = new DatabaseSync(db, { readOnly: true })
  const rows = check.prepare('select id, name, path, default_new_users from library').all()
  check.close()
  assert.equal(rows.length, 1)
  assert.equal(rows[0].id, 1)
  assert.equal(rows[0].path, 'C:/Music/Mango Music', 'путь из настроек приложения, а не пустой')
  assert.equal(Number(rows[0].default_new_users), 1)
})

test('ensureNavidromeLibrary: существующую библиотеку не трогает', () => {
  const db = makeDb('existing.db')
  const raw = new DatabaseSync(db)
  raw.prepare('insert into library (id, name, path) values (7, ?, ?)').run('Личная', 'D:/Music')
  raw.close()
  const r = ensureNavidromeLibrary({ dbPath: db, libraryPath: 'C:/Music/Mango Music' })
  assert.deepEqual({ ok: r.ok, changed: r.changed, libraries: r.libraries }, { ok: true, changed: false, libraries: 1 })
  const check = new DatabaseSync(db, { readOnly: true })
  assert.deepEqual({ ...check.prepare('select id, name, path from library').get() }, { id: 7, name: 'Личная', path: 'D:/Music' })
  check.close()
})

test('ensureNavidromeLibrary: строку с пустым путём из шаблона заполняет, id сохраняет', () => {
  const db = makeDb('blank.db')
  const raw = new DatabaseSync(db)
  raw.prepare('insert into library (id, name, path, default_new_users) values (1, ?, ?, 1)').run('Music Library', '')
  raw.close()
  const r = ensureNavidromeLibrary({ dbPath: db, libraryPath: 'C:/Music/Mango Music' })
  assert.deepEqual({ ok: r.ok, changed: r.changed, libraries: r.libraries, id: r.id }, { ok: true, changed: true, libraries: 1, id: 1 })
  const check = new DatabaseSync(db, { readOnly: true })
  assert.deepEqual({ ...check.prepare('select id, path from library').get() }, { id: 1, path: 'C:/Music/Mango Music' })
  check.close()
  assert.equal(ensureNavidromeLibrary({ dbPath: db, libraryPath: 'C:/Music/Mango Music' }).changed, false, 'повторно не меняет')
})

test('ensureNavidromeLibrary: отсутствует база или таблица — ok:false без исключения', () => {
  const missing = ensureNavidromeLibrary({ dbPath: path.join(tmp, 'nope.db'), libraryPath: 'C:/Music' })
  assert.equal(missing.ok, false)
  assert.equal(missing.changed, false)
  const noTable = makeDb('no-table.db', false)
  const r = ensureNavidromeLibrary({ dbPath: noTable, libraryPath: 'C:/Music' })
  assert.equal(r.ok, false)
  assert.match(r.reason, /library/)
})
