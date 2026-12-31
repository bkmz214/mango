// Восстановление записи библиотеки в базе Navidrome.
//
// Зачем: Navidrome 0.63.x при скане берёт список библиотек из таблицы library,
// а не из MusicFolder напрямую. Старый шаблон navidrome-seed.db пришёл без
// строки library, поэтому на чистой установке сканер писал
// «no libraries available for scanning» и библиотека оставалась вечно пустой,
// хотя скачанный файл уже лежал в Import. Строка с пустым path при старте
// Navidrome сама заполняется из MusicFolder; если же база уже работает без
// строки, её можно добавить на лету и запустить скан.

import fs from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

/**
 * Убедиться, что в базе Navidrome есть хотя бы одна библиотека.
 * Идемпотентно: если строки уже есть, ничего не меняет.
 *
 * @returns {{ok:boolean, changed:boolean, libraries:number, id?:number, reason?:string}}
 */
export function ensureNavidromeLibrary({ dbPath, libraryPath, name = 'Music Library' } = {}) {
  const out = { ok: false, changed: false, libraries: 0 }
  if (!dbPath || !libraryPath) {
    out.reason = 'не указан путь к базе или папке библиотеки'
    return out
  }
  if (!fs.existsSync(dbPath)) {
    out.reason = 'база Navidrome ещё не создана'
    return out
  }
  let db = null
  try {
    db = new DatabaseSync(dbPath)
    // Navidrome пишет в базу параллельно; ждём освобождения блокировки, а не
    // падаем с SQLITE_BUSY в момент старта или скачивания.
    db.exec('PRAGMA busy_timeout=5000')
    const table = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='library'").get()
    if (!table) {
      out.reason = 'в базе нет таблицы library'
      return out
    }
    const rows = db.prepare('SELECT id, path FROM library ORDER BY id').all()
    out.libraries = rows.length
    if (rows.length > 0) {
      // Строка из шаблона с пустым path: Navidrome обычно подставляет MusicFolder
      // сам при старте, но если скан уже успел упасть — заполняем путь здесь.
      const blank = rows.find((r) => !String(r.path || '').trim())
      if (blank) {
        db.prepare('UPDATE library SET path = ? WHERE id = ?').run(String(libraryPath), blank.id)
        out.changed = true
        out.id = Number(blank.id) || 1
      }
      out.ok = true
      return out
    }
    const info = db.prepare('INSERT INTO library (name, path, default_new_users) VALUES (?, ?, 1)').run(name, String(libraryPath))
    out.changed = true
    out.libraries = 1
    out.id = Number(info.lastInsertRowid) || 1
    out.ok = true
    return out
  } catch (e) {
    out.reason = String((e && e.message) || e).slice(0, 160)
    return out
  } finally {
    try { db?.close() } catch { /* уже закрыта */ }
  }
}
