import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waveAttempts, buildWaveLadder, EMPTY_HINT, HEARD_STEPS } from './wave-ladder.mjs';

const T = (n) => Array.from({ length: n }, (_, i) => ({ id: 'cat:' + i, artist: 'A' + i, title: 't' + i }));

test('first personal wave cannot fall back to generic or local tracks', async () => {
  const build = (tracks) => buildWaveLadder({ scope: 'all', onboarding: true,
    catalog: a => ({ results: a.noProfile ? T(1) : a.heardDays === 0 ? tracks : [] }),
    local: () => ({ results: T(1) }),
  });
  assert.deepEqual((await build([])).results, []);
  assert.deepEqual((await build(T(2))).results, T(2));
});

test('first wave looks for a fuller personal batch after filtering', async () => {
  const got = await buildWaveLadder({ scope: 'all', onboarding: true, target: 20,
    catalog: a => ({ results: a.heardDays === 14 ? T(3) : T(22) }),
    clean: rows => rows.slice(2),
  });
  assert.deepEqual(got.results, T(22).slice(2));
  assert.equal(got.degraded.step, 2);
});

test('an exhausted taste pool is not replaced with generic catalogue or local tracks', async () => {
  const got = await buildWaveLadder({scope:'all',
    catalog: a => a.noProfile ? {results:T(8)} : {results:[],tasteGuarded:true},
    local: () => ({results:T(8)}),
  });
  assert.deepEqual(got.results,[]);
  assert.equal(got.meta.tasteGuarded,true);
});

test('own uses saved Yandex playlists without local files or catalog recommendations', async () => {
  const track = { id: 'ym:123:456', artist: 'Fixture', title: 'Song' };
  const got = await buildWaveLadder({
    scope: 'own', local: () => ({ results: [] }),
    playlists: () => [{ tracks: [track, track] }, { tracks: [{...track, id:'ym:888:1', title:'Excluded'}] }],
    catalog: () => ({ results: T(1) }), clean: rows => rows.filter(row => row.title !== 'Excluded'),
  });
  assert.deepEqual(got.results, [track]);
  assert.equal(got.error, '');
});

test('waveAttempts: обычная волна идёт от 14 дней к 7, затем снимает фильтр', () => {
  const a = waveAttempts('all');
  assert.deepEqual(a.filter((x) => x.kind === 'catalog').map((x) => x.heardDays), [14, 7, 0, 0]);
  assert.equal(a[0].label, '');
  assert.ok(a.slice(1, 4).every((x) => x.label.length > 0));
  assert.equal(a[a.length - 1].kind, 'local');
});

test('waveAttempts: own ограничен библиотекой', () => {
  assert.deepEqual(waveAttempts('own').map(x => x.kind), ['local']);
});

test('buildWaveLadder: new не возвращает знакомые треки при пустой выдаче', async () => {
  const heard = { id: 'cat:heard' };
  const got = await buildWaveLadder({
    scope: 'new',
    catalog: ({ scope, heardDays, onlyNew }) => ({
      results: scope === 'new' && heardDays === null && onlyNew ? [] : [heard],
    }),
    local: () => ({ results: [heard] }),
  });
  assert.deepEqual(got.results, []);
  assert.match(got.error, /новых/i);
});

test('waveAttempts: номера шагов растут, HEARD_STEPS — это и есть лестница', () => {
  for (const scope of ['all', 'own', 'new']) {
    const steps = waveAttempts(scope).map((x) => x.step);
    assert.deepEqual(steps, [...steps].sort((x, y) => x - y));
    assert.equal(new Set(steps).size, steps.length);
  }
  assert.deepEqual(HEARD_STEPS, [14, 7, 0]);
});

test('buildWaveLadder: первая ступень дала треки — деградации нет', async () => {
  const calls = [];
  const got = await buildWaveLadder({
    scope: 'all',
    catalog: (a) => { calls.push(a.step); return { results: T(3), source: 'catalog', ready: true } },
    local: () => ({ results: T(1) }),
  });
  assert.equal(got.results.length, 3);
  assert.equal(got.degraded, null);
  assert.deepEqual(calls, [1]);
  assert.equal(got.meta.source, 'catalog');
});

