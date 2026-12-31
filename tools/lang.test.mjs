import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  scriptLang,
  trackLang,
  langProfile,
  langShares,
  langMultiplier,
  langMultipliers,
  catalogLangShares,
  langBonus,
  topLangs,
  langLabel,
  dominantLang,
  LANG_MAX_BOOST,
  LANG_BONUS_MAX,
  LANG_DEAD_ZONE,
  LANG_DISLIKE_MULT,
  langPenalty,
} from './lang.mjs';

test('scriptLang: кириллица — русский', () => {
  assert.equal(scriptLang('Баста'), 'ru');
  assert.equal(scriptLang('Молчат Дома'), 'ru');
  assert.equal(scriptLang('Кино'), 'ru');
});

test('scriptLang: латиница не даёт языка по алфавиту', () => {
  assert.equal(scriptLang('Drake'), null);
  assert.equal(scriptLang(''), null);
  assert.equal(scriptLang(null), null);
});

test('scriptLang: другие алфавиты различаются', () => {
  assert.equal(scriptLang('방탄소년단'), 'ko');
  // Кана однозначна; чистые иероглифы без каны — уже не отличить от китайского.
  assert.equal(scriptLang('米津玄師のうた'), 'ja');
  assert.equal(scriptLang('周杰伦'), 'zh');
  assert.equal(scriptLang('Σωκράτης'), 'el');
});

test('trackLang: артист важнее названия — у «Баста» латинские названия', () => {
  assert.equal(trackLang('Баста', 'I Got Love'), 'ru');
  assert.equal(trackLang('Miyagi & Эндшпиль', 'Captain'), 'ru');
});

test('trackLang: латиница без подсказок — английский', () => {
  assert.equal(trackLang('Drake', 'God\'s Plan'), 'en');
  assert.equal(trackLang('Nightcore', 'Drifters'), 'en');
});

test('trackLang: диакритика даёт подсказку о языке', () => {
  assert.equal(trackLang('Rammstein', 'Über alles'), 'de');
  assert.equal(trackLang('Édith Piaf', 'La vie en rose'), 'fr');
  assert.equal(trackLang('Rosalía', 'Pienso en tu mirá'), 'es');
});

test('trackLang: русское название при латинском артисте — русский', () => {
  assert.equal(trackLang('Toxi$', 'ЗНАК'), 'ru');
});

test('trackLang: пустой вход — null, а не падение', () => {
  assert.equal(trackLang('', ''), null);
  assert.equal(trackLang(null, null), null);
});

test('langProfile: веса складываются по языкам, отрицательные не идут', () => {
  const events = [
    { artist: 'Баста', title: 'Сансара' },
    { artist: 'Кино', title: 'Звезда' },
    { artist: 'Drake', title: 'God\'s Plan' },
    { artist: 'Bad', title: 'Track' },
  ];
  const weigh = (ev) => (ev.artist === 'Bad' ? -3 : 1);
  const got = langProfile(events, weigh);
  assert.equal(got.get('ru'), 2);
  assert.equal(got.get('en'), 1);
  assert.equal(got.has('bad'), false);
});

test('langProfile: без weightFn всё весит единицу', () => {
  const got = langProfile([{ artist: 'Кино', title: 'A' }]);
  assert.equal(got.get('ru'), 1);
});

test('langShares: доли нормированы в сумму 1', () => {
  const shares = langShares(new Map([['ru', 3], ['en', 1]]));
  assert.equal(shares.get('ru'), 0.75);
  assert.equal(shares.get('en'), 0.25);
});

test('langShares: пустой профиль — пустая карта', () => {
  assert.equal(langShares(new Map()).size, 0);
  assert.equal(langShares(null).size, 0);
});

test('langMultiplier: каталог уже даёт столько же — множитель 1', () => {
  // Слушаю 95% английского, каталог на 94% английский: поднимать нечего.
  assert.equal(langMultiplier(0.95, 0.94), 1);
  // И даже если каталог даёт больше — тоже 1, а не штраф.
  assert.equal(langMultiplier(0.3, 0.8), 1);
  assert.equal(langMultiplier(0.5, 0.5), 1);
  // Небольшой перекос — шум, а не сигнал: мёртвая зона.
  assert.equal(langMultiplier(0.5, 0.48), 1);
  assert.ok(LANG_DEAD_ZONE > 1 && LANG_DEAD_ZONE < 1.2);
});

test('langMultiplier: дефицит в каталоге поднимает язык', () => {
  // Слушаю 90% русского, а в каталоге его 6% — вот это и есть дефицит.
  const m = langMultiplier(0.9, 0.06);
  assert.ok(m > 1);
  assert.ok(m <= LANG_MAX_BOOST);
});

test('langMultiplier: сильный дефицит упирается в потолок, а не растёт без предела', () => {
  // Русского в каталоге 6%, слушаю 95%: соотношение ~16, но потолок держит.
  assert.equal(langMultiplier(0.95, 0.06), LANG_MAX_BOOST);
  assert.equal(langMultiplier(1, 0.005), LANG_MAX_BOOST);
});

test('langMultiplier: язык, которого в каталоге нет, не даёт бесконечности', () => {
  const m = langMultiplier(0.5, 0);
  assert.ok(m > 1);
  assert.equal(m, LANG_MAX_BOOST);
});

test('langMultiplier: пустой профиль — 1', () => {
  assert.equal(langMultiplier(0, 0.06), 1);
  assert.equal(langMultiplier(-1, 0.06), 1);
  assert.equal(langMultiplier(NaN, 0.06), 1);
});

