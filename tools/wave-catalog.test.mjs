import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openCatalog, upsertTrack, setVector } from './catalog.mjs';
import { blendProfiles, cosine, buildProfile, buildProfiles, profileFromSeed, rankCatalog } from './wave-catalog.mjs';
import { trackKey } from './rank.mjs';
import { artistGroupKey } from './artist-affinity.mjs';
import { ARTIST_LESS_DELTA, ARTIST_MORE_DELTA } from './feedback-rules.mjs';

function freshDb(name) {
  const path = join(tmpdir(), `mango-wave-test-${name}-${process.pid}.db`);
  for (const p of [path, `${path}-wal`, `${path}-shm`]) rmSync(p, { force: true });
  return openCatalog(path);
}

function addTrack(db, artist, title, vec, popularity = 0) {
  const { id } = upsertTrack(db, { artist, title, preview_url: `http://e/${encodeURIComponent(title)}.mp3`, popularity });
  setVector(db, id, vec, 'test');
  return id;
}

test('сохраняет длительность записи и в ранжированной выдаче, и без профиля', () => {
  const db = openCatalog(':memory:');
  try {
    const { id } = upsertTrack(db, { artist: 'Fixture', title: 'Known', duration: 201.5 });
    setVector(db, id, [1, 0]);
    const unknown = addTrack(db, 'Other', 'Unknown', [0, 1]);
    for (const profile of [null, { vec: [1, 0] }]) {
      const rows = rankCatalog(db, { limit: 2, profile });
      assert.equal(rows.find(row => row.id === id)?.duration, 201.5);
      assert.equal(rows.find(row => row.id === unknown)?.duration, null);
    }
  } finally { db.close(); }
});

test('порция добирается из каталога после исключения уже выданных треков', () => {
  const db = freshDb('queue-exclude');
  try {
    const excluded = new Set();
    for (let i = 0; i < 60; i++) {
      addTrack(db, `Artist ${i}`, 'Queued', [1, 0]);
      excluded.add(`artist ${i}|queued`);
    }
    const fresh = addTrack(db, 'Fresh Artist', 'Unheard', [0, 1]);
    const rows = rankCatalog(db, { limit: 3, profile: { vec: [1, 0] }, excluded });
    assert.deepEqual(rows.map(row => row.id), [fresh]);
  } finally { db.close(); }
});

test('«реже/чаще артист»: мягкая добавка меняет порядок, но треки остаются в выдаче', () => {
  const db = openCatalog(':memory:');
  try {
    // Одинаковые векторы: без настройки порядок решает только стабильная сортировка.
    for (let i = 0; i < 6; i++) addTrack(db, 'Alpha', 'A' + i, [1, 0, 0, 0]);
    for (let i = 0; i < 6; i++) addTrack(db, 'Beta', 'B' + i, [1, 0, 0, 0]);
    const options = { limit: 6, profile: { vec: [1, 0, 0, 0], evidence: 5 }, perArtist: 3, novelty: 0 };
    const base = rankCatalog(db, options).map((r) => r.artist);
    const less = rankCatalog(db, { ...options, artistTuning: new Map([[artistGroupKey('Alpha'), ARTIST_LESS_DELTA]]) }).map((r) => r.artist);
    assert.equal(less[0], 'Beta');
    assert.ok(less.filter((a) => a === 'Alpha').length >= 2, 'артист не исчезает, а просто реже');
    const more = rankCatalog(db, { ...options, artistTuning: new Map([[artistGroupKey('Alpha'), ARTIST_MORE_DELTA]]) }).map((r) => r.artist);
    assert.equal(more[0], 'Alpha');
    const clear = rankCatalog(db, { ...options, artistTuning: new Map() }).map((r) => r.artist);
    assert.deepEqual(clear, base);
  } finally { db.close(); }
});

