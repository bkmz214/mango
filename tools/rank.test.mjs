import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import {
  eventWeight, playedRatio, dislikedTracks, dislikedArtistCounts, annotateSkips, tasteProfile,
  SKIP_STEPS, skipWeight, skipPenalties, rankMix, trackKey, ARTIST_DISLIKE_BAN, localDateKey, SKIP_IGNORE_SEC, WEIGHTS,
} from './rank.mjs';
import { openCatalog, upsertTrack, setVector } from './catalog.mjs';
import { rankCatalog } from './wave-catalog.mjs';

// --- played_ratio ---------------------------------------------------------

test('playedRatio: считает pos/dur и уважает готовое ratio', () => {
  assert.equal(playedRatio({ pos: 30, dur: 100 }), 0.3);
  assert.equal(playedRatio({ ratio: 0.75, pos: 1, dur: 100 }), 0.75);
  assert.equal(playedRatio({ pos: 5, dur: 0 }), null);
  assert.equal(playedRatio({}), null);
});

test('playedRatio: не выходит за 0..1', () => {
  assert.equal(playedRatio({ pos: 500, dur: 100 }), 1);
  assert.equal(playedRatio({ pos: -10, dur: 100 }), 0);
});

test('tasteProfile: нулевой вклад (превью и быстрый скип) не делает артиста любимым', () => {
  const now = Date.now();
  const events = [
    { type: 'finish', artist: 'GoldZoro', title: 'Say My Name', ts: now - 60000, pos: 200, dur: 200 },
    { type: 'start', artist: 'akkiemi', title: 'батальон эмо', ts: now - 50000, preview: true },
    { type: 'start', artist: 'Icegergert', title: 'Мать императрица', ts: now - 40000, quickSkip: true },
  ];
  const profile = tasteProfile(events, now);
  assert.deepEqual(profile.topArtists.map((a) => a.name), ['GoldZoro']);
});

test('eventWeight: одиночный скип — «не сегодня», почти без минуса', () => {
  const early = eventWeight({ type: 'skip', ratio: 0.03 });
  const mid = eventWeight({ type: 'skip', ratio: 0.4 });
  // Один скип не приговор: человек мог быть не в настроении.
  assert.ok(early > -0.1 && early < 0, `ранний ${early} должен быть мягким`);
  assert.equal(early, mid, 'позиция скипа больше не делает его сильнее');
});

test('eventWeight: повторы одного трека нарастают до «фу»', () => {
  const w1 = skipWeight({ type: 'skip', ratio: 0.05, skipRepeat: 1 });
  const w2 = skipWeight({ type: 'skip', ratio: 0.05, skipRepeat: 2 });
  const w3 = skipWeight({ type: 'skip', ratio: 0.05, skipRepeat: 3 });
  assert.equal(w1, SKIP_STEPS[0]);
  assert.equal(w2, SKIP_STEPS[1]);
  assert.equal(w3, SKIP_STEPS[2]);
  assert.ok(w3 <= -0.5, `третий скип ${w3} должен быть заметным минусом`);
  assert.ok(w3 >= -0.8, 'но не тяжелее дизлайка');
});

test('eventWeight: артиста скипают пачкой — трек получает шаг вниз', () => {
  const plain = skipWeight({ type: 'skip', ratio: 0.05, skipRepeat: 1, artistSkips: 1 });
  const bunch = skipWeight({ type: 'skip', ratio: 0.05, skipRepeat: 1, artistSkips: 4 });
  assert.ok(bunch < plain, `артист-пачка ${bunch} должен быть ниже ${plain}`);
});

test('annotateSkips: считает повторы по одному треку и не путает артистов', () => {
  const ev = [
    { type: 'skip', artist: 'A', title: 'x', ts: 1000 },
    { type: 'start', artist: 'A', title: 'x', ts: 2000 },
    { type: 'skip', artist: 'A', title: 'x', ts: 3000 },
    { type: 'skip', artist: 'B', title: 'y', ts: 3500 },
    { type: 'skip', artist: 'A', title: 'x', ts: 4000 },
  ];
  const out = annotateSkips(ev, 5000);
  assert.deepEqual(out.filter((e) => e.type === 'skip').map((e) => e.skipRepeat), [1, 2, 1, 3]);
  assert.equal(eventWeight(out[4]), SKIP_STEPS[2]);
  assert.equal(out.length, ev.length, 'порядок и длина не меняются');
});

