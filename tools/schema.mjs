// tools/schema.mjs — версия формата данных и миграции между версиями.
//
// Зачем: до сих пор версии в data/ не было вообще. Первая же правка схемы
// (новая колонка, переименование поля в listen.json) ломала бы чужой профиль
// молча — приложение открывается, история и векторы на месте, а половина
// запросов возвращает пустоту, и причину не видно.
//
// Правила:
//   1. Версия живёт в config.json (schemaVersion). Нет поля — считаем 0,
//      то есть профиль старого образца; миграции доводят его до текущей.
//   2. Миграции применяются по одной, по возрастанию, и только вперёд.
//      Каждая — отдельная функция; одна версия = одна запись в MIGRATIONS.
//   3. Профиль новее приложения — это отказ, а не «попробуем». Иначе старая
//      сборка откроет новые данные, не поймёт часть полей и перезапишет их.
//
// Версию поднимать в том же коммите, что и правку схемы, иначе следующий
// профиль уедет вперёд без миграции.

import fs from 'node:fs'
import path from 'node:path'

/**
 * Текущая версия формата data/.
 *
 * 0 — профиль без поля schemaVersion (всё, что было до 2026-12-02).
 * 1 — колонки tracks: cover_url, genre, tag, trend_rank, trend_at, release_year.
 * 2 — длительность полной записи в секундах.
 */
export const SCHEMA_VERSION = 2

/** Профиль новее приложения: писать в него нельзя, читать — тоже рискованно. */
export class SchemaTooNewError extends Error {
  constructor(found, supported) {
    super(
      `профиль новее приложения: данные версии ${found}, приложение понимает ${supported}. ` +
      'Поставьте более новую версию Mango Music. Данные не тронуты.'
    )
    this.name = 'SchemaTooNewError'
    this.found = found
    this.supported = supported
  }
}

/**
 * Колонки tracks, добавленные после первого релиза.
 *
 * Вызывается и миграцией, и openCatalog: миграция доводит старый профиль,
 * openCatalog — базу, созданную с нуля (иначе свежая установка получила бы
 * таблицы без этих полей и упала бы на первом же запросе).
 */
export function ensureTrackColumns(db) {
  if (!db) return
  const add = (sql) => { try { db.exec(sql) } catch { /* колонка уже есть */ } }
  add('ALTER TABLE tracks ADD COLUMN cover_url TEXT')
  add('ALTER TABLE tracks ADD COLUMN genre TEXT')
  add('ALTER TABLE tracks ADD COLUMN tag TEXT')
  add('ALTER TABLE tracks ADD COLUMN trend_rank INTEGER DEFAULT 0')
  add('ALTER TABLE tracks ADD COLUMN trend_at INTEGER DEFAULT 0')
  add('ALTER TABLE tracks ADD COLUMN release_year INTEGER DEFAULT 0')
  ensureTrackDuration(db)
}

function ensureTrackDuration(db) {
  if (db && !db.prepare('PRAGMA table_info(tracks)').all().some(column => column.name === 'duration')) {
    db.exec('ALTER TABLE tracks ADD COLUMN duration REAL')
  }
}

/**
 * Миграции по порядку. `up` получает уже открытую базу каталога и каталог
 * данных; всё, что она делает, обязано быть безопасным при повторе — профиль
 * могли прервать на середине (питание, kill), и версия тогда не записана.
 */
export const MIGRATIONS = [
  {
    version: 1,
    name: 'колонки tracks',
    up(db) {
      ensureTrackColumns(db)
    },
  },
  { version: 2, name: 'длительность записи', up: ensureTrackDuration },
]

/** Версия формата в профиле. Нет файла, нет поля, мусор — 0. */
export function readSchemaVersion({ dataDir, file } = {}) {
  const cfg = file || path.join(dataDir, 'config.json')
  let raw = ''
  try { raw = fs.readFileSync(cfg, 'utf8') } catch { return 0 }
  let json = null
  try { json = JSON.parse(raw) } catch { return 0 }
  const v = Number(json && json.schemaVersion)
  if (!Number.isFinite(v) || v < 0) return 0
  return Math.floor(v)
}

/**
 * Записать версию, не потеряв остальные поля config.json.
 *
 * Пишем атомарно (временный файл + rename): оборванная запись настроек хуже
 * отсутствия версии — человек останется без пароля Navidrome и путей.
 */
export function writeSchemaVersion({ dataDir, file, version } = {}) {
  const cfg = file || path.join(dataDir, 'config.json')
  let json = {}
  try { json = JSON.parse(fs.readFileSync(cfg, 'utf8')) } catch { json = {} }
  if (!json || typeof json !== 'object' || Array.isArray(json)) json = {}
  json.schemaVersion = Math.max(0, Math.floor(Number(version) || 0))
  fs.mkdirSync(path.dirname(cfg), { recursive: true })
  const tmp = cfg + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(json, null, 2) + '\n')
  fs.renameSync(tmp, cfg)
  return json.schemaVersion
}

/**
 * Какие миграции применить. Чистая функция — по ней тесты проверяют порядок
 * и отказ, не трогая диск.
 */
export function planMigrations(from, to = SCHEMA_VERSION, migrations = MIGRATIONS) {
  const start = Math.max(0, Math.floor(Number(from) || 0))
  const end = Math.max(0, Math.floor(Number(to) || 0))
  return migrations
    .filter((m) => m.version > start && m.version <= end)
    .sort((a, b) => a.version - b.version)
}

/**
 * Довести профиль до SCHEMA_VERSION.
 *
 * `openDb` — функция, открывающая каталог (её подставляют тесты и хаб);
 * миграция может её не получить, если база ещё не нужна.
 *
 * Возвращает { from, to, applied: [номера] }.
 * Бросает SchemaTooNewError, если профиль новее приложения.
 */
export function migrate({
  dataDir,
  openDb = null,
  log = () => {},
  // Список и целевая версия подменяются только тестами: так проверяется
  // поведение на нескольких миграциях, не выдумывая их в проде.
  migrations = MIGRATIONS,
  to = SCHEMA_VERSION,
} = {}) {
  const from = readSchemaVersion({ dataDir })
  if (from > to) throw new SchemaTooNewError(from, to)
  const todo = planMigrations(from, to, migrations)
  if (!todo.length) return { from, to: from, applied: [] }

  // База открывается один раз и только если хоть одна миграция её просит.
  let db = null
  const getDb = () => {
    if (db) return db
    db = typeof openDb === 'function' ? openDb() : null
    return db
  }

  const applied = []
  for (const m of todo) {
    log(`схема: миграция ${m.version} — ${m.name}`)
    m.up(getDb())
    // Версию пишем после каждой миграции: прерванный прогон продолжит с этой,
    // а не начнёт заново всё.
    writeSchemaVersion({ dataDir, version: m.version })
    applied.push(m.version)
  }
  return { from, to, applied }
}