test('фильтр вкуса и cooldown артиста: чужие регионы и уставший артист опускаются, но не исчезают', () => {
  const db = openCatalog(':memory:');
  try {
    const add = (artist, title, genre) => {
      const { id } = upsertTrack(db, { artist, title, genre, preview_url: `http://e/${encodeURIComponent(title)}.mp3` });
      setVector(db, id, [1, 0, 0, 0], 'test');
      return id;
    };
    add('Баста', 'Сансара', 'Хип-хоп');
    add('Arijit Singh', 'Kesariya', 'Bollywood');
    const options = { limit: 2, profile: { vec: [1, 0, 0, 0], evidence: 5 }, perArtist: 1, novelty: 0 };
    const base = rankCatalog(db, options).map((r) => r.artist);
    assert.deepEqual(base, ['Баста', 'Arijit Singh']);

    const filter = { confident: true, allowed: new Set(['ru', 'west']), penalty: 0.12, genrePenalties: new Map() };
    const softened = rankCatalog(db, { ...options, tasteFilter: filter }).map((r) => r.artist);
    assert.deepEqual(softened, ['Баста', 'Arijit Singh'], 'чужой регион всё равно остаётся вторым, а не запрещается');
    assert.ok(rankCatalog(db, { ...options, tasteFilter: filter, artistCooldown: new Map([[artistGroupKey('Баста'), 0.28]]) })[0].artist === 'Arijit Singh');
  } finally { db.close(); }
});

test('cosine is orthogonal-safe', () => {
  assert.equal(cosine([1, 0], [0, 1]), 0);
  assert.equal(cosine([1, 0], [1, 0]), 1);
  assert.equal(cosine([0, 0], [1, 0]), 0);
});

test('profile points towards liked track and away from skipped', () => {
  const db = freshDb('profile');
  addTrack(db, 'A', 'liked', [1, 0, 0]);
  addTrack(db, 'B', 'skipped', [0, 1, 0]);
  const now = Date.now();
  const { vec, evidence } = buildProfile(db, [
    { type: 'like', artist: 'A', title: 'liked', ts: now },
    { type: 'skip', artist: 'B', title: 'skipped', ts: now },
  ]);
  assert.ok(vec);
  assert.ok(evidence > 0);
  assert.ok(cosine(vec, [1, 0, 0]) > cosine(vec, [0, 1, 0]));
  assert.ok(cosine(vec, [1, 0, 0]) > 0.5);
});

test('profile ignores tracks that are not in catalog', () => {
  const db = freshDb('profile-miss');
  addTrack(db, 'A', 'known', [1, 0]);
  const { vec, evidence } = buildProfile(db, [{ type: 'like', artist: 'Z', title: 'unknown', ts: Date.now() }]);
  assert.equal(vec, null);
  assert.equal(evidence, 0);
});

test('local library track (songId) counts via library-vectors cache', () => {
  const db = freshDb('profile-lib');
  addTrack(db, 'A', 'known', [1, 0]);
  const libVectors = {
    'lib-1': { vec: [0, 1], artist: 'Local', title: 'uploaded' },
    'lib-2': { vec: [0.9, 0.1], artist: 'Local2', title: 'imported' },
  };
  const { vec, evidence } = buildProfile(db, [
    { type: 'like', songId: 'lib-1', artist: 'Local', title: 'uploaded', ts: Date.now() },
    { type: 'finish', songId: 'lib-2', artist: 'Local2', title: 'imported', ts: Date.now() },
  ], { libVectors });
  assert.ok(vec);
  assert.ok(evidence > 0);
  assert.ok(cosine(vec, [0, 1]) > cosine(vec, [1, 0]));
  // без кэша те же события игнорируются
  const bare = buildProfile(db, [{ type: 'like', songId: 'lib-1', artist: 'Local', title: 'uploaded', ts: Date.now() }]);
  assert.equal(bare.vec, null);
});

test('rankCatalog puts the closest track first and caps per artist', () => {
  const db = freshDb('rank');
  const near = addTrack(db, 'A', 'near', [1, 0, 0]);
  addTrack(db, 'A', 'near2', [0.98, 0.02, 0]);
  addTrack(db, 'B', 'far', [0, 1, 0]);
  const res = rankCatalog(db, { profile: Float32Array.from([1, 0, 0]), limit: 2, perArtist: 1 });
  assert.equal(res.length, 2);
  assert.equal(res[0].id, near);
  assert.equal(new Set(res.map((r) => r.artist)).size, 2);
  assert.ok(res[0].reason === 'похоже на твой вкус' || res[0].reason === 'новое для тебя');
});

test('rankCatalog without profile returns a deterministic sample', () => {
  const db = freshDb('rank-empty');
  addTrack(db, 'A', 'one', [1, 0], 1);
  addTrack(db, 'B', 'two', [0, 1], 100);
  addTrack(db, 'C', 'three', [1, 1], 50);
  const first = rankCatalog(db, { profile: null, limit: 2 });
  const second = rankCatalog(db, { profile: null, limit: 2 });
  assert.equal(first.length, 2);
  assert.deepEqual(first.map((r) => r.id), second.map((r) => r.id), 'порядок должен быть стабильным');
  assert.equal(first[0].reason, 'старт');
});