test('annotateSkips: скип старше окна не усиливает свежий', () => {
  const now = Date.now();
  const DAY = 86400000;
  const out = annotateSkips([
    { type: 'skip', artist: 'A', title: 'x', ts: now - 90 * DAY },
    { type: 'skip', artist: 'A', title: 'x', ts: now },
  ], now);
  assert.equal(out[1].skipRepeat, 1);
});

test('eventWeight: скип после половины — не сигнал', () => {
  assert.equal(eventWeight({ type: 'skip', ratio: 0.5 }), 0);
  assert.equal(eventWeight({ type: 'skip', ratio: 0.9 }), 0);
  // без ratio/dur не гадаем по одному pos: это такой же ранний скип, как ratio=0.1
  assert.equal(eventWeight({ type: 'skip', pos: 45 }), skipWeight({ type: 'skip' }));
});

test('eventWeight: weightScale старой истории масштабирует любой сигнал', () => {
  assert.equal(eventWeight({ type: 'finish', artist: 'Old', title: 'Song', ts: 1, weightScale: 0 }), 0);
  assert.equal(eventWeight({ type: 'like', artist: 'Old', title: 'Song', ts: 1, weightScale: 0.25 }), WEIGHTS.like * 0.25);
});

test('eventWeight: finish масштабируется долей, like — нет', () => {
  assert.equal(eventWeight({ type: 'finish', ratio: 1 }), 1);
  assert.equal(eventWeight({ type: 'finish', ratio: 0.6 }), 0.3);
  assert.equal(eventWeight({ type: 'finish', ratio: 0.8 }), 0.8);
  assert.equal(eventWeight({ type: 'finish' }), 1);
  assert.equal(eventWeight({ type: 'like', ratio: 0.1 }), 2);
});

// --- дизлайк по треку -----------------------------------------------------

test('dislikedTracks: в набор попадает трек, а не артист', () => {
  const set = dislikedTracks([], [{ artist: 'A', title: 'bad' }]);
  assert.ok(set.has(trackKey('A', 'bad')));
  assert.ok(!set.has(trackKey('A', 'good')));
});

test('dislikedArtistCounts: считает треки на артиста', () => {
  const m = dislikedArtistCounts([
    { type: 'dislike', artist: 'A', title: 'one' },
    { type: 'dislike', artist: 'A', title: 'two' },
  ], []);
  assert.equal(m.get('a'), 2);
});

function features(rows) {
  const out = {};
  for (const [artist, title, v] of rows) {
    out[`${artist}|${title}`] = { artist, title, v };
  }
  return out;
}

test('local wave ignores empty files and uses current ID and artwork', async () => {
  const {buildSongIdMap, resolveSongIds} = await import('./rank.mjs')
  const row = {artist:'A', title:'B', id:'B'.repeat(22), size:500, coverArt:'art'}
  const key = trackKey(row.artist,row.title)
  const empty = {...row,id:'A'.repeat(22),size:0}
  assert.equal(buildSongIdMap([empty]).size,0)
  const map = buildSongIdMap([empty,row])
  const events = [{...row,songId:empty.id}]
  const mix = songId => rankMix({events,features:{[key]:{...row,key,songId,v:[1,0],vec:[1,0]}}}).results
  assert.equal(map.get(key).songId,row.id)
  assert.equal(resolveSongIds(mix(row.id),map)[0].cover,'art')
  assert.equal(mix(row.id)[0].songId,row.id)
  assert.equal(mix('')[0].songId,empty.id)
})

test('rankMix: дизлайк трека не вырезает остальные треки артиста', () => {
  const feats = features([
    ['A', 'bad', [1, 0, 0]],
    ['A', 'good', [0.9, 0.1, 0]],
    ['B', 'other', [0, 1, 0]],
  ]);
  const mix = rankMix({
    events: [{ type: 'dislike', artist: 'A', title: 'bad', ts: Date.now() }],
    features: feats,
    limit: 10,
  });
  const titles = mix.results.map((r) => r.title);
  assert.ok(!titles.includes('bad'), 'дизлайкнутый трек не должен возвращаться');
  assert.ok(titles.includes('good'), 'другие треки того же артиста должны остаться');
});

