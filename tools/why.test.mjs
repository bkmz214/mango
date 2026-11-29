// Тесты «почему этот трек»: объяснение должно быть честным.
// Главное, что защищаем: если объяснять нечем — null, а не выдуманный текст.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildWhy, SIMILAR_HI } from './rank.mjs'

const DAY = 24 * 3600 * 1000
const NOW = 1_800_000_000_000

test('buildWhy: неигранный трек помечается new и говорит «ещё не играл»', () => {
  const w = buildWhy({ sim: 0.5, plays: 0, now: NOW })
  assert.equal(w.kind, 'new')
  assert.equal(w.plays, 0)
  assert.match(w.text, /ещё не играл/)
})

test('buildWhy: высокое совпадение при прослушиваниях даёт kind=taste', () => {
  const w = buildWhy({ sim: SIMILAR_HI + 0.2, plays: 5, lastTrack: NOW - 2 * DAY, now: NOW })
  assert.equal(w.kind, 'taste')
  assert.equal(w.plays, 5)
  assert.equal(w.lastPlayedDays, 2)
  assert.match(w.text, /слушал 5 раз/)
  assert.match(w.text, /2 дн\. назад/)
})

test('buildWhy: среднее совпадение при прослушиваниях даёт kind=near', () => {
  const w = buildWhy({ sim: 0.1, plays: 3, lastTrack: NOW - DAY, now: NOW })
  assert.equal(w.kind, 'near')
})

test('buildWhy: сегодняшнее прослушивание формулируется как «сегодня»', () => {
  const w = buildWhy({ sim: 0.6, plays: 1, lastTrack: NOW - 1000, now: NOW })
  assert.equal(w.lastPlayedDays, 0)
  assert.match(w.text, /последний сегодня/)
})

test('buildWhy: показываются реальные цифры совпадения, а не округление до целого', () => {
  const w = buildWhy({ sim: 0.834, plays: 12, now: NOW })
  assert.equal(w.similarity, 0.834)
  assert.match(w.text, /0\.83/)
})

test('buildWhy: NaN и мусор в sim — null, объяснять нечем', () => {
  assert.equal(buildWhy({ sim: NaN, plays: 1, now: NOW }), null)
  assert.equal(buildWhy({ sim: 'не число', plays: 1, now: NOW }), null)
})

test('buildWhy: без аргументов возвращает объект, а не падает', () => {
  const w = buildWhy()
  assert.ok(w)
  assert.equal(w.kind, 'new')
  assert.equal(w.plays, 0)
})

test('buildWhy: прослушивания без даты не врут про «дн. назад»', () => {
  const w = buildWhy({ sim: 0.5, plays: 4, lastTrack: 0, now: NOW })
  assert.equal(w.lastPlayedDays, null)
  assert.match(w.text, /слушал 4 раз/)
  assert.doesNotMatch(w.text, /дн\. назад/)
})

test('buildWhy: свежий артист добавляется, если он был раньше самого трека', () => {
  const w = buildWhy({ sim: 0.5, plays: 2, lastTrack: NOW - 10 * DAY, lastArtist: NOW - DAY, now: NOW })
  assert.equal(w.artistLastDays, 1)
  assert.match(w.text, /артист был 1 дн\. назад/)
})

test('buildWhy: дизлайки артиста упоминаются — это честность, а не украшение', () => {
  const w = buildWhy({ sim: 0.5, plays: 1, dislikes: 2, now: NOW })
  assert.equal(w.artistDislikes, 2)
  assert.match(w.text, /дизлайков артиста: 2/)
})

test('buildWhy: текст не пустой, если есть хоть один факт', () => {
  const w = buildWhy({ sim: 0.2, plays: 0, now: NOW })
  assert.ok(w.text.length > 0)
})

test('buildWhy: тренд, язык и сосед по графу попадают в текст и в поля', () => {
  const w = buildWhy({
    sim: 0.5, plays: null,
    trend: 0.8, lang: 'ru', langLabel: 'русский', affinity: 0.6, now: NOW,
  });
  assert.match(w.text, /сейчас в топе чартов/);
  assert.match(w.text, /язык твоего профиля: русский/);
  assert.match(w.text, /артист рядом с теми, кого ты слушаешь/);
  assert.equal(w.trend, 0.8);
  assert.equal(w.lang, 'ru');
  assert.equal(w.affinity, 0.6);
});

test('buildWhy: без сигналов лишних фраз в тексте нет', () => {
  const w = buildWhy({ sim: 0.5, plays: null, now: NOW });
  assert.doesNotMatch(w.text, /в топе/);
  assert.doesNotMatch(w.text, /язык твоего профиля/);
  assert.doesNotMatch(w.text, /артист рядом/);
  assert.equal(w.trend, 0);
  assert.equal(w.lang, '');
});

test('buildWhy: plays=null — прослушивания неизвестны, а не «ещё не играл»', () => {
  // У каталожного трека истории под рукой нет. Написать «ещё не играл» —
  // значит соврать: он мог играть месяц назад, за пределами окна heardIds.
  const w = buildWhy({ sim: 0.5, plays: null, now: NOW });
  assert.equal(w.plays, null);
  assert.doesNotMatch(w.text, /ещё не играл/);
  assert.doesNotMatch(w.text, /слушал/);
});

test('buildWhy: plays=0 по-прежнему значит «ещё не играл»', () => {
  const w = buildWhy({ sim: 0.5, plays: 0, now: NOW });
  assert.equal(w.plays, 0);
  assert.match(w.text, /ещё не играл/);
});