test('profileFromSeed uses the seed track vector', () => {
  const db = freshDb('seed');
  const id = addTrack(db, 'A', 'seed', [1, 0, 0]);
  const p = profileFromSeed(db, id);
  assert.ok(p.vec instanceof Float32Array);
  assert.ok(cosine(p.vec, [1, 0, 0]) > 0.99);
});

test('blendProfiles: prior доминирует без истории, поведение вытесняет с evidence', () => {
  const prior = { vec: Float32Array.from([1, 0]), evidence: 5 };
  const live = (evidence) => ({ vec: Float32Array.from([0, 1]), evidence });
  const none = blendProfiles(prior, live(0));
  assert.ok(cosine(none.vec, prior.vec) > 0.999, 'без истории остаётся prior');
  const mid = blendProfiles(prior, live(12));
  assert.ok(Math.abs(mid.priorShare - 0.37) < 0.02, `priorShare ${mid.priorShare}`);
  const strong = blendProfiles(prior, live(100));
  assert.ok(cosine(strong.vec, Float32Array.from([0, 1])) > 0.999, 'много истории — поведение');
  assert.ok(blendProfiles(null, live(3)).evidence === 3, 'без prior остаётся live');
});

test('rankCatalog: метки идут по месту в выдаче, а не по порогу косинуса', () => {
  const db = freshDb('reason-labels');
  const profile = { vec: Float32Array.from([1, 0, 0]) };
  for (let i = 0; i < 9; i += 1) {
    const a = [1 - i * 0.1, i * 0.08, 0];
    addTrack(db, 'Artist' + i, 'Track' + i, a);
  }
  const res = rankCatalog(db, { profile, limit: 9, perArtist: 1 });
  assert.equal(res[0].reason, 'похоже на твой вкус');
  assert.equal(res[res.length - 1].reason, 'новое для тебя');
  assert.ok(res.some((r) => r.reason === 'рядом с твоим вкусом'), 'средняя треть помечена «рядом»');
  // оценки по-прежнему убывают
  for (let i = 1; i < res.length; i += 1) assert.ok(res[i].score <= res[i - 1].score + 1e-9);
});

test('rankCatalog: предфильтр не ломает выборку на большом каталоге', () => {
  const db = freshDb('rank-shortlist');
  const seeded = [];
  for (let i = 0; i < 700; i += 1) {
    // Нормированные векторы: чем меньше i, тем ближе к профилю [1,0,0].
    const x = 1 - i / 800;
    seeded.push(addTrack(db, 'Artist' + (i % 60), 'track' + i, [x, Math.sqrt(1 - x * x), 0]));
  }
  const res = rankCatalog(db, { profile: Float32Array.from([1, 0, 0]), limit: 20, perArtist: 2 });
  assert.equal(res.length, 20);
  assert.equal(res[0].id, seeded[0]); // ближайший по косинусу остаётся первым
  assert.equal(new Set(res.map((r) => r.id)).size, 20); // без дублей
  const perArtist = new Map();
  for (const r of res) perArtist.set(r.artist, (perArtist.get(r.artist) || 0) + 1);
  for (const [, n] of perArtist) assert.ok(n <= 2, 'perArtist соблюдён');
});

test('buildProfiles: два разных направления дают два профиля, а не середину', () => {
  const db = freshDb('profiles-two');
  const rap = [];
  const dnb = [];
  for (let i = 0; i < 6; i += 1) rap.push(addTrack(db, 'Rap' + i, 'r' + i, [1, 0.05 * i, 0]));
  for (let i = 0; i < 6; i += 1) dnb.push(addTrack(db, 'Dnb' + i, 'd' + i, [0, 0.05 * i, 1]));
  const now = Date.now();
  const events = [
    ...rap.map((id) => ({ type: 'like', catalogId: id, ts: now })),
    ...dnb.map((id) => ({ type: 'like', catalogId: id, ts: now })),
  ];
  const { profiles, count } = buildProfiles(db, events, { maxProfiles: 5 });
  assert.equal(count, 2, 'должно быть два направления');
  assert.ok(profiles.every((p) => p.share > 0.3));
  // каждый центроид ближе к своему жанру
  const nearRap = profiles.filter((p) => cosine(p.vec, [1, 0, 0]) > cosine(p.vec, [0, 0, 1]));
  assert.equal(nearRap.length, 1);
});