test('rankMix: артист уходит только после нескольких дизлайков', () => {
  const rows = [];
  for (let i = 0; i < ARTIST_DISLIKE_BAN; i += 1) rows.push(['B', `bad${i}`, [0, 1, 0]]);
  rows.push(['B', 'still', [0, 0.9, 0.1]]);
  rows.push(['C', 'fine', [1, 0, 0]]);
  const mix = rankMix({
    events: rows
      .filter(([a, t]) => a === 'B' && t.startsWith('bad'))
      .map(([artist, title]) => ({ type: 'dislike', artist, title, ts: Date.now() })),
    features: features(rows),
    limit: 10,
  });
  const artists = mix.results.map((r) => r.artist);
  assert.ok(!artists.includes('B'), 'после порога дизлайков артист выпадает целиком');
  assert.ok(artists.includes('C'));
});

test('rankMix: ручной дизлайк артиста сразу банит его и коллаборации', () => {
  const feats = features([
    ['A', 'solo', [1, 0, 0]],
    ['A & B', 'amp', [0.8, 0.2, 0]],
    ['A feat. C', 'feat', [0.7, 0.3, 0]],
    ['D', 'other', [0, 1, 0]],
  ]);
  const mix = rankMix({
    events: [],
    features: feats,
    dislikes: [{ artist: 'A', scope: 'artist' }],
    limit: 10,
  });
  assert.deepEqual(mix.results.map((r) => r.title), ['other']);
});

// --- новизна --------------------------------------------------------------

function freshDb(name) {
  const path = join(tmpdir(), `mango-rank-test-${name}-${process.pid}.db`);
  for (const p of [path, `${path}-wal`, `${path}-shm`]) rmSync(p, { force: true });
  return openCatalog(path);
}

function fill(db, n) {
  // Разные направления, чтобы у выдачи был выраженный порядок.
  for (let i = 0; i < n; i += 1) {
    const v = [Math.cos(i * 0.7), Math.sin(i * 0.7), (i % 3) / 3];
    const { id } = upsertTrack(db, {
      // 25 артистов: при perArtist=2 это 50 слотов, лимит 15 достижим.
      artist: `art${i % 25}`,
      title: `t${i}`,
      preview_url: `http://e/${i}.mp3`,
    });
    setVector(db, id, v, 'test');
  }
}

test('rankCatalog: novelty=0 детерминирован', () => {
  const db = freshDb('det');
  fill(db, 120);
  const profile = { vec: [1, 0, 0], evidence: 10 };
  const a = rankCatalog(db, { profile, limit: 12, novelty: 0 }).map((x) => x.id);
  const b = rankCatalog(db, { profile, limit: 12, novelty: 0 }).map((x) => x.id);
  assert.deepEqual(a, b);
});

test('rankCatalog: novelty=1 исследует — порядок меняется', () => {
  const db = freshDb('novel');
  fill(db, 200);
  const profile = { vec: [1, 0, 0], evidence: 10 };
  const base = rankCatalog(db, { profile, limit: 12, novelty: 0 }).map((x) => x.id).join(',');
  let differs = false;
  for (let i = 0; i < 8 && !differs; i += 1) {
    const got = rankCatalog(db, { profile, limit: 12, novelty: 1 }).map((x) => x.id).join(',');
    if (got !== base) differs = true;
  }
  assert.ok(differs, 'при novelty=1 выдача должна отличаться от строгого топа');
});

test('rankCatalog: novelty не ломает выдачу и не даёт дублей', () => {
  const db = freshDb('sane');
  fill(db, 80);
  const profile = { vec: [1, 0, 0], evidence: 10 };
  for (const novelty of [0, 0.3, 0.7, 1]) {
    const rows = rankCatalog(db, { profile, limit: 15, novelty });
    assert.equal(rows.length, 15, `novelty=${novelty}`);
    assert.equal(new Set(rows.map((r) => r.id)).size, 15, 'без дублей');
  }
});

// --- суточный сдвиг микса: локальная дата, а не UTC ---

