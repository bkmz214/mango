import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openCatalog, upsertTrack, setVector } from './catalog.mjs';
import { rankCatalog } from './wave-catalog.mjs';

/**
 * Ползунок новизны: что он обязан делать.
 *
 * Замер на настоящем каталоге (4731 трек, 300 показов на уровень) до правки:
 * 73 / 77 / 112 / 132 уникальных трека при новизне 0 / 0.3 / 0.6 / 1. То есть
 * дефолтные 0.3 почти не отличались от нуля, а каталог покрывался на 3%.
 *
 * Две причины, обе здесь и проверяются:
 *   1) T = nv²·0.05 при разбросе оценок 0.85 — это exp(−17), то есть argmax;
 *   2) окно по соли срабатывало при ЛЮБОЙ новизне и срезало пул до 66 треков.
 *
 * После правки: 73 / 135 / 195 / 220. Тесты держат и монотонность, и то, что
 * нулевая новизна осталась детерминированной.
 */

function makeCatalog(n = 240) {
  const dir = mkdtempSync(join(tmpdir(), 'novelty-'));
  const db = openCatalog(join(dir, 'catalog.db'));
  for (let i = 0; i < n; i += 1) {
    const { id } = upsertTrack(db, {
      deezer_id: 'it:' + i,
      artist: 'Artist ' + (i % 40),
      title: 'Track ' + i,
      preview_url: 'http://p/' + i + '.m4a',
      popularity: i,
    });
    // Векторы с осмысленным разбросом: без него температура не на что не влияет.
    const v = new Float32Array(16);
    for (let k = 0; k < 16; k += 1) v[k] = Math.cos((i + 1) * (k + 1) * 0.07) + (i % 5) * 0.1;
    setVector(db, id, v);
  }
  return { db, dir };
}

/** Сколько уникальных треков выдаёт каталог за N прогонов с разными солями. */
function uniqueOver(db, { novelty, runs = 12, limit = 20, profile }) {
  const seen = new Set();
  for (let salt = 1; salt <= runs; salt += 1) {
    const res = rankCatalog(db, { profile, limit, novelty, salt });
    for (const r of res) seen.add(r.artist + ' — ' + r.title);
  }
  return seen.size;
}

const PROFILE = (() => {
  const v = new Float32Array(16);
  for (let k = 0; k < 16; k += 1) v[k] = Math.cos((k + 1) * 0.9);
  return v;
})();

test('новизна 0: одна соль — одна и та же выдача', () => {
  const { db, dir } = makeCatalog();
  try {
    const a = rankCatalog(db, { profile: PROFILE, limit: 10, novelty: 0, salt: 7 });
    const b = rankCatalog(db, { profile: PROFILE, limit: 10, novelty: 0, salt: 7 });
    assert.deepEqual(a.map((r) => r.title), b.map((r) => r.title), 'выдача должна быть воспроизводимой');
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }); }
});

test('новизна 0: разные соли дают разные наборы (окно по соли работает)', () => {
  const { db, dir } = makeCatalog();
  try {
    const a = rankCatalog(db, { profile: PROFILE, limit: 10, novelty: 0, salt: 1 });
    const b = rankCatalog(db, { profile: PROFILE, limit: 10, novelty: 0, salt: 2 });
    assert.notDeepEqual(a.map((r) => r.title), b.map((r) => r.title), 'соль должна сдвигать окно');
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }); }
});

test('новизна растёт — покрытие не падает (монотонность)', () => {
  // Именно это было сломано: quad-кривая давала при 0.3 меньше треков, чем при 0.
  const { db, dir } = makeCatalog();
  try {
    const levels = [0, 0.3, 0.6, 1];
    const counts = levels.map((novelty) => uniqueOver(db, { novelty, profile: PROFILE }));
    for (let k = 1; k < counts.length; k += 1) {
      assert.ok(
        counts[k] >= counts[k - 1],
        `новизна ${levels[k]} дала ${counts[k]} уникальных, а ${levels[k - 1]} — ${counts[k - 1]}`,
      );
    }
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }); }
});