test('buildProfiles: один жанр — один профиль (поведение как раньше)', () => {
  const db = freshDb('profiles-one');
  const ids = [];
  for (let i = 0; i < 8; i += 1) ids.push(addTrack(db, 'A' + i, 't' + i, [1, 0.02 * i, 0]));
  const now = Date.now();
  const { profiles, count } = buildProfiles(db, ids.map((id) => ({ type: 'like', catalogId: id, ts: now })));
  assert.equal(count, 1);
  assert.ok(cosine(profiles[0].vec, [1, 0, 0]) > 0.95);
});

test('rankCatalog с несколькими профилями: выдача содержит оба направления', () => {
  const db = freshDb('rank-multi');
  const now = Date.now();
  const rapIds = [];
  const dnbIds = [];
  for (let i = 0; i < 5; i += 1) {
    rapIds.push(addTrack(db, 'Rap' + i, 'r' + i, [1, 0.1 * i, 0]));
    dnbIds.push(addTrack(db, 'Dnb' + i, 'd' + i, [0, 0.1 * i, 1]));
  }
  const events = [
    ...rapIds.map((id) => ({ type: 'like', catalogId: id, ts: now })),
    ...dnbIds.map((id) => ({ type: 'like', catalogId: id, ts: now })),
  ];
  const { profiles } = buildProfiles(db, events);
  const res = rankCatalog(db, { profiles, limit: 6, perArtist: 2 });
  assert.equal(res.length, 6);
  const fromRap = res.filter((r) => r.id <= rapIds[rapIds.length - 1]).length;
  const fromDnb = res.filter((r) => r.id >= dnbIds[0]).length;
  assert.ok(fromRap >= 2 && fromDnb >= 2, `rap=${fromRap} dnb=${fromDnb}`);
});

test('buildProfiles: четыре жанра дают четыре направления', () => {
  const db = freshDb('profiles-four');
  const now = Date.now();
  const dirs = [
    [[1, 0, 0, 0], 'Rap'],
    [[0, 1, 0, 0], 'Techno'],
    [[0, 0, 1, 0], 'Jazz'],
    [[0, 0, 0, 1], 'Ambient'],
  ];
  const events = [];
  for (const [vec, name] of dirs) {
    for (let i = 0; i < 4; i += 1) {
      const id = addTrack(db, name + i, 't' + i, [vec[0], vec[1] + 0.01 * i, vec[2] + 0.01 * i, vec[3]]);
      events.push({ type: 'like', catalogId: id, ts: now });
    }
  }
  const { profiles, count } = buildProfiles(db, events);
  assert.equal(count, 4, 'четыре жанра — четыре центроида');
  // каждое направление видно в выдаче
  const res = rankCatalog(db, { profiles, limit: 12, perArtist: 1 });
  const artists = new Set(res.map((r) => r.artist.replace(/\d+$/, '')));
  for (const [, name] of dirs) assert.ok(artists.has(name), 'нет ' + name);
});

test('выдача делится по доле направления, а не поровну', () => {
  const db = freshDb('profiles-share');
  const now = Date.now();
  const heavy = [];
  const light = [];
  for (let i = 0; i < 9; i += 1) heavy.push(addTrack(db, 'H' + i, 'h' + i, [1, 0.01 * i, 0]));
  for (let i = 0; i < 3; i += 1) light.push(addTrack(db, 'L' + i, 'l' + i, [0, 0.01 * i, 1]));
  const events = [
    ...heavy.map((id) => ({ type: 'like', catalogId: id, ts: now })),
    ...light.map((id) => ({ type: 'like', catalogId: id, ts: now })),
  ];
  const { profiles } = buildProfiles(db, events);
  assert.equal(profiles.length, 2);
  const res = rankCatalog(db, { profiles, limit: 10, perArtist: 4 });
  const fromHeavy = res.filter((r) => r.artist.startsWith('H')).length;
  const fromLight = res.filter((r) => r.artist.startsWith('L')).length;
  assert.ok(fromHeavy > fromLight, `heavy=${fromHeavy} light=${fromLight}`);
});

