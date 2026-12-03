import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openCatalog, upsertTrack, setVector } from './catalog.mjs';
import { matrixFor, forgetMatrix } from './vector-cache.mjs';
import { rankCatalog } from './wave-catalog.mjs';

/**
 * Ось станции приходит в rankCatalog УЖЕ центрированной: она построена как
 * сумма строк матрицы, а строки центрируются при сборке. Повторное
 * центрирование — ошибка: на реальном каталоге axis · mean = -0.24, то есть
 * ось не ортогональна среднему, и вычитание разворачивает направление
 * (косинус 0.895 с исходным, топ-20 совпадает на 15 из 20).
 *
 * Сырые векторы (плейлист, онлайн-трек) центрировать по-прежнему нужно —
 * флаг seedCentered оставляет это поведение по умолчанию.
 */

function freshDb(name) {
  const p = join(tmpdir(), `mango-seedcentered-${name}-${process.pid}.db`);
  for (const f of [p, `${p}-wal`, `${p}-shm`]) rmSync(f, { force: true });
  return openCatalog(p);
}

function add(db, artist, title, vec) {
  const { id } = upsertTrack(db, { artist, title, preview_url: 'http://e/x.mp3' });
  setVector(db, id, vec, 'test');
  return id;
}

/** Каталог с явным общим направлением: без него центрирование незаметно. */
function buildCatalog(name) {
  const db = freshDb(name);
  // Общее направление у всех: mean будет заметно ненулевым.
  add(db, 'Anchor', 'a1', [1, 1, 0]);
  add(db, 'Anchor', 'a2', [1, 1, 0]);
  add(db, 'Anchor', 'a3', [1, 1, 0]);
  // Два различимых трека: один по оси X, другой по оси Y.
  add(db, 'X', 'x', [1, 0, 0]);
  add(db, 'Y', 'y', [0, 1, 0]);
  forgetMatrix(db);
  return db;
}

/** Вектор, который уже лежит в центрированном пространстве матрицы. */
function centeredSeed(db, weights) {
  const m = matrixFor(db, { maxAgeMs: 0 });
  const out = new Float32Array(m.dim);
  for (let i = 0; i < m.count; i += 1) {
    const off = i * m.dim;
    for (let k = 0; k < m.dim; k += 1) out[k] += m.mat[off + k] * weights[i];
  }
  let norm = 0;
  for (const v of out) norm += v * v;
  norm = Math.sqrt(norm) || 1;
  for (let k = 0; k < out.length; k += 1) out[k] /= norm;
  return out;
}

test('seedCentered: ось проходит без повторного центрирования', () => {
  const db = buildCatalog('axis');
  const m = matrixFor(db, { maxAgeMs: 0 });
  // Затравка — ровно то, что даёт ось: сумма центрированных строк.
  const seed = centeredSeed(db, [0, 0, 0, 1, 0]);
  const res = rankCatalog(db, { profile: seed, limit: 5, seedCentered: true });
  assert.ok(res.length > 0, 'выдача не пустая');
  // Первым должен идти трек, максимально близкий к затравке напрямую.
  const top = res[0];
  assert.equal(top.artist, 'X', `первым идёт ${top.artist}, а не трек по оси затравки`);
});

test('seedCentered: без флага затравка центрируется, с флагом — нет', () => {
  const db = buildCatalog('raw');
  const m = matrixFor(db, { maxAgeMs: 0 });
  const seed = centeredSeed(db, [0, 0, 0, 1, 0]);
  // Прямой косинус затравки к строке X — эталон режима «как есть».
  const xi = m.meta.findIndex((r) => r.artist === 'X');
  const off = xi * m.dim;
  let direct = 0;
  let n1 = 0;
  let n2 = 0;
  for (let k = 0; k < m.dim; k += 1) {
    direct += seed[k] * m.mat[off + k];
    n1 += seed[k] * seed[k];
    n2 += m.mat[off + k] * m.mat[off + k];
  }
  direct /= Math.sqrt(n1) * Math.sqrt(n2) || 1;
  const withFlag = rankCatalog(db, { profile: seed, limit: 5, seedCentered: true });
  const topWith = withFlag.find((r) => r.artist === 'X');
  assert.ok(topWith, 'X должен быть в выдаче');
  assert.ok(
    Math.abs(topWith.score - direct) < 0.05,
    `с флагом оценка должна быть прямым косинусом: ${topWith.score} против ${direct}`,
  );
  // Без флага затравка уходит в centerVector, и оценка меняется.
  const without = rankCatalog(db, { profile: seed, limit: 5 });
  const topWithout = without.find((r) => r.artist === 'X');
  assert.ok(topWithout, 'X должен быть и в обычной выдаче');
  assert.ok(
    Math.abs(topWithout.score - direct) > 0.01,
    `без флага оценка должна отличаться от прямого косинуса: ${topWithout.score} против ${direct}`,
  );
});

test('seedCentered: флаг не ломает обычный профиль из истории', () => {
  const db = buildCatalog('nofag');
  // Профиль без флага — обычный путь: центрируется, выдача есть.
  const res = rankCatalog(db, { profile: new Float32Array([1, 0, 0]), limit: 3 });
  assert.ok(Array.isArray(res), 'возвращает массив');
  assert.ok(res.length > 0, 'выдача не пустая');
});

test('seedCentered: пустая затравка не падает', () => {
  const db = buildCatalog('empty');
  assert.doesNotThrow(() => rankCatalog(db, { profile: null, limit: 3, seedCentered: true }));
  const res = rankCatalog(db, { profile: null, limit: 3, seedCentered: true });
  assert.ok(Array.isArray(res));
});

test('seedCentered: вырожденная затравка откатывается на сырую', () => {
  const db = buildCatalog('degen');
  // Нулевой вектор: centerVector вернёт нули, rankCatalog обязан откатиться,
  // а не выдать NaN в оценках.
  const res = rankCatalog(db, { profile: new Float32Array([0, 0, 0]), limit: 3, seedCentered: true });
  assert.ok(Array.isArray(res));
  for (const r of res) assert.ok(Number.isFinite(r.score), `оценка должна быть числом, а не ${r.score}`);
});
