import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickBest, parseCandidates, scoreCandidate, tokens } from './yt-resolve.mjs';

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