test('buildProfiles: доли выживших направлений нормируются без отброшенных кластеров', () => {
  const db = freshDb('profiles-share-sum');
  const now = Date.now();
  const warm = [];
  const cool = [];
  const rejected = [];
  for (let i = 0; i < 5; i += 1) {
    warm.push(addTrack(db, 'Warm' + i, 'w' + i, [1, 0.02 * i, 0, 0]));
    cool.push(addTrack(db, 'Cool' + i, 'c' + i, [0, 1, 0, 0]));
    rejected.push(addTrack(db, 'Rej' + i, 'x' + i, [0, 0, 1, 0]));
  }
  // В отброшенном кластере один лайк и четыре дизлайка: positive-масса есть,
  // net отрицательный. Раньше она попадала в знаменатель долей выживших.
  const events = [
    ...warm.map((id, i) => ({ type: 'like', catalogId: id, artist: 'Warm' + i, title: 'w' + i, ts: now })),
    ...cool.map((id, i) => ({ type: 'like', catalogId: id, artist: 'Cool' + i, title: 'c' + i, ts: now })),
    { type: 'like', catalogId: rejected[0], artist: 'Rej0', title: 'x0', ts: now },
    ...rejected.slice(1).map((id, i) => ({ type: 'dislike', catalogId: id, artist: 'Rej' + (i + 1), title: 'x' + (i + 1), ts: now })),
  ];
  const { profiles, count } = buildProfiles(db, events, { maxProfiles: 5 });
  assert.equal(count, 2, 'отрицательное направление не должно попасть в профили');
  const sum = profiles.reduce((a, p) => a + p.share, 0);
  assert.ok(Math.abs(sum - 1) < 0.02, `доли выживших должны суммироваться в 1, получили ${sum}`);
  assert.ok(profiles.every((p) => cosine(p.vec, [0, 0, 1, 0]) < 0.5), 'отброшенный кластер не должен определять направление');
});

test('buildProfiles кэшируется: тот же журнал — тот же объект, новый журнал — пересчёт', () => {
  const db = freshDb('profiles-memo');
  const now = Date.now();
  const ids = [];
  for (let i = 0; i < 6; i += 1) ids.push(addTrack(db, 'A' + i, 't' + i, [1, 0.05 * i, 0]));
  const events = ids.map((id) => ({ type: 'like', catalogId: id, ts: now }));
  const a = buildProfiles(db, events);
  const b = buildProfiles(db, events);
  assert.equal(a, b, 'на том же журнале должен вернуться тот же объект');
  const more = [...events, { type: 'like', catalogId: ids[0], ts: now + 1000 }];
  const c = buildProfiles(db, more);
  assert.notEqual(c, b, 'журнал изменился — нужен пересчёт');
});

test('умный подбор: цельное свежее окно перевешивает историю', () => {
  const db = freshDb('recent-coherent');
  const now = Date.now();
  const rap = [];
  const jazz = [];
  for (let i = 0; i < 10; i += 1) rap.push(addTrack(db, 'Rap' + i, 'r' + i, [1, 0.02 * i, 0]));
  for (let i = 0; i < 10; i += 1) jazz.push(addTrack(db, 'Jazz' + i, 'j' + i, [0, 0.02 * i, 1]));
  const events = [];
  // история: давно только рэп
  for (let i = 0; i < 10; i += 1) events.push({ type: 'like', catalogId: rap[i], ts: now - 40 * 86400000 });
  // свежее окно: только джаз, цельно
  for (let i = 0; i < 6; i += 1) events.push({ type: 'like', catalogId: jazz[i], ts: now - i * 60000 });
  const { profiles } = buildProfiles(db, events, { recentWindow: 6 });
  assert.equal(profiles.length, 2);
  const jazzProfile = profiles.find((x) => cosine(x.vec, [0, 0, 1]) > cosine(x.vec, [1, 0, 0]));
  const rapProfile = profiles.find((x) => x !== jazzProfile);
  assert.ok(jazzProfile.share > rapProfile.share, 'свежий цельный джаз должен весить больше');
});

