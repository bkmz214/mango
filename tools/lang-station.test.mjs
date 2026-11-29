// Тест языкового фильтра станций: «Русское» не должно отдавать английское.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openCatalog, upsertTrack, setVector } from './catalog.mjs';
import { rankCatalog } from './wave-catalog.mjs';
import { trackLang } from './lang.mjs';

function makeMixedCatalog() {
  const dir = mkdtempSync(join(tmpdir(), 'langst-'));
  const db = openCatalog(join(dir, 'catalog.db'));
  const ru = ['Дора — Не игра', 'MIA BOYKA — Экспонат', 'STAKILLAZ — я не счастлив', 'HIRO — Особа крутая'];
  const en = ['RL Grime — Core', 'Nightcore — Drifters', 'Barber — Go Loco', 'Zeds Dead — Hadouken'];
  let i = 0;
  for (const line of [...ru, ...en]) {
    const [artist, title] = line.split(' — ');
    const { id } = upsertTrack(db, { deezer_id: 'it:lg:' + i, artist, title, preview_url: 'http://p/' + i + '.m4a' });
    // Векторы одинаковые: фильтр должен решать, а не косинус.
    const v = new Float32Array(16);
    v[0] = 1;
    v[(i % 4) + 1] = 0.01 * i;
    setVector(db, id, v);
    i += 1;
  }
  return { db, dir };
}

const profile = Float32Array.from([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

test('rankCatalog: langs=["ru"] отдаёт только русские треки', () => {
  const { db, dir } = makeMixedCatalog();
  try {
    const out = rankCatalog(db, { profile, limit: 4, excludeIds: new Set(), langs: ['ru'] });
    assert.equal(out.length, 4);
    for (const t of out) assert.equal(trackLang(t.artist, t.title), 'ru', `${t.artist} — ${t.title}`);
  } finally {
    // db.close обязателен: без него файл базы держится и rm падает EPERM.
    db.close?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('rankCatalog: langs=["en"] отдаёт только английские треки', () => {
  const { db, dir } = makeMixedCatalog();
  try {
    const out = rankCatalog(db, { profile, limit: 4, excludeIds: new Set(), langs: ['en'] });
    assert.equal(out.length, 4);
    for (const t of out) assert.equal(trackLang(t.artist, t.title), 'en');
  } finally {
    // db.close обязателен: без него файл базы держится и rm падает EPERM.
    db.close?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('rankCatalog: без langs фильтра нет — в выдаче оба языка', () => {
  const { db, dir } = makeMixedCatalog();
  try {
    const out = rankCatalog(db, { profile, limit: 8, excludeIds: new Set() });
    const langs = new Set(out.map((t) => trackLang(t.artist, t.title)));
    assert.ok(langs.has('ru') && langs.has('en'), 'ожидались оба языка, пришли: ' + [...langs].join(','));
  } finally {
    // db.close обязателен: без него файл базы держится и rm падает EPERM.
    db.close?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('rankCatalog: языковой фильтр работает и в многопрофильной ветке', () => {
  // Живой баг: станция «Русское» отдавала весь каталог, потому что
  // многопрофильная ветка вызывала rankCatalog без langs.
  const { db, dir } = makeMixedCatalog();
  try {
    const a = Float32Array.from([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const b = Float32Array.from([0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const profiles = [{ vec: a, share: 0.5, evidence: 5 }, { vec: b, share: 0.5, evidence: 5 }];
    const out = rankCatalog(db, { profile: a, profiles, limit: 4, excludeIds: new Set(), langs: ['ru'] });
    assert.equal(out.length, 4);
    for (const t of out) assert.equal(trackLang(t.artist, t.title), 'ru', `${t.artist} — ${t.title}`);
  } finally {
    // db.close обязателен: без него файл базы держится и rm падает EPERM.
    db.close?.();
    rmSync(dir, { recursive: true, force: true });
  }
});