test('новизна 1 заметно расширяет выдачу против нуля', () => {
  const { db, dir } = makeCatalog();
  try {
    const zero = uniqueOver(db, { novelty: 0, profile: PROFILE });
    const full = uniqueOver(db, { novelty: 1, profile: PROFILE });
    assert.ok(
      full > zero * 1.5,
      `новизна 1 должна дать хотя бы в полтора раза больше треков: ${zero} → ${full}`,
    );
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }); }
});

test('новизна не обнуляет вкус: при 0.3 выдача ещё близка к профилю', () => {
  // Ползунок раздвигает вкус, но не выбрасывает его. Медиана близости при
  // дефолтных 0.3 на реальном каталоге падала с 0.565 всего до 0.563.
  const { db, dir } = makeCatalog();
  try {
    const zero = rankCatalog(db, { profile: PROFILE, limit: 20, novelty: 0, salt: 1 });
    const soft = rankCatalog(db, { profile: PROFILE, limit: 20, novelty: 0.3, salt: 1 });
    const avg = (list) => list.reduce((s, r) => s + (Number(r.score) || 0), 0) / list.length;
    const drop = avg(zero) - avg(soft);
    assert.ok(
      drop < 0.15,
      `на дефолтной новизне вкус не должен проваливаться: средняя упала на ${drop.toFixed(3)}`,
    );
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }); }
});

test('новизна выше нуля: мягкий сэмплинг, а не argmax', () => {
  // При T, привязанной к разбросу, одна и та же соль при новизне 1 обязана
  // давать другой набор, чем при 0, — иначе температура всё ещё нулевая.
  const { db, dir } = makeCatalog();
  try {
    const strict = rankCatalog(db, { profile: PROFILE, limit: 20, novelty: 0, salt: 3 });
    const loose = rankCatalog(db, { profile: PROFILE, limit: 20, novelty: 1, salt: 3 });
    assert.notDeepEqual(
      strict.map((r) => r.title),
      loose.map((r) => r.title),
      'при новизне 1 softmax должен переставлять выдачу',
    );
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }); }
});

test('новизна: значения вне 0..1 не ломают выдачу', () => {
  const { db, dir } = makeCatalog();
  try {
    for (const novelty of [-1, 2, NaN, undefined]) {
      const res = rankCatalog(db, { profile: PROFILE, limit: 5, novelty, salt: 1 });
      assert.equal(res.length, 5, `новизна ${novelty} должна дать 5 треков`);
      for (const r of res) assert.ok(Number.isFinite(r.score), 'оценка должна быть числом');
    }
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }); }
});

/**
 * Воспроизводимость на дефолтной новизне. Замер до правки: два запроса с
 * одной солью при novelty=0.3 совпадали на 18 из 20 — выборка шла через
 * Math.random(), хотя вся остальная соль была детерминированной.
 * Это не косметика: без неё «обновилось» и «сломалось» не различить, а
 * wave-eval нельзя сравнивать между прогонами.
 */
test('новизна 0.3: одна соль — один и тот же список', () => {
  const { db, dir } = makeCatalog();
  try {
    const a = rankCatalog(db, { profile: PROFILE, limit: 20, novelty: 0.3, salt: 7 });
    const b = rankCatalog(db, { profile: PROFILE, limit: 20, novelty: 0.3, salt: 7 });
    assert.deepEqual(a.map((r) => r.title), b.map((r) => r.title));
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }); }
});

test('новизна 0.3: разные соли дают разные списки', () => {
  const { db, dir } = makeCatalog();
  try {
    const a = rankCatalog(db, { profile: PROFILE, limit: 20, novelty: 0.3, salt: 1 });
    const b = rankCatalog(db, { profile: PROFILE, limit: 20, novelty: 0.3, salt: 2 });
    assert.notDeepEqual(a.map((r) => r.title), b.map((r) => r.title));
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }); }
});