test('умный подбор: разбросанное свежее окно не перекашивает профиль', () => {
  const db = freshDb('recent-scattered');
  const now = Date.now();
  const rap = [];
  const jazz = [];
  for (let i = 0; i < 8; i += 1) rap.push(addTrack(db, 'Rap' + i, 'r' + i, [1, 0.02 * i, 0]));
  for (let i = 0; i < 8; i += 1) jazz.push(addTrack(db, 'Jazz' + i, 'j' + i, [0, 0.02 * i, 1]));
  const events = [];
  for (let i = 0; i < 8; i += 1) events.push({ type: 'like', catalogId: rap[i], ts: now - 30 * 86400000 });
  for (let i = 0; i < 8; i += 1) events.push({ type: 'like', catalogId: jazz[i], ts: now - 30 * 86400000 });
  // свежее окно: вперемешку рэп и джаз
  for (let i = 0; i < 6; i += 1) {
    events.push({ type: 'like', catalogId: i % 2 ? jazz[i] : rap[i], ts: now - i * 60000 });
  }
  const { profiles } = buildProfiles(db, events, { recentWindow: 6 });
  const shares = profiles.map((x) => x.share).sort((a, b) => b - a);
  assert.ok(shares[0] - shares[1] < 0.25, `при разбросе доли должны быть близки: ${shares.join('/')}`);
});

test('без профиля excludeIds всё равно соблюдается (последний рубеж лестницы)', () => {
  const db = freshDb('noprofile-exclude');
  const ids = [];
  for (let i = 0; i < 12; i += 1) ids.push(addTrack(db, 'A' + i, 't' + i, [1, 0.1 * i, 0]));
  const banned = new Set(ids.slice(0, 6));
  const res = rankCatalog(db, { profile: null, limit: 12, excludeIds: banned });
  assert.ok(res.length > 0, 'без профиля выдача не пустая');
  assert.equal(res.filter((r) => banned.has(r.id)).length, 0, 'забаненное вернулось');
  // и без excludeIds выборка та же по составу — проверка на порядок не завязана
  const all = rankCatalog(db, { profile: null, limit: 12 });
  assert.equal(all.length, 12);
});

test('prior (онбординг) влияет на многопрофильную выдачу', () => {
  const db = freshDb('profiles-prior');
  const rap = [];
  const jazz = [];
  const techno = [];
  for (let i = 0; i < 6; i += 1) {
    rap.push(addTrack(db, 'Rap' + i, 'r' + i, [1, 0.02 * i, 0, 0]));
    jazz.push(addTrack(db, 'Jazz' + i, 'j' + i, [0, 0.02 * i, 1, 0]));
    techno.push(addTrack(db, 'Tec' + i, 't' + i, [0, 0.02 * i, 0, 1]));
  }
  // Направления задаём руками: тест про ветку с profiles, а не про кластеризацию.
  const profiles = [
    { vec: Float32Array.from([1, 0, 0, 0]), evidence: 2, share: 0.5, topArtists: [] },
    { vec: Float32Array.from([0, 0, 1, 0]), evidence: 2, share: 0.5, topArtists: [] },
  ];
  const plain = rankCatalog(db, { profiles, limit: 12, perArtist: 2 });
  assert.equal(plain.filter((r) => r.artist.startsWith('Tec')).length, 0, 'без prior техно быть не должно');
  // prior тянет к техно — направление, которого в истории нет вообще
  const prior = { vec: Float32Array.from([0, 0, 0, 1]), evidence: 10, topArtists: [] };
  const withPrior = rankCatalog(db, { profiles, prior, limit: 12, perArtist: 2 });
  assert.notDeepEqual(withPrior.map((r) => r.id), plain.map((r) => r.id), 'prior не повлиял на выдачу');
  assert.ok(withPrior.filter((r) => r.artist.startsWith('Tec')).length > 0, 'prior должен подтянуть техно');
});

