// tools/make-navidrome-seed.mjs — пустая база Navidrome для установщика.
//
// Зачем: Navidrome 0.63/0.65 на чистой базе падает на миграции
// 20241024125533_fix_sort_tags_collation_and_index.sql («drop table album» →
// «unable to open database file»). Проверено на двух версиях и двух дисках,
// при этом node:sqlite ту же операцию делает без ошибок — дефект в их
// SQLite-драйвере на этой машине. Пользователь не должен об этом узнать.
//
// Решение: кладём в поставку готовую пустую базу с уже применёнными
// миграциями. Navidrome видит актуальную версию схемы, не запускает
// миграции вообще и поднимается сразу.
//
//   node tools/make-navidrome-seed.mjs --from <navidrome.db> --out navidrome-seed.db
//
// Сохраняем схему, историю миграций и служебные настройки. Пользовательские
// данные стираем; библиотеку по умолчанию создаём без пути из исходной базы.
// JWTSecret и InitialSetup удаляются: иначе Navidrome решит, что первичная
// настройка уже пройдена, и не создаст администратора.

import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const DEFAULT_OUT = path.join(ROOT, 'navidrome-seed.db')

// Эти таблицы переносим как есть: схема без них неполная.
const KEEP = new Set(['goose_db_version', 'property', 'transcoding'])

// Свойства, которые обязаны быть уникальными для каждой установки.
// InitialSetup оставить — Navidrome не создаст администратора.
const DROP_PROPERTIES = ['InitialSetup', 'JWTSecret', 'InsightsID', 'LastScanError', 'LastScanStartTime', 'LastScanType']

function fail(msg) {
  console.error('ОШИБКА: ' + msg)
  process.exit(1)
}

function tables(db) {
  return db
    .prepare("select name, sql from sqlite_master where type='table' and name not like 'sqlite_%'")
    .all()
}

export function makeSeed(from, out) {
  if (!fs.existsSync(from)) fail('нет исходной базы: ' + from)
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.rmSync(out, { force: true })
  fs.copyFileSync(from, out)

  const db = new DatabaseSync(out)
  try {
    db.exec('PRAGMA foreign_keys=off')

    // 1. Вычистить пользовательские данные.
    let cleared = 0
    for (const { name } of tables(db)) {
      if (KEEP.has(name)) continue
      try {
        db.exec(`delete from "${name}"`)
        cleared++
      } catch {
        // контентные FTS-таблицы удаляются ниже пересозданием
      }
    }

    // 2. Полнотекстовые индексы — contentless: их нельзя чистить DELETE,
    //    зато можно удалить и создать заново пустыми.
    for (const { name, sql } of tables(db)) {
      if (!name.endsWith('_fts') || !sql) continue
      db.exec(`drop table "${name}"`)
      db.exec(sql)
    }

    // 3. Свойства, которые должны быть своими у каждой установки.
    for (const id of DROP_PROPERTIES) {
      db.prepare('delete from property where id = ?').run(id)
    }

    // Миграции уже применены: при запуске Navidrome лишь обновит путь ID 1.
    db.exec("insert into library (id, name, path, default_new_users) values (1, 'Music Library', '', 1)")

    // Схлопнуть файл после удаления пользовательских данных.
    db.exec('VACUUM')

    const version = db.prepare('select max(version_id) v from goose_db_version').get().v
    const users = db.prepare('select count(*) c from user').get().c
    const libs = db.prepare('select count(*) c from library').get().c
    return { cleared, version, users, libs, bytes: fs.statSync(out).size }
  } finally {
    db.close()
  }
}

async function main() {
  const argv = process.argv.slice(2)
  const arg = (name, fallback) => {
    const i = argv.indexOf('--' + name)
    return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback
  }
  const from = arg('from')
  if (!from) {
    fail(
      'укажи исходную базу: --from <navidrome.db>\n' +
        'Это должна быть база с актуальной схемой (та, что рабочий Navidrome уже мигрировал).',
    )
  }
  const out = path.resolve(arg('out', DEFAULT_OUT))
  console.log('пустая база Navidrome')
  const r = makeSeed(path.resolve(from), out)
  console.log(`• вычищено таблиц: ${r.cleared}`)
  console.log(`• версия схемы: ${r.version}`)
  console.log(`• пользователей: ${r.users}, библиотек: ${r.libs}`)
  console.log(`• ${path.relative(ROOT, out)} — ${(r.bytes / 1024).toFixed(0)} КБ`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => fail(String((e && e.message) || e)))
}