test('langMultiplier: монотонно растёт с дефицитом', () => {
  // Значения подобраны ниже потолка: на 0.2 против каталога 0.06 множитель уже упирается.
  const a = langMultiplier(0.11, 0.1);
  const b = langMultiplier(0.13, 0.1);
  const c = langMultiplier(0.15, 0.1);
  assert.ok(a < b && b < c);
  assert.ok(c < LANG_MAX_BOOST);
});

test('langMultipliers: множители по профилю и каталогу', () => {
  const profile = new Map([['ru', 9], ['en', 1]]);
  const catalog = new Map([['ru', 0.06], ['en', 0.94]]);
  const mults = langMultipliers(profile, catalog);
  assert.ok(mults.get('ru') > 1);
  assert.equal(mults.get('en'), 1);
});

test('langMultipliers: пустой профиль — пустая карта', () => {
  assert.equal(langMultipliers(new Map(), new Map()).size, 0);
});

test('catalogLangShares: доли каталога считаются по тексту треков', () => {
  const rows = [
    { artist: 'Баста', title: 'Сансара' },
    { artist: 'Кино', title: 'Звезда' },
    { artist: 'Drake', title: 'Plan' },
    { artist: 'Drake', title: 'Plan 2' },
  ];
  const shares = catalogLangShares(rows);
  assert.equal(shares.get('ru'), 0.5);
  assert.equal(shares.get('en'), 0.5);
});

test('catalogLangShares: пустой каталог — пустая карта', () => {
  assert.equal(catalogLangShares([]).size, 0);
  assert.equal(catalogLangShares(null).size, 0);
});

test('langBonus: только подъём, потолок соблюдён', () => {
  assert.equal(langBonus(1), 0);
  assert.equal(langBonus(0.5), 0);
  assert.equal(langBonus(LANG_MAX_BOOST), LANG_BONUS_MAX);
  assert.ok(langBonus(LANG_MAX_BOOST) <= LANG_BONUS_MAX);
});

test('langBonus: добавка мала по сравнению с шагом косинусов', () => {
  // В каталоге шаг между соседями ~0.002: язык должен двигать десяток соседей,
  // а не переставлять далёкие треки.
  assert.ok(LANG_BONUS_MAX >= 0.01 && LANG_BONUS_MAX <= 0.05);
});

test('topLangs: главные языки с подписями, по убыванию доли', () => {
  const got = topLangs(new Map([['en', 10], ['ru', 5], ['de', 1]]), 2);
  assert.equal(got.length, 2);
  assert.equal(got[0].lang, 'en');
  assert.equal(got[0].label, 'английский');
  assert.ok(got[0].share > got[1].share);
});

test('topLangs: пустой профиль — пустой список', () => {
  assert.deepEqual(topLangs(new Map()), []);
});

test('langLabel: известный и неизвестный код', () => {
  assert.equal(langLabel('ru'), 'русский');
  assert.equal(langLabel('xx'), 'XX');
  assert.equal(langLabel(null), '');
});

test('langMultipliers: дизлайк языка опускает множитель ниже единицы', () => {
  // Буст поднимает язык, дизлайк — опускает. Симметрия важна: иначе
  // «не хочу английский» означало бы всего лишь «без буста».
  const profile = new Map([['en', 0.5], ['ru', 0.5]]);
  const shares = new Map([['en', 0.9], ['ru', 0.06]]);
  const plain = langMultipliers(profile, shares);
  assert.ok(plain.get('en') >= 1, 'без дизлайка английский не штрафуется');
  const banned = langMultipliers(profile, shares, { disliked: ['en'] });
  assert.equal(banned.get('en'), LANG_DISLIKE_MULT);
  assert.ok(banned.get('ru') >= 1, 'остальные языки не тронуты');
});

test('langMultipliers: пустой список дизлайков ничего не меняет', () => {
  const profile = new Map([['en', 0.5]]);
  const shares = new Map([['en', 0.9]]);
  assert.deepEqual(
    [...langMultipliers(profile, shares, { disliked: [] })],
    [...langMultipliers(profile, shares)],
  );
});

test('langPenalty: штраф не больше потолка буста и не глушит язык в ноль', () => {
  // Ноль превратил бы язык в жёсткий фильтр, а в каталоге английского 92%.
  assert.equal(langPenalty(1), 0);
  assert.equal(langPenalty(1.2), 0, 'выше единицы — это буст, не штраф');
  assert.equal(langPenalty(0), 0, 'ноль не должен давать бесконечный штраф');
  assert.ok(langPenalty(LANG_DISLIKE_MULT) <= 0);
  assert.ok(Math.abs(langPenalty(LANG_DISLIKE_MULT)) <= LANG_BONUS_MAX);
});

test('langPenalty и langBonus одного масштаба: дизлайк не сильнее буста', () => {
  assert.equal(Math.abs(langPenalty(LANG_DISLIKE_MULT)), langBonus(LANG_MAX_BOOST));
});

test('dominantLang: только подавляющий язык становится авто-языком волны', () => {
  const ru = new Map([['ru', 8], ['en', 1]]);
  assert.equal(dominantLang(ru), 'ru', '89% русского — язык определён автоматически');
  assert.equal(dominantLang(new Map([['ru', 6], ['en', 4]])), '', 'смесь 60/40 остаётся смешанной');
  assert.equal(dominantLang(new Map([['ru', 2]])), '', 'двух треков недостаточно для вывода');
  assert.equal(dominantLang(new Map([['en', 10]])), 'en', 'правило симметрично для английского');
  assert.equal(dominantLang(new Map()), '');
});
