// Уборка кэшей Mango Music. По умолчанию — только показывает, что удалил бы.
//
//   node tools/housekeeping.mjs                 dry-run: что и сколько освободится
//   node tools/housekeeping.mjs --apply         удалить
//   node tools/housekeeping.mjs --apply --embed-days 30
//
// Что чистится:
//   .tmp/embed-cache   — JSON с вектором на каждый трек; растёт с каждым новым треком
//   .tmp/audio/yt      — скачанные треки (в хабе тоже есть LRU, это страховка на офлайн)
//   .tmp/bench-*.db    — синтетические каталоги от замеров (сотни МБ)
//   data/yt-resolve.json — протухшие резолвы роликов (TTL 30 дней)
// Векторы в data/catalog.db НЕ трогаются: это карта музыки, без неё треки невидимы волне.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadResolveCache, saveResolveCache } from './yt-resolve.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KB = 1024;
const MB = 1024 * KB;
const DAY = 24 * 3600 * 1000;

export const DEFAULTS = {
  embedCacheMb: 2048, // ~180k треков по 11 КБ
  embedDays: 120, // старше — вряд ли понадобится снова
  audioMb: 4000,
  benchDb: true,
};

/** Какие файлы удалить, чтобы уложиться в потолок. Чистая функция — на ней тест. */
export function pickVictims(files, { capBytes, maxAgeMs = Infinity, now = Date.now() }) {
  const kept = [];
  const doomed = [];
  for (const f of files) {
    if (now - f.mtime > maxAgeMs) doomed.push(f);
    else kept.push(f);
  }
  let total = kept.reduce((a, f) => a + f.size, 0);
  if (total > capBytes) {
    kept.sort((a, b) => a.mtime - b.mtime); // сначала самые старые
    for (const f of kept) {
      if (total <= capBytes * 0.85) break;
      doomed.push(f);
      total -= f.size;
    }
  }
  return doomed;
}

function listFiles(dir, recursive = false) {
  const out = [];
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (recursive) out.push(...listFiles(p, true));
      continue;
    }
    try {
      const st = fs.statSync(p);
      out.push({ path: p, size: st.size, mtime: st.mtimeMs });
    } catch { /* файл исчез — не наша проблема */ }
  }
  return out;
}

function human(bytes) {
  if (bytes > MB) return `${(bytes / MB).toFixed(1)} МБ`;
  return `${Math.round(bytes / KB)} КБ`;
}

function report(name, doomed, apply) {
  const bytes = doomed.reduce((a, f) => a + f.size, 0);
  if (!doomed.length) { console.log(`${name}: чисто`); return 0 }
  let freed = 0;
  if (apply) {
    for (const f of doomed) {
      try { fs.rmSync(f.path, { force: true }); freed += f.size } catch { /* занят — пропускаем */ }
    }
  }
  console.log(`${name}: ${doomed.length} файл(ов), ${human(bytes)}${apply ? ` — удалено ${human(freed)}` : ' (dry-run)'}`);
  return apply ? freed : 0;
}

function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const num = (name, fallback) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? Number(args[i + 1]) : fallback;
  };
  const embedMb = num('embed-mb', DEFAULTS.embedCacheMb);
  const embedDays = num('embed-days', DEFAULTS.embedDays);
  const audioMb = num('audio-mb', DEFAULTS.audioMb);
  const now = Date.now();

  console.log(apply ? 'уборка: удаляю' : 'уборка: dry-run (добавь --apply)');
  let freed = 0;

  const embedDir = path.join(ROOT, '.tmp', 'embed-cache');
  freed += report(
    'кэш эмбеддера',
    pickVictims(listFiles(embedDir), { capBytes: embedMb * MB, maxAgeMs: embedDays * DAY, now }),
    apply,
  );

  const audioDir = path.join(ROOT, '.tmp', 'audio', 'yt');
  freed += report('скачанные треки (yt)', pickVictims(listFiles(audioDir), { capBytes: audioMb * MB, now }), apply);

  if (DEFAULTS.benchDb) {
    const tmp = path.join(ROOT, '.tmp');
    const bench = listFiles(tmp).filter((f) => /bench-catalog-\d+\.db(-wal|-shm)?$/.test(f.path));
    freed += report('мусор от замеров', bench, apply);
  }

  // Протухшие резолвы роликов: TTL уже фильтрует при чтении, здесь подчищаем файл.
  const resolveFile = path.join(ROOT, 'data', 'yt-resolve.json');
  try {
    const raw = JSON.parse(fs.readFileSync(resolveFile, 'utf8'));
    const fresh = loadResolveCache(resolveFile);
    const stale = Object.keys(raw).length - Object.keys(fresh).length;
    if (stale > 0) {
      console.log(`резолвы роликов: протухших ${stale}${apply ? ' — вычищено' : ' (dry-run)'}`);
      if (apply) saveResolveCache(resolveFile, fresh);
    } else console.log('резолвы роликов: чисто');
  } catch { console.log('резолвы роликов: нет файла') }

  if (apply) console.log(`итого освобождено: ${human(freed)}`);
}

if (process.argv[1] && process.argv[1].endsWith('housekeeping.mjs')) main();