test('localDateKey: формат YYYY-MM-DD с ведущими нулями', () => {
  assert.equal(localDateKey(new Date(2026, 0, 5, 12, 0, 0)), '2026-01-05');
  assert.equal(localDateKey(new Date(2026, 11, 31, 23, 59, 59)), '2026-12-31');
});

test('localDateKey: до полуночи и после — разные дни по местному времени', () => {
  // Главный баг: toISOString() в UTC+4 отдавал вчерашнюю дату до 4 утра,
  // и микс менялся не в полночь. Проверяем именно границу суток.
  const lateNight = new Date(2026, 10, 28, 1, 30, 0); // 28 ноября, 01:30 местного
  const morning = new Date(2026, 10, 28, 9, 0, 0); // 28 ноября, 09:00 местного
  assert.equal(localDateKey(lateNight), '2026-11-28');
  assert.equal(localDateKey(lateNight), localDateKey(morning), 'один день — один ключ');
  assert.notEqual(localDateKey(new Date(2026, 10, 28, 23, 59, 0)), localDateKey(new Date(2026, 10, 29, 0, 1, 0)));
});

test('localDateKey: мусор не роняет', () => {
  assert.equal(localDateKey(new Date('не дата')), '');
});

// --- быстрый скип: пролистанное не учит профиль -----------------------------

/**
 * Живой случай из истории владельца: 14 треков подряд, каждый стартовал и был
 * брошен через 0.2–0.4 секунды. До правки такой трек получал +0.15 за start
 * и −0.05 за скип, то есть +0.10 за то, чего человек не слышал.
 */
test('быстрый скип: start не весит, скип остаётся мягким минусом', () => {
  const events = [
    { ts: 1000, type: 'start', artist: 'Jazz Guy', title: 'Smooth', pos: 0 },
    { ts: 1200, type: 'skip', artist: 'Jazz Guy', title: 'Smooth', pos: 0, dur: 200 },
  ];
  const out = annotateSkips(events, 5000);
  const start = out.find((e) => e.type === 'start');
  const skip = out.find((e) => e.type === 'skip');
  assert.equal(start.quickSkip, true, 'start должен быть помечен');
  assert.equal(eventWeight(start), 0, 'start за пролистанное не весит');
  assert.equal(skip.quickSkip, true);
  assert.equal(eventWeight(skip), SKIP_STEPS[0], 'скип остаётся мягким минусом');
  // Раньше выходило +0.10 в плюс — профиль учился любить пролистанное.
  assert.ok(eventWeight(start) + eventWeight(skip) < 0);
});

test('пропуск после 15% трека: старт не перевешивает отказ', () => {
  const events = [
    { ts: 1000, type: 'start', artist: 'Hardstyle', title: 'Banger', pos: 0 },
    { ts: 31000, type: 'skip', artist: 'Hardstyle', title: 'Banger', pos: 30, dur: 200 },
  ];
  const out = annotateSkips(events, 60000);
  const start = out.find((e) => e.type === 'start');
  assert.equal(start.quickSkip, undefined);
  assert.equal(eventWeight(events[0]), 0.15, 'исходный журнал не изменяется');
  assert.equal(eventWeight(start), 0);
  assert.equal(out.reduce((sum,e) => sum + eventWeight(e), 0), SKIP_STEPS[0]);
});

test('порог быстрого скипа: 4.9 с — пролистал, 5.1 с — слушал', () => {
  const make = (pos) => annotateSkips([
    { ts: 1000, type: 'start', artist: 'A', title: 'T', pos: 0 },
    { ts: 1000 + pos * 1000, type: 'skip', artist: 'A', title: 'T', pos, dur: 200 },
  ], 99999).find((e) => e.type === 'start');
  assert.equal(make(SKIP_IGNORE_SEC - 0.1).quickSkip, true);
  assert.equal(make(SKIP_IGNORE_SEC + 0.1).quickSkip, undefined);
});

test('скип без pos не считается быстрым: данных нет — не выдумываем', () => {
  const out = annotateSkips([
    { ts: 1000, type: 'start', artist: 'A', title: 'T' },
    { ts: 2000, type: 'skip', artist: 'A', title: 'T' },
  ], 99999);
  assert.equal(out.find((e) => e.type === 'start').quickSkip, undefined);
});