test('buildWaveLadder: пустая первая ступень — честная пометка второй', async () => {
  const got = await buildWaveLadder({
    scope: 'all',
    catalog: (a) => (a.step === 1 ? { results: [] } : { results: T(2) }),
    local: () => ({ results: [] }),
  });
  assert.equal(got.results.length, 2);
  assert.equal(got.degraded.step, 2);
  assert.match(got.degraded.label, /7 дней/);
});

test('buildWaveLadder: null от каталога не роняет лестницу', async () => {
  const got = await buildWaveLadder({
    scope: 'all',
    catalog: (a) => (a.step === 4 ? { results: T(1) } : null),
    local: () => ({ results: [] }),
  });
  assert.equal(got.results.length, 1);
  assert.equal(got.degraded.step, 4);
  assert.match(got.degraded.label, /без профиля/);
});

test('buildWaveLadder: исключения съели всё — идём дальше, а не отдаём пусто', async () => {
  const got = await buildWaveLadder({
    scope: 'all',
    catalog: (a) => (a.step === 3 ? { results: T(2) } : { results: T(1) }),
    local: () => ({ results: [] }),
    // Первые две ступени целиком в исключениях.
    clean: (list) => (list.length > 1 ? list : []),
  });
  assert.equal(got.results.length, 2);
  assert.equal(got.degraded.step, 3);
});

test('buildWaveLadder: own сначала спрашивает библиотеку', async () => {
  const order = [];
  const got = await buildWaveLadder({
    scope: 'own',
    catalog: () => { order.push('catalog'); return { results: T(1) } },
    local: () => { order.push('local'); return { results: T(4), ready: true } },
  });
  assert.deepEqual(order, ['local']);
  assert.equal(got.degraded, null);
  assert.equal(got.meta.ready, true);
});

test('buildWaveLadder: own с пустой библиотекой не запрашивает чужой каталог', async () => {
  let catalogCalls = 0;
  const got = await buildWaveLadder({
    scope: 'own',
    catalog: () => { catalogCalls++; return { results: T(2) } },
    local: () => ({ results: [] }),
  });
  assert.equal(catalogCalls, 0);
  assert.deepEqual(got.results, []);
  assert.match(got.error, /библиотек/);
});

test('buildWaveLadder: падение шага не ломает лестницу', async () => {
  const got = await buildWaveLadder({
    scope: 'all',
    catalog: (a) => {
      if (a.step === 1) throw new Error('каталог упал');
      return { results: T(1) };
    },
    local: () => ({ results: [] }),
  });
  assert.equal(got.results.length, 1);
  assert.equal(got.degraded.step, 2);
});

test('buildWaveLadder: совсем пусто — сообщение с тем, что делать', async () => {
  const got = await buildWaveLadder({
    scope: 'all',
    catalog: () => null,
    local: () => ({ results: [] }),
  });
  assert.deepEqual(got.results, []);
  assert.equal(got.degraded, null);
  assert.equal(got.error, EMPTY_HINT);
  assert.match(got.error, /пополнение каталога/);
});

// Регрессия, которую поймали руками: в heardIds() null = «исключить всю историю»
// (режим «Только новое»), а не «снять фильтр». Первая версия лестницы передавала
// null и вместо расширения сужала выдачу до пустой.
test('waveAttempts: снятие фильтра — это 0, а не null', () => {
  const all = waveAttempts('all');
  const removed = all.filter((x) => x.kind === 'catalog' && /без фильтра/.test(x.label));
  assert.equal(removed.length, 1);
  assert.equal(removed[0].heardDays, 0);
  assert.notEqual(removed[0].heardDays, null);
});

test('waveAttempts: фильтр только ослабляется, никогда не ужесточается', () => {
  for (const scope of ['all', 'new']) {
    const steps = waveAttempts(scope).filter((x) => x.kind === 'catalog');
    // null допустим только у «Только новое» (исключить всю историю) и только первым шагом.
    let seenOpen = false;
    for (const st of steps) {
      if (st.heardDays === null) {
        assert.equal(st.onlyNew, true, 'null допустим только в режиме «Только новое»');
        assert.equal(seenOpen, false, 'null не может стоять после ослабления');
        continue;
      }
      seenOpen = true;
      assert.ok(st.heardDays >= 0);
    }
  }
});
