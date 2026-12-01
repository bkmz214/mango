import { test } from 'node:test';
import assert from 'node:assert/strict';
import { needsSeed, readSeedQueries, runFirstRunSeed, publicSeed, SEED_BELOW, SEED_TARGET } from './first-run-seed.mjs';

const fresh = () => { globalThis.__firstSeed = undefined; };

test('needsSeed: пустой и маленький каталог засеиваем, полный — нет', () => {
  assert.equal(needsSeed(0), true);
  assert.equal(needsSeed(150), true, 'ровно случай друга: 150 треков за сутки');
  assert.equal(needsSeed(SEED_BELOW - 1), true);
  assert.equal(needsSeed(SEED_BELOW), false);
  assert.equal(needsSeed(4731), false, 'каталог владельца не трогаем');
});

test('readSeedQueries: комментарии и пустые строки не попадают в запросы', () => {
  const q = readSeedQueries({ file: 'seeds.txt', limit: 100 });
  assert.ok(q.length > 0, 'seeds.txt в репозитории есть');
  assert.ok(q.every((s) => s && !s.startsWith('#')), 'ни комментариев, ни пустых');
  assert.ok(q.includes('hardstyle'), 'жанровый список, а не случайные слова');
});

test('readSeedQueries: без file берёт seeds.txt из корня, а не из cwd', () => {
  // Установленное приложение запускает хаб из папки установки, а в дереве
  // разработчика cwd бывает любой. Опираться на cwd нельзя.
  const q = readSeedQueries({ limit: 100 });
  assert.ok(q.length > 0, 'seeds.txt нашёлся без указания пути');
  assert.ok(!q.some((x) => x.startsWith('#')), 'комментарии отфильтрованы');
});

test('readSeedQueries: нет файла — пустой список, а не исключение', () => {
  assert.deepEqual(readSeedQueries({ file: 'нет-такого-файла.txt' }), []);
});

test('readSeedQueries: limit режет длину', () => {
  assert.equal(readSeedQueries({ file: 'seeds.txt', limit: 3 }).length, 3);
});

test('runFirstRunSeed: сначала треки, потом векторы, и оба шага видны в состоянии', async () => {
  fresh();
  const order = [];
  const res = await runFirstRunSeed({
    db: {},
    queries: ['hardstyle'],
    limit: 10,
    seed: async () => { order.push('seed'); return { added: 10, skipped: 2, failed: 0 }; },
    // Контракт embedMissing: {done, failed, remaining}.
    embed: async () => { order.push('embed'); return { done: 10, failed: 0, remaining: 0 }; },
  });
  assert.deepEqual(order, ['seed', 'embed']);
  assert.equal(res.added, 10);
  assert.equal(res.embedded, 10);
  assert.equal(res.done, true);
  assert.equal(res.running, false);
  assert.equal(res.error, '');
});

test('runFirstRunSeed: сбой эмбеддера не отменяет засев — треки остаются', async () => {
  fresh();
  const res = await runFirstRunSeed({
    db: {},
    queries: ['phonk'],
    seed: async () => ({ added: 40, skipped: 0, failed: 1 }),
    embed: async () => { throw new Error('эмбеддер 503'); },
  });
  assert.equal(res.added, 40, 'треки уже в каталоге');
  assert.match(res.error, /векторы/);
  assert.equal(res.done, true);
});

test('runFirstRunSeed: сбой засева — ошибка в состоянии, а не исключение наружу', async () => {
  fresh();
  const res = await runFirstRunSeed({
    db: {},
    queries: [],
    seed: async () => { throw new Error('iTunes не ответил'); },
    embed: async () => ({ embedded: 0 }),
  });
  assert.match(res.error, /iTunes/);
  assert.equal(res.running, false);
  assert.equal(res.done, true);
});

test('runFirstRunSeed: второй запуск поверх идущего не стартует заново', async () => {
  fresh();
  let calls = 0;
  let release;
  const gate = new Promise((r) => { release = r; });
  const first = runFirstRunSeed({
    db: {},
    queries: ['a'],
    seed: async () => { calls += 1; await gate; return { added: 1, skipped: 0, failed: 0 }; },
    embed: null,
  });
  const second = await runFirstRunSeed({
    db: {},
    queries: ['a'],
    seed: async () => { calls += 1; return { added: 1, skipped: 0, failed: 0 }; },
    embed: null,
  });
  assert.equal(second.already, true);
  release();
  await first;
  assert.equal(calls, 1, 'засев прошёл ровно один раз');
});

test('publicSeed: числа и булевы в том виде, в каком их ждёт фронт', () => {
  fresh();
  const s = publicSeed();
  assert.equal(typeof s.running, 'boolean');
  assert.equal(typeof s.added, 'number');
  assert.equal(s.phase, '');
  assert.ok(SEED_TARGET > SEED_BELOW, 'цель больше порога, иначе засев бессмысленен');
});

test('runFirstRunSeed: счётчик векторов растёт во время работы, а не после', async () => {
  fresh();
  let mid = 0;
  const run = runFirstRunSeed({
    db: {},
    queries: ['a'],
    seed: async () => ({ added: 20, skipped: 0, failed: 0 }),
    // Эмбеддер отдаёт прогресс порциями: именно по нему фронт рисует полосу.
    embed: async (_db, { onProgress }) => {
      onProgress(7);
      mid = publicSeed().embedded;
      onProgress(20);
      return { done: 20, failed: 0, remaining: 0 };
    },
  });
  const res = await run;
  assert.equal(mid, 7, 'середина работы видна снаружи');
  assert.equal(res.embedded, 20);
  assert.equal(res.phase, 'done');
});
