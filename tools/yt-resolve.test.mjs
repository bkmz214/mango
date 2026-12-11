import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickBest, parseCandidates, scoreCandidate, tokens, isMusicCategory, NON_MUSIC_PENALTY } from './yt-resolve.mjs';

const C = (id, title, duration, channel = '') => ({ id, title, duration, channel });

test('tokens: пунктуация и регистр не мешают', () => {
  assert.deepEqual(tokens('Skryptonite — Вечно Молодой (feat. X)'), ['skryptonite', 'вечно', 'молодой', 'feat', 'x']);
});

test('pickBest: предпочитает оригинал, а не кавер и не часовой микс', () => {
  const c = [
    C('cover', 'Radiohead - Creep (acoustic cover by Somebody)', 240, 'Somebody'),
    C('mix', 'Radiohead - Creep 1 hour loop', 3600, 'Loops'),
    C('orig', 'Radiohead - Creep (Official Audio)', 238, 'Radiohead'),
  ];
  assert.equal(pickBest(c, 'Radiohead', 'Creep').id, 'orig');
});

test('pickBest: караоке и ремикс проигрывают студийной записи', () => {
  const c = [
    C('karaoke', 'Creep (Karaoke Version) Radiohead', 239, 'Sing King'),
    C('remix', 'Creep (Remix) Radiohead', 300, 'DJ X'),
    C('studio', 'Creep', 239, 'Radiohead - Topic'),
  ];
  assert.equal(pickBest(c, 'Radiohead', 'Creep').id, 'studio');
});

test('pickBest: обрезки и слишком длинное отбрасываются', () => {
  const c = [C('short', 'Creep', 12), C('long', 'Creep full album', 4000)];
  assert.equal(pickBest(c, 'Radiohead', 'Creep'), null);
});

test('pickBest: без артиста в заголовке всё равно находит по названию', () => {
  const c = [C('x', 'Something Else', 200, 'Chan'), C('y', 'Kino Gruppa Krovi', 290, 'Kino')];
  assert.equal(pickBest(c, 'Kino', 'Gruppa Krovi').id, 'y');
});

test('pickBest: лишние слова в названии не дают выиграть у точного совпадения', () => {
  // Реальный случай: запрос «Вечно молодой», в выдаче мусор с тремя совпавшими словами.
  const c = [
    C('junk', 'Брат - Вечно молодой вечно пьяный', 187, 'WebM'),
    C('orig', 'Смысловые Галлюцинации - Вечно Молодой', 191, 'Смысловые Галлюцинации'),
  ];
  assert.equal(pickBest(c, 'Смысловые Галлюцинации', 'Вечно молодой').id, 'orig');
});

test('pickBest: чужой артист при полном совпадении названия проигрывает своему', () => {
  const c = [
    C('other', 'Natural Blues (live cover)', 244, 'Some Other Band'),
    C('mine', 'Creep', 238, 'Radiohead - Topic'),
  ];
  assert.equal(pickBest(c, 'Radiohead', 'Creep').id, 'mine');
});

test('scoreCandidate: мусорные маркеры режут оценку заметно', () => {
  const good = scoreCandidate(C('a', 'Creep Radiohead official audio', 238, 'Radiohead'), 'Radiohead', 'Creep');
  const bad = scoreCandidate(C('b', 'Creep Radiohead nightcore sped up', 238, 'Radiohead'), 'Radiohead', 'Creep');
  assert.ok(good > bad + 10, `good=${good} bad=${bad}`);
});

test('parseCandidates: разбирает вывод yt-dlp и терпит мусор', () => {
  const out = 'abc\t238\tCreep\tRadiohead\n\ndef\tbad\tНазвание\n';
  const list = parseCandidates(out);
  assert.equal(list.length, 1);
  assert.deepEqual(list[0], { id: 'abc', duration: 238, title: 'Creep', channel: 'Radiohead' });
});

// --- Регрессия 2026-12-06: артист сравнивался подстрокой ---
// Владелец услышал на станции «Для сна» обзор проектора звёздного неба вместо
// трека FM STAR. «star» совпадал со «Starry» и «START», бонус за артиста +5
// перекрывал правильный ролик.

test('pickBest: артист не совпадает подстрокой (Starry ≠ STAR)', () => {
  const c = [
    C('review', 'Comauo Ocean & Galaxy Projector Review — Is the Starry Sky Next?', 194, 'myantispyware'),
    C('music', '夜空を滑る雲の彼方', 222, 'FM STAR - Topic'),
  ];
  assert.equal(pickBest(c, 'FM STAR', 'Beyond the Clouds Sliding Across the Night Sky').id, 'music');
});

test('pickBest: артист не совпадает подстрокой (START ≠ STAR)', () => {
  const c = [
    C('tyla', 'Tyla - PUSH 2 START (Lyrics)', 156, 'Vibe Music'),
    C('fm', 'Between Humidity and Time', 158, 'FM STAR - Topic'),
  ];
  assert.equal(pickBest(c, 'FM STAR', 'Between Humidity and Time').id, 'fm');
});

test('scoreCandidate: чужой артист не получает бонус за часть слова', () => {
  const foreign = scoreCandidate(C('x', 'Starry Sky', 200, 'myantispyware'), 'FM STAR', 'Starry Sky');
  const own = scoreCandidate(C('y', 'Starry Sky', 200, 'FM STAR - Topic'), 'FM STAR', 'Starry Sky');
  assert.ok(own > foreign, `own=${own} foreign=${foreign}`);
});