test('tasteGuard: пока evidence направления мал, личная волна остаётся у prior', () => {
  const db = freshDb('profiles-guard-prior');
  try {
    const priorIds = [];
    const likeIds = [];
    const finishIds = [];
    for (let i = 0; i < 16; i += 1) {
      priorIds.push(addTrack(db, 'Prior' + i, 'p' + i, [1 + i * 0.005, 0, 0, 0]));
      likeIds.push(addTrack(db, 'Like' + i, 'l' + i, [0, 0, 1 + i * 0.005, 0]));
      finishIds.push(addTrack(db, 'Finish' + i, 'f' + i, [0, 1 + i * 0.005, 0, 0]));
    }
    const prior = { vec: Float32Array.from([1, 0, 0, 0]), evidence: 43, topArtists: [] };
    // Один лайк и редкие дослушивания создают два направления вдали от онбординга.
    const weak = [
      { vec: Float32Array.from([0, 1, 0, 0]), evidence: 0.5, share: 0.63, topArtists: [] },
      { vec: Float32Array.from([0, 0, 1, 0]), evidence: 2.15, share: 0.37, topArtists: ['Like artist'] },
    ];
    const rows = rankCatalog(db, { profile: prior, profiles: weak, prior, tasteGuard: true, limit: 16, perArtist: 1 });
    assert.deepEqual(new Set(rows.map((r) => r.id)), new Set(priorIds), 'слабые направления не должны отбирать квоту у онбординга');

    // Когда поведение накопилось, направление законно вытесняет prior.
    const strong = weak.map((p) => ({ ...p, evidence: 40 }));
    const learned = rankCatalog(db, { profile: prior, profiles: strong, prior, tasteGuard: true, limit: 16, perArtist: 1 });
    assert.ok(learned.some((r) => likeIds.includes(r.id)), 'сильное направление должно вернуться в выдачу');
    assert.ok(learned.some((r) => finishIds.includes(r.id)), 'второе направление тоже должно вернуться');
  } finally {
    db.close();
  }
});

test('skipPenalties сдвигают скипнутые ниже, но не удаляют их из выдачи при нехватке', () => {
  const db = freshDb('skip-penalties');
  try {
    // 8 близких к профилю треков: первые 3 скипнуты, остальные чистые.
    // 8 треков вокруг одного конуса вкуса, без разворота оси после центрирования.
    for (let i = 1; i <= 8; i++) { const d = (4.5 - i) * 0.03; addTrack(db, `Band${i}`, `Song ${i}`, [1 + d, 1 + d / 2, 1 - d]); }
    const pens = new Map([[trackKey('Band1', 'Song 1'), 0.25], [trackKey('Band2', 'Song 2'), 0.25], [trackKey('Band3', 'Song 3'), 0.25]]);
    const opts = { profile: { vec: [1, 1, 1], evidence: 10 }, limit: 8, perArtist: 8, novelty: 0 };
    const clean = rankCatalog(db, opts);
    const penalized = rankCatalog(db, { ...opts, skipPenalties: pens });
    assert.equal(penalized.length, 8, 'выдача не укорочена: штраф не удаляет из каталога');
    assert.deepEqual([...penalized.map((r) => r.id)].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8]);
    const meanPos = (list, ids) => list.filter((r) => ids.includes(r.id)).reduce((s, r) => s + list.indexOf(r), 0) / ids.length;
    assert.ok(meanPos(penalized, [1, 2, 3]) > meanPos(clean, [1, 2, 3]), 'средний ранг скипнутых опустился');
    // Многопрофильная ветка тоже получает штрафы.
    const multi = rankCatalog(db, {
      profiles: [{ vec: [1, 1, 1], evidence: 10, share: 1, topArtists: [] }, { vec: [1, 1.1, 1], evidence: 10, share: 0.5, topArtists: [] }],
      limit: 8, perArtist: 8, novelty: 0, skipPenalties: pens,
    });
    assert.ok(meanPos(multi, [1, 2, 3]) > meanPos(clean, [1, 2, 3]), 'штраф работает и в многопрофильной ветке');
  } finally {
    db.close();
  }
});

test('weightScale старой истории ослабляет вклад события, а 0 исключает его', () => {
  const db = freshDb('weight-scale');
  try {
    addTrack(db, 'Old', 'Song', [1, 0, 0]);
    addTrack(db, 'New', 'Song', [0, 1, 0]);
    const now = Date.now();
    const p = buildProfile(db, [
      { type: 'finish', artist: 'Old', title: 'Song', ts: now, weightScale: 0 },
      { type: 'finish', artist: 'New', title: 'Song', ts: now, weightScale: 0.5 },
    ], { now });
    assert.equal(p.evidence, 0.5);
    assert.ok(p.vec[1] > 0.9 && Math.abs(p.vec[0]) < 0.1, 'старое событие с нулевым весом не должно тянуть профиль');
  } finally { db.close(); }
});

test('buildProfiles пересчитывается, когда вектор того же трека изменился', () => {
  const db = freshDb('memo-vector-change');
  try {
    const id = addTrack(db, 'A', 'Song', [1, 0, 0]);
    const events = [{ type: 'like', artist: 'A', title: 'Song', catalogId: id, ts: Date.now() }];
    const first = buildProfiles(db, events, { maxProfiles: 2 });
    setVector(db, id, [0, 1, 0], 'test');
    const second = buildProfiles(db, events, { maxProfiles: 2 });
    assert.ok(first.profiles[0].vec[0] > 0.9);
    assert.ok(second.profiles[0].vec[1] > 0.9, 'кэш не должен отдавать старый вектор после setVector');
  } finally { db.close(); }
});

