// tools/make-catalog-seed.mjs — компактный каталог для первого запуска.
//
// Установщик кладёт готовый catalog-seed.db рядом с exe. Hub копирует его в
// профиль, только если своей базы ещё нет: тогда мастер вкуса сразу видит все
// жанры, а первая волна собирается без многочасового холодного эмбеддинга.
//
// Исходный каталог (data/catalog.db) не изменяется: читаем его временную копию
// вместе с WAL и сохраняем чистый снимок через VACUUM INTO.
//
//   node tools/make-catalog-seed.mjs [--db data/catalog.db] [--out catalog-seed.db]

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)
const arg = (name, fallback) => {
  const i = argv.indexOf('--' + name)
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback
}

export function makeCatalogSeed({ db = path.join(ROOT, 'data', 'catalog.db'), out = path.join(ROOT, 'catalog-seed.db') } = {}) {
  const source = path.resolve(db)
  const target = path.resolve(out)
  if (!fs.existsSync(source)) throw new Error('нет каталога: ' + source)

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mango-catalog-seed-'))
  const copy = path.join(tmp, 'catalog.db')
  try {
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(source + suffix)) fs.copyFileSync(source + suffix, copy + suffix)
    }
    const snap = new DatabaseSync(copy)
    try {
      snap.exec('DELETE FROM catalog_schedule')
      fs.rmSync(target, { force: true })
      snap.prepare('VACUUM INTO ?').run(target.replace(/\\/g, '/'))
    } finally {
      snap.close()
    }
    const check = new DatabaseSync(target, { readOnly: true })
    let tracks = 0, vectors = 0
    try {
      tracks = check.prepare('SELECT COUNT(*) AS n FROM tracks').get().n
      vectors = check.prepare('SELECT COUNT(*) AS n FROM vectors').get().n
    } finally {
      check.close()
    }
    return { target, tracks, vectors, bytes: fs.statSync(target).size }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const res = makeCatalogSeed({ db: arg('db', path.join(ROOT, 'data', 'catalog.db')), out: arg('out', path.join(ROOT, 'catalog-seed.db')) })
  console.log(`каталог-заготовка: ${res.target} (${res.tracks} треков, ${res.vectors} векторов, ${(res.bytes / 1048576).toFixed(1)} МБ)`)
}
