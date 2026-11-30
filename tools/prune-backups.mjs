// Ротация бэкапов в data/: держим N последних, остальные удаляем.
//
// Зачем: каждый прогон по каталогу начинается с `cp data/catalog.db
// data/catalog.db.bak-<что-тестируем>`, а удалять их некому. За месяц накопилось
// 16 файлов по 22 МБ — 221 МБ из 346 МБ всей папки data/.
//
// По умолчанию ничего не удаляет: печатает, что сделал бы. Удаление — с --apply.
// Это данные владельца, и скрипт, который молча их стирает, не должен
// запускаться случайным `node tools/...`.
//
// Побочные файлы SQLite (-shm, -wal) удаляются вместе со своим бэкапом:
// без основной базы они бесполезны, а с ней уже не нужны.
import { readdirSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

export const KEEP_DEFAULT = 3;

/**
 * К какому файлу относится бэкап: catalog.db.bak-x -> catalog.db.
 *
 * Нужно, потому что квота «держи N» считается ПО КАЖДОМУ файлу, а не на всю папку.
 * Глобальная квота стирала бы единственный бэкап library-vectors.json только
 * потому, что рядом лежат десять свежих бэкапов catalog.db — а это разные данные.
 */
export function baseOfBackup(name) {
  const m = /^(.*?)\.bak[\d-]*-/.exec(name) || /^(.*?)\.bak\d*$/.exec(name);
  return m ? m[1] : name;
}

/** Бэкап ли это: `<имя>.<расширение>.bak-<метка>` или `….bak2-…`. */
export function isBackupName(name) {
  return /\.bak[\d-]*-/.test(name) || /\.bak$/.test(name);
}

/** Побочный файл SQLite: журнал или разделяемая память рядом с базой. */
export function isSidecarName(name) {
  return /-(shm|wal|journal)$/.test(name);
}

/**
 * Раскладывает список имён в группы «бэкап + его побочные файлы».
 * Побочный файл без своего бэкапа — отдельная группа: он тоже мусор.
 */
export function groupBackups(names) {
  // Порядок важен: файл вроде catalog.db.bak-x-shm подходит и под isBackupName
  // (в имени есть .bak-), поэтому побочные файлы отделяются ПЕРВЫМИ. Иначе они
  // считались бы самостоятельными бэкапами и висели бы после удаления своей базы.
  const sidecars = names.filter((n) => isSidecarName(n)).sort();
  const backups = names.filter((n) => !isSidecarName(n) && isBackupName(n)).sort();
  const groups = backups.map((name) => ({ name, files: [name] }));
  const orphan = []
  for (const sc of sidecars) {
    // `catalog.db.bak-x-shm` относится к `catalog.db.bak-x`
    const base = sc.replace(/-(shm|wal|journal)$/, '');
    const g = groups.find((x) => x.name === base);
    if (g) g.files.push(sc);
    else orphan.push(sc);
  }
  return { groups, orphan };
}

/**
 * Что удалить: всё, кроме `keep` самых свежих групп.
 * @param {{name: string, files: string[], mtimeMs: number}[]} groups
 */
export function planPrune(groups, keep = KEEP_DEFAULT) {
  // Квота на каждый файл отдельно: три свежих catalog.db и три свежих
  // library-vectors.json, а не «три на всю папку».
  const keepN = Math.max(0, Number(keep) || 0);
  const byBase = new Map();
  for (const g of groups) {
    const base = baseOfBackup(g.name);
    if (!byBase.has(base)) byBase.set(base, []);
    byBase.get(base).push(g);
  }
  const kept = [];
  const removed = [];
  for (const list of byBase.values()) {
    const sorted = [...list].sort((a, b) => b.mtimeMs - a.mtimeMs);
    kept.push(...sorted.slice(0, keepN));
    removed.push(...sorted.slice(keepN));
  }
  return { keep: kept, remove: removed };
}

/**
 * Проход по папке. Возвращает отчёт; при apply=true действительно удаляет.
 */
export function pruneBackups(dir, { keep = KEEP_DEFAULT, apply = false } = {}) {
  let names;
  try {
    names = readdirSync(dir);
  } catch (e) {
    return { error: String((e && e.message) || e), kept: [], removed: [], freedBytes: 0 };
  }
  const { groups, orphan } = groupBackups(names);
  // Побочный файл без своего бэкапа удаляем вместе с остальным мусором:
  // без основной базы он бесполезен, и в квоту «держи N» не входит.
  const withTime = groups.map((g) => {
    let mtimeMs = 0;
    let bytes = 0;
    for (const f of g.files) {
      try {
        const st = statSync(join(dir, f));
        mtimeMs = Math.max(mtimeMs, st.mtimeMs);
        bytes += st.size;
      } catch { /* файл исчез между чтением и stat */ }
    }
    return { ...g, mtimeMs, bytes };
  });
  const { keep: kept, remove } = planPrune(withTime, keep);
  let freedBytes = 0;
  const removed = [];
  if (apply) {
    for (const g of remove) {
      for (const f of g.files) {
        try {
          unlinkSync(join(dir, f));
          removed.push(f);
        } catch { /* занят — пропускаем, следующий прогон доберёт */ }
      }
      freedBytes += g.bytes;
    }
    for (const f of orphan) {
      try {
        unlinkSync(join(dir, f));
        removed.push(f);
      } catch { /* занят */ }
    }
  } else {
    for (const g of remove) removed.push(...g.files);
    removed.push(...orphan);
    freedBytes = remove.reduce((a, g) => a + g.bytes, 0);
  }
  return {
    kept: kept.map((g) => ({ name: g.name, files: g.files, bytes: g.bytes })),
    removed,
    freedBytes,
    orphan,
  };
}

const isMain = process.argv[1] && process.argv[1].endsWith('prune-backups.mjs');
if (isMain) {
  const args = process.argv.slice(2);
  const num = (name, def) => {
    const i = process.argv.indexOf(name);
    return i > 0 && process.argv[i + 1] ? Number(process.argv[i + 1]) : def;
  };
  const dirIdx = process.argv.indexOf('--dir');
  const dir = dirIdx > 0 && process.argv[dirIdx + 1] ? process.argv[dirIdx + 1] : 'data';
  const keep = num('--keep', KEEP_DEFAULT);
  const apply = args.includes('--apply');
  const r = pruneBackups(dir, { keep, apply });
  if (r.error) {
    console.error('ошибка:', r.error);
    process.exit(1);
  }
  const mb = (n) => (n / 1024 / 1024).toFixed(1) + ' МБ';
  console.log(`папка: ${dir} | держим: ${keep}`);
  console.log('оставляю:');
  for (const g of r.kept) console.log('  ', g.name, '(' + mb(g.bytes) + ')');
  console.log(apply ? 'удалено:' : 'будет удалено (--apply, чтобы удалить):');
  for (const f of r.removed) console.log('  ', f);
  console.log(apply ? 'освобождено:' : 'освободится:', mb(r.freedBytes));
}