test('холодный старт без профиля меняет выборку с солью, но воспроизводим при той же соли', () => {
  const db = freshDb('cold-salt');
  try {
    for (let i = 0; i < 40; i++) addTrack(db, `Artist ${i}`, `Song ${i}`, [1, i / 40]);
    const a = rankCatalog(db, { limit: 10, salt: 1 }).map((r) => r.id);
    const b = rankCatalog(db, { limit: 10, salt: 1 }).map((r) => r.id);
    const c = rankCatalog(db, { limit: 10, salt: 2 }).map((r) => r.id);
    assert.deepEqual(a, b);
    assert.notDeepEqual(a, c);
  } finally { db.close(); }
});

test('кэш buildProfile не путает треки с одинаковыми ts и типом события', () => {
  const db = freshDb('profile-key-collision');
  try {
    const a = addTrack(db, 'A', 'Song', [1, 0, 0]);
    const b = addTrack(db, 'B', 'Song', [0, 1, 0]);
    const ts = Date.now();
    const pa = buildProfile(db, [{ type: 'like', artist: 'A', title: 'Song', catalogId: a, ts }]);
    const pb = buildProfile(db, [{ type: 'like', artist: 'B', title: 'Song', catalogId: b, ts }]);
    assert.ok(pa.vec[0] > 0.9);
    assert.ok(pb.vec[1] > 0.9, 'профиль B не должен получить закэшированный вектор A');
    const pa2 = buildProfile(db, [{ type: 'like', artist: 'A', title: 'Song', catalogId: a, ts }]);
    assert.ok(pa2.vec[0] > 0.9);
  } finally { db.close(); }
});

test('кэш buildProfiles не путает журналы одинаковой длины с одинаковым последним ts', () => {
  const db = freshDb('profiles-key-collision');
  try {
    const a = addTrack(db, 'A', 'Song', [1, 0, 0]);
    const b = addTrack(db, 'B', 'Song', [0, 1, 0]);
    const ts = Date.now();
    const p1 = buildProfiles(db, [{ type: 'like', artist: 'A', title: 'Song', catalogId: a, ts }], { maxProfiles: 2 });
    const p2 = buildProfiles(db, [{ type: 'like', artist: 'B', title: 'Song', catalogId: b, ts }], { maxProfiles: 2 });
    assert.ok(p1.profiles[0].vec[0] > 0.9);
    assert.ok(p2.profiles[0].vec[1] > 0.9, 'профиль B не должен получить закэшированный профиль A');
  } finally { db.close(); }
});

test('языковой фильтр волны: доминирующий язык режет чужой вокал, но оставляет любимые стили-исключения', () => {
  const db = openCatalog(':memory:');
  try {
    const ru = addTrack(db, 'Кино', 'Группа крови', [1, 0]);
    const hard = addTrack(db, 'Hardstyle Demon', 'Loud', [0.95, 0.05]);
    const pop = addTrack(db, 'Random English', 'Pop Song', [0.96, 0.04]);
    db.prepare('UPDATE tracks SET tag = ?, genre = ? WHERE id = ?').run('hardstyle', 'Dance', hard);
    db.prepare('UPDATE tracks SET tag = ?, genre = ? WHERE id = ?').run('pop', 'Pop', pop);
    db.prepare('UPDATE tracks SET tag = ?, genre = ? WHERE id = ?').run('rock', 'Rock', ru);
    const profile = { vec: [1, 0], evidence: 10 };
    const strict = rankCatalog(db, { profile, limit: 9, langs: ['ru'] });
    assert.deepEqual(strict.map((r) => r.id), [ru], 'без исключений только русский трек');
    const allowed = rankCatalog(db, { profile, limit: 9, langs: ['ru'], langAllowTags: new Set(['hardstyle']) });
    const ids = allowed.map((r) => r.id);
    assert.ok(ids.includes(ru) && ids.includes(hard), 'русский + любимый хардстайл остаются');
    assert.ok(!ids.includes(pop), 'чужой английский поп отрезан');
  } finally { db.close(); }
});
