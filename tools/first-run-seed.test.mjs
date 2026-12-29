import { test } from 'node:test';
import assert from 'node:assert/strict';
import { needsSeed, readSeedQueries, runFirstRunSeed, publicSeed, seedState, SEED_BELOW, SEED_TARGET, SEED_FIRST, SEED_USABLE, SEED_FIRST_SEC, firstPassFor, parseSeedSections, pickBalancedQueries, readSeedSections } from './first-run-seed.mjs';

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
  assert.equal(readSeedQueries({ file: 'seeds.txt', limit: 3 }).length, 3);
});

test('readSeedQueries: limit < total берёт жанры равномерно, а не весь верх электроники', () => {
  const q = readSeedQueries({ file: 'seeds.txt', limit: 12 });
  assert.equal(q.length, 12);
  assert.ok(q.includes('hardtekk'), 'первая секция представлена');
  assert.ok(q.includes('indie rock'), 'рок попал в первые 12');
  assert.ok(q.includes('hip hop'), 'рэп попал в первые 12');
  assert.ok(q.includes('pop') || q.includes('soul'), 'поп/соул попал в первые 12');
  assert.ok(q.includes('classical'), 'классика попала в первые 12');
});

test('pickBalancedQueries: preferred ставит выбранные жанры в начало round-robin', () => {
  const sections = readSeedSections({ file: 'seeds.txt' });
  const q = pickBalancedQueries(sections, 9, ['рок', 'рэп']);
  assert.equal(q[0], 'indie rock', 'секция рок идёт первой в ротации');
  assert.equal(q[1], 'hip hop', 'секция рэпа идёт следом');
  assert.equal(q[2], 'alt rock', 'preferred-секции повторяются в начале каждого круга');
  assert.equal(q[3], 'underground hip hop', 'вторая preferred-секция тоже повторяется');
  const sections2 = parseSeedSections('# a\na1\na2\n# b\nb1\nb2\n');
  assert.deepEqual(pickBalancedQueries(sections2, 4), ['a1', 'b1', 'a2', 'b2']);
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
    limit: 40,
    seed: async () => ({ added: 40, skipped: 0, failed: 1 }),
    embed: async () => { throw new Error('эмбеддер 503'); },
  });
  assert.equal(res.added, 40, 'треки уже в каталоге');
  assert.match(res.error, /векторы/);
  assert.equal(res.done, true);
});

test('runFirstRunSeed: неполный результат со сбоями объясняет, почему каталог не готов', async () => {
  for (const [done, failed, remaining, error] of [[0, 3, 1, true], [0, 0, 1, false], [SEED_USABLE, 3, 1, false]]) {
    fresh();
    const res = await runFirstRunSeed({
      db: {}, queries: ['fixture'], limit: 1,
      seed: async () => ({ added: 1, skipped: 0, failed: 0 }),
      embed: async () => ({ done, failed, remaining }),
    });
    assert.equal(res.done, true);
    assert.equal(res.usable, done >= SEED_USABLE);
    assert.equal(/векторы/.test(res.error), error);
  }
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
    limit: 1,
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
    limit: 20,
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

test('два прохода: сначала широко и мало, потом добираем глубину', async () => {
  fresh();
  const calls = [];
  const res = await runFirstRunSeed({
    db: {},
    queries: ['a', 'b'],
    limit: 1000,
    firstPass: 200,
    firstPerQuery: 5,
    perQuery: 25,
    seed: async (_db, o) => {
      calls.push({ perQuery: o.perQuery, limit: o.limit });
      // Проход 1 даёт 200, проход 2 добирает остаток до 1000.
      return { added: o.limit, skipped: 0, failed: 0 };
    },
    embed: async () => ({ done: 200, failed: 0, remaining: 0 }),
  });
  assert.deepEqual(calls[0], { perQuery: 5, limit: 200 }, 'первый проход — понемногу с каждого жанра');
  assert.deepEqual(calls[1], { perQuery: 25, limit: 800 }, 'второй проход добирает остаток');
  assert.equal(res.added, 1000);
  assert.equal(res.done, true);
})

test('два прохода: каталог рабочий уже после первого, не дожидаясь второго', async () => {
  fresh();
  let usableMidway = false;
  await runFirstRunSeed({
    db: {},
    queries: ['a'],
    limit: 1000,
    firstPass: 200,
    seed: async (_db, o) => ({ added: o.limit, skipped: 0, failed: 0 }),
    embed: async () => {
      // Снаружи видно, что волну уже можно строить, пока идёт добивка.
      usableMidway = publicSeed().usable;
      return { done: 200, failed: 0, remaining: 0 };
    },
  });
  assert.equal(usableMidway, true, 'после первого прохода каталог уже рабочий')
})

test('usable: 100 векторов — порог, ниже каталог ещё не рабочий', async () => {
  fresh();
  const res = await runFirstRunSeed({
    db: {},
    queries: ['a'],
    limit: 50,
    seed: async () => ({ added: 50, skipped: 0, failed: 0 }),
    embed: async () => ({ done: 50, failed: 0, remaining: 0 }),
  })
  assert.equal(res.usable, false, 'на 50 векторах волна ещё пустая')
})

test('ratePerMin: скорость по факту, а не по паспорту', () => {
  fresh()
  const s = seedState()
  Object.assign(s, { startedAt: Date.now() - 60000, embedded: 16 })
  assert.equal(publicSeed().ratePerMin, 16)
  // Слишком рано — считать нечего, а не делить на ноль.
  Object.assign(s, { startedAt: Date.now(), embedded: 1 })
  assert.equal(publicSeed().ratePerMin, 0)
})

test('константы: первый проход даёт рабочий каталог, но не равен полному', () => {
  assert.ok(SEED_FIRST >= SEED_USABLE, 'первый проход обязан перешагнуть порог рабочего каталога')
  assert.ok(SEED_FIRST < SEED_TARGET, 'иначе двух проходов нет и смысла в них тоже')
})

test('firstPassFor: проход укладывается в потолок времени, а не в константу', () => {
  // Сильное железо: упирается в максимум, но не в потолок времени.
  assert.equal(firstPassFor({ perTrackSec: 0.15 }), SEED_FIRST)
  // Слабый CPU: режем по секундам, иначе 200 треков — это 40 минут.
  const slow = firstPassFor({ perTrackSec: 6 })
  assert.equal(slow, 150)
  assert.ok(slow * 6 <= SEED_FIRST_SEC, 'проход влезает в потолок')
  // Совсем слабый: не ниже рабочего минимума, иначе волна пустая.
  assert.equal(firstPassFor({ perTrackSec: 30 }), SEED_USABLE)
})

test('firstPassFor: никогда не больше полного заказа', () => {
  assert.equal(firstPassFor({ perTrackSec: 0.1, limit: 50 }), 50)
  assert.equal(firstPassFor({ perTrackSec: 0.1, limit: 150 }), 150)
})