test('scoreCandidate: маркер GOOD всё ещё работает подстрокой', () => {
  // «lyrics» бывает частью длинного заголовка — подстрочное совпадение тут нужно.
  const withLyrics = scoreCandidate(C('a', 'Creep (Lyrics)', 238, 'Chan'), 'Radiohead', 'Creep');
  const plain = scoreCandidate(C('b', 'Creep', 238, 'Chan'), 'Radiohead', 'Creep');
  assert.ok(withLyrics > plain, `lyrics=${withLyrics} plain=${plain}`);
});

test('pickBest: половины названия мало — нужен артист или почти полное совпадение', () => {
  // Реальная выдача по «FM STAR — Between Humidity and Time»: все кандидаты про
  // погоду. «The Gap Between Humidity and Comfort» совпал на 3 слова из 4.
  const c = [
    C('gap', 'The Gap Between Humidity and Comfort', 135, 'Energy Attic'),
    C('nf', 'NF - Time', 244, 'NFrealmusic'),
  ];
  assert.equal(pickBest(c, 'FM STAR', 'Between Humidity and Time'), null);
});

test('pickBest: иероглифический заголовок проходит по каналу артиста', () => {
  // Слова названия не совпадут никогда, единственный признак — канал.
  const c = [C('jp', '夜空を滑る雲の彼方', 222, 'FM STAR - Topic')];
  assert.equal(pickBest(c, 'FM STAR', 'Beyond the Clouds Sliding Across the Night Sky').id, 'jp');
});

// --- категория ролика: не-Music не должен выигрывать у музыки ---
//
// Замер 2026-12-11 по 10 реальным запросам: 2 из 10 выбранных роликов были не
// музыкой. «Roblox — TV News Channel Music» лежит в People & Blogs, и именно
// это владелец называл «рандомные видео вместо песен».

test('isMusicCategory: Music узнаётся, чужие категории — нет', () => {
  assert.equal(isMusicCategory(['Music']), true);
  assert.equal(isMusicCategory(['People & Blogs']), false);
  assert.equal(isMusicCategory(['Gaming']), false);
  assert.equal(isMusicCategory([]), false);
  assert.equal(isMusicCategory(null), false);
  assert.equal(isMusicCategory(undefined), false);
});

test('isMusicCategory: строка тоже принимается (yt-dlp отдаёт список)', () => {
  assert.equal(isMusicCategory("['Music']"), true);
  assert.equal(isMusicCategory('Music'), true);
  assert.equal(isMusicCategory('People & Blogs'), false);
});

test('pickBest: ролик не-Music проигрывает ролику Music при прочих равных', () => {
  // Один и тот же трек, две загрузки. Без категории победил бы первый по выдаче.
  const music = { id: 'm', title: 'Daft Punk - Get Lucky', duration: 248, channel: 'Daft Punk', categories: ['Music'] };
  const blog = { id: 'b', title: 'Daft Punk - Get Lucky', duration: 248, channel: 'Daft Punk', categories: ['People & Blogs'] };
  assert.equal(pickBest([blog, music], 'Daft Punk', 'Get Lucky').id, 'm');
});

test('pickBest: категория не перебивает явно лучший ролик', () => {
  // Верная музыка с чужой меткой против каверa: качество совпадения важнее.
  const good = { id: 'g', title: 'Radiohead - Creep (Official Audio)', duration: 238, channel: 'Radiohead', categories: ['People & Blogs'] };
  const cover = { id: 'c', title: 'Creep karaoke cover', duration: 238, channel: 'KaraokeChannel', categories: ['Music'] };
  assert.equal(pickBest([good, cover], 'Radiohead', 'Creep').id, 'g');
});

test('pickBest: если музыки в выдаче нет вовсе — играем что есть, а не молчим', () => {
  // Штраф не должен приводить к тишине: второй заход без категорий.
  const only = { id: 'x', title: 'Nirvana - Smells Like Teen Spirit (Lyrics)', duration: 301, channel: '7clouds Rock', categories: ['People & Blogs'] };
  const got = pickBest([only], 'Nirvana', 'Smells Like Teen Spirit');
  assert.ok(got, 'ролик обязан выбраться, а не пропасть из-за метки');
  assert.equal(got.id, 'x');
});

test('NON_MUSIC_PENALTY: достаточно, чтобы проиграть точному совпадению', () => {
  // Полное совпадение названия и артиста даёт ~10 + 5; штраф обязан быть
  // заметным, но не отменять выбор целиком (иначе тишина вместо музыки).
  assert.ok(NON_MUSIC_PENALTY >= 5, 'слишком мягкий штраф: не-музыка всё равно выиграет');
  assert.ok(NON_MUSIC_PENALTY <= 15, 'слишком жёсткий штраф: верная музыка с чужой меткой пропадёт');
});

test('parseCandidates: категория в выводе не ломает разбор', () => {
  const out = 'abc\t240\tTitle\tChannel\tMusic';
  const list = parseCandidates(out);
  assert.equal(list.length, 1);
  assert.equal(list[0].id, 'abc');
});