test('start другого трека не обнуляется чужим быстрым скипом', () => {
  const out = annotateSkips([
    { ts: 1000, type: 'start', artist: 'Good', title: 'Keep', pos: 0 },
    { ts: 2000, type: 'start', artist: 'Bad', title: 'Drop', pos: 0 },
    { ts: 2100, type: 'skip', artist: 'Bad', title: 'Drop', pos: 0, dur: 100 },
  ], 99999);
  const good = out.find((e) => e.artist === 'Good');
  const bad = out.find((e) => e.artist === 'Bad' && e.type === 'start');
  assert.equal(good.quickSkip, undefined);
  assert.equal(bad.quickSkip, true);
});

test('поздний start не отменяет ранний: берётся ближайший к скипу', () => {
  const out = annotateSkips([
    { ts: 1000, type: 'start', artist: 'A', title: 'T', pos: 0 },
    { ts: 50000, type: 'start', artist: 'A', title: 'T', pos: 0 },
    { ts: 50200, type: 'skip', artist: 'A', title: 'T', pos: 0, dur: 100 },
  ], 99999);
  const starts = out.filter((e) => e.type === 'start');
  assert.equal(starts[0].quickSkip, undefined, 'старый start не трогаем');
  assert.equal(starts[1].quickSkip, true, 'обнуляется тот, что перед скипом');
});

test('skipPenalties: погашенные, быстрые и старые скипы не штрафуются, повторы ограничены потолком', () => {
  const now = 50 * 86400000;
  const D = 86400000;
  // Погашенный дослушиванием скип.
  const forgiven = [
    { type: 'skip', ts: now - 2 * D, artist: 'A', title: 'One', pos: 10, dur: 200 },
    { type: 'finish', ts: now - 1 * D, artist: 'A', title: 'One', pos: 180, dur: 200 },
  ];
  assert.equal(skipPenalties(forgiven, now).size, 0);
  // Быстрый скип (<5 с).
  assert.equal(skipPenalties([{ type: 'skip', ts: now - 3600000, artist: 'A', title: 'One', pos: 2, dur: 200 }], now).size, 0);
  // Старый скип за окном 45 дней.
  assert.equal(skipPenalties([{ type: 'skip', ts: now - 60 * D, artist: 'A', title: 'One', pos: 10, dur: 200 }], now).size, 0);
  // Одиночный скип мягче повторного, но оба в пределах потолка 0.25.
  const one = skipPenalties([{ type: 'skip', ts: now - 3600000, artist: 'A', title: 'One', pos: 10, dur: 200 }], now);
  const many = skipPenalties([
    { type: 'skip', ts: now - 5 * D, artist: 'A', title: 'One', pos: 10, dur: 200 },
    { type: 'skip', ts: now - 2 * D, artist: 'A', title: 'One', pos: 10, dur: 200 },
    { type: 'skip', ts: now - 3600000, artist: 'A', title: 'One', pos: 10, dur: 200 },
  ], now);
  const pOne = one.get(trackKey('A', 'One')) || 0;
  const pMany = many.get(trackKey('A', 'One')) || 0;
  assert.ok(pOne > 0.02 && pOne < 0.25, `одиночный штраф в разумных пределах: ${pOne}`);
  assert.ok(pMany > pOne && pMany <= 0.25, `повторный больше, но не выше потолка: ${pMany}`);
  // Два старых скипа (40 дней назад, но в окне 45) держат минимальный штраф, один — уже почти растаял.
  const agedTwo = skipPenalties([
    { type: 'skip', ts: now - 40 * D, artist: 'A', title: 'One', pos: 10, dur: 200 },
    { type: 'skip', ts: now - 39 * D, artist: 'A', title: 'One', pos: 10, dur: 200 },
  ], now);
  const agedOne = skipPenalties([{ type: 'skip', ts: now - 40 * D, artist: 'A', title: 'One', pos: 10, dur: 200 }], now);
  assert.ok((agedTwo.get(trackKey('A', 'One')) || 0) >= 0.12, 'порог для повторного скипа');
  assert.ok((agedOne.get(trackKey('A', 'One')) || 0) < 0.12, 'одиночный старый скип ниже порога');
});
