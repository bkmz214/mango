import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pickBest, parseCandidates, scoreCandidate, tokens, isMusicCategory, NON_MUSIC_PENALTY } from './yt-resolve.mjs';

const PY = readFileSync(new URL('./yt-extract.py', import.meta.url), 'utf8');

const C = (id, title, duration, channel = '') => ({ id, title, duration, channel });

test('GERXMVP: короткое название U не заменяет YATA даже на канале артиста', () => {
  const u = C('jLalHbwQKcc', 'U', 99, 'GERXMVP - Topic');
  assert.equal(pickBest([u], 'GERXMVP', 'YATA'), null);
  assert.equal(pickBest([u], 'GERXMVP', 'U')?.id, u.id);
});

test('однословное название не растягивается до другого трека с тем же артистом', () => {
  const wrong = C('Nb_yknZaw2Y', 'Future - Trap Niggas', 184, 'Future');
  assert.equal(pickBest([wrong], 'Future', 'Trap'), null);
  const right = C('rightTrap', 'Future - Trap (Official Audio)', 184, 'Future');
  assert.equal(pickBest([right], 'Future', 'Trap')?.id, right.id);
});

test('однословное название принимает жанровую пометку, но не чужой трек', () => {
  const right = C('sSD8Jo9m7yc', 'floorage, Enmity - Outside (Hardtekk)', 139, 'Enmity');
  assert.equal(pickBest([right], 'floorage & Enmity', 'Outside')?.id, right.id);
  const slowed = C('RWZ-2i29TKo', 'floorage, Enmity - Outside (Hardtekk) (Slowed)', 136, 'FireSoundZ');
  assert.equal(pickBest([slowed], 'floorage & Enmity', 'Outside'), null);
  const wrong = C('Nb_yknZaw2Y', 'Future - Trap Niggas', 184, 'Future');
  assert.equal(pickBest([wrong], 'Future', 'Trap'), null);
});

test('tokens: пунктуация и регистр не мешают', () => {
  assert.deepEqual(tokens('Skryptonite — Вечно Молодой (feat. X)'), ['skryptonite', 'вечно', 'молодой', 'feat', 'x']);
});

test('pickBest: разложенная Ã в названии каталога совпадает с ILUSÃO на YouTube', () => {
  const row = C('te51jYZMnH4', 'ILUSÃO (Slowed)', 79, 'nashi');
  assert.equal(pickBest([row], 'Nashi', 'ILUSA\u0303O (Slowed)'), row);
  assert.equal(pickBest([row], 'Nashi', 'ILUSAO (Slowed)'), null);
});

test('pickBest: NFC для артиста и Topic-канала без подмены исполнителя', () => {
  const row = C('song', 'Café', 180, 'Jose\u0301 - Topic');
  assert.equal(pickBest([row], 'José', 'Café'), row);
  assert.equal(pickBest([row], 'Jose', 'Café'), null);
});

test('pickBest: Super и Ultra не заменяют обычные версии и друг друга', () => {
  const labels = ['Slowed', 'Super Slowed', 'Ultra Slowed', 'Sped Up', 'Super Sped Up', 'Ultra Sped Up'];
  for (const label of labels) {
    const row = C('song', `Nashi - NUMA (${label}) [Official Audio]`, 104, 'nashi');
    for (const requested of labels) {
      assert.equal(pickBest([row], 'Nashi', `NUMA (${requested})`), requested === label ? row : null, `${requested} → ${label}`);
    }
  }
});

test('pickBest: предпочитает оригинал, а не кавер и не часовой микс', () => {
  const c = [
    C('cover', 'Radiohead - Creep (acoustic cover by Somebody)', 240, 'Somebody'),
    C('mix', 'Radiohead - Creep 1 hour loop', 3600, 'Loops'),
    C('orig', 'Radiohead - Creep (Official Audio)', 238, 'Radiohead'),
  ];
  assert.equal(pickBest(c, 'Radiohead', 'Creep').id, 'orig');
});

test('pickBest: ускорение и замедление не заменяют оригинал даже без других кандидатов', () => {
  for (const label of ['sped up', 'Speed-Up', 'spedup', 'Slowed', 'slowed + reverb']) {
    const row = C('other', `Nashi - SARRA (${label})`, 99, 'nashi');
    assert.equal(pickBest([row], 'Nashi', 'SARRA'), null, label);
  }
});

test('pickBest: явно выбранная версия не заменяется оригиналом или другим треком той же версии', () => {
  const original = C('original', 'In The City', 156, 'Basstripper');
  const slow = C('slow', 'In The City (Slowed)', 168, 'Basstripper');
  assert.equal(pickBest([original, slow], 'Basstripper', 'In The City (Slowed)'), slow);
  assert.equal(pickBest([original], 'Basstripper', 'In The City (Slowed)'), null);
  const fast = C('fast', 'SARRA (sped up)', 99, 'nashi');
  assert.equal(pickBest([fast], 'Nashi', 'SARRA (Sped Up)'), fast);
  assert.equal(pickBest([fast], 'Nashi', 'LUME (Sped Up)'), null);
});

test('pickBest: название и канал со словами о скорости не теряются', () => {
  for (const name of ['Slow Down', 'Speed Up', 'Slowed', 'We Slowed Down']) {
    const row = C('song', `Artist - ${name} (Official Audio)`, 193, 'Artist');
    assert.equal(pickBest([row], 'Artist', name), row);
  }
  const row = C('normal', 'Gravity', 184, 'Artist Sped Up');
  assert.equal(pickBest([row], 'Artist', 'Gravity'), row);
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

// --- Регрессия 2026-12-12: кодировка ломала кириллицу ---
//
// Python на Windows писал stdout в cp1251, node читал его как UTF-8. Кириллица
// в cp1251 кодируется без ошибки, поэтому прежний фолбэк на ensure_ascii не
// срабатывал, и каждая русская буква приезжала символом-заменой U+FFFD:
// «Когда ты улыбаешься» → «����� �� ����������». Русские треки не совпадали по
// названию НИКОГДА и отдавали 504 «не нашлось». Тест держит обе половины
// правки: reconfigure в скрипте и PYTHONIOENCODING в спавне.
test('экстрактор переключает потоки на UTF-8', () => {
  assert.match(PY, /reconfigure\(encoding='utf-8'\)/,
    'без reconfigure(encoding="utf-8") кириллица в названиях приедет мусором, и русские треки не найдутся');
});

test('экстрактор запускается с PYTHONIOENCODING=utf-8', () => {
  const daemon = readFileSync(new URL('./yt-daemon.mjs', import.meta.url), 'utf8');
  assert.match(daemon, /PYTHONIOENCODING: 'utf-8'/,
    'вторая половина правки кодировки: без неё Windows отдаёт stdout в cp1251');
});

// --- Регрессия 2026-12-12: артист без названия выбирал чужую песню ---

test('pickBest: чужое название с канала артиста не выигрывает по одному артисту', () => {
  // Реальный случай: библиотечный трек «brxzilec — лепестками слёз (mylancore)»
  // разрешался в «рассвет х mylancore» того же канала — совпал только жанровый
  // хвост. Владелец слышал другую песню. У канала много треков, поэтому артист
  // сам по себе — не доказательство.
  const c = [
    C('wrong', 'рассвет х mylancore', 115, 'brxzilec'),
    C('other', 'мальчик мой x mylancore', 174, 'brxzilec'),
  ];
  assert.equal(pickBest(c, 'brxzilec', 'лепестками слёз (mylancore)'), null);
});

test('pickBest: длинное «soundcloud-имя» находит трек, когда все слова кандидата есть в запросе', () => {
  // Реальная выдача: запрос «Dylan Blake — The sexy you is out uh… Push the
  // feeling on x Hotel room», верный ролик называется «Push the feeling on x
  // Hotel room» (канал elude). Доля запроса в кандидате 7/13 = 0.54 — порог 0.8
  // не проходился, и трек не играл.
  const c = [C('right', 'Push the feeling on x Hotel room', 222, 'elude')];
  assert.equal(pickBest(c, 'Dylan Blake', 'The sexy you is out uh... Push the feeling on x Hotel room').id, 'right');
});

test('pickBest: покрытие не пропускает кандидата с лишними словами', () => {
  // Обратная сторона правила: если в названии кандидата есть слово, которого в
  // запросе нет, — это уже другой трек, а не «soundcloud-имя».
  const c = [C('x', 'Push the feeling on x Hotel room (Mk Dub Revisited Edit)', 244, 'Nightcrawlers')];
  assert.equal(pickBest(c, 'Dylan Blake', 'The sexy you is out uh... Push the feeling on x Hotel room'), null);
});

test('pickBest: Extended Mix другого исполнителя не подменяет tiktok edition (Hoodspire G)', () => {
  const wrong = C('wMhZeBqNJHM', 'Robbie Doherty - Call It What You Like (Extended Mix) [TikTok Viral]', 377, 'Myth of NYX');
  assert.equal(pickBest([wrong], 'Hoodspire G', 'call it what you like (tiktok edition)'), null);
  // Даже при заказанном Extended Mix исполнитель из префикса чужой — тоже отказ.
  assert.equal(pickBest([wrong], 'Hoodspire G', 'Call It What You Like (Extended Mix)'), null);
});

test('pickBest: Extended Mix не заменяет обычную версию своего артиста и наоборот', () => {
  const ext = C('ext1', 'Nashi - NUMA (Extended Mix)', 310, 'nashi');
  const orig = C('orig1', 'Nashi - NUMA', 175, 'nashi');
  assert.equal(pickBest([ext], 'Nashi', 'NUMA'), null);
  assert.equal(pickBest([orig], 'Nashi', 'NUMA (Extended Mix)'), null);
  assert.equal(pickBest([ext], 'Nashi', 'NUMA (Extended Mix)')?.id, 'ext1');
});

test('Extended Mix без пометки принимается только при совпадении длительности релиза', () => {
  const ext = C('kmWLgc_rBaA', 'Spitnoise & Alee - Our Harmony (Official Harmony Of Hardcore 2022 Anthem)', 342, 'MUKKE - MUSIC & PLAY');
  const orig = C('cP7b6PpTpwg', 'Our Harmony (Official Harmony of Hardcore 2022 Anthem)', 325, 'Spitnoise - Topic');
  const title = 'Our Harmony (Official Harmony of Hardcore 2022 Anthem) [Extended Mix]';
  assert.equal(pickBest([ext], 'Spitnoise & Alee', title), null, 'без длительности версия не подменяется');
  assert.equal(pickBest([orig], 'Spitnoise & Alee', title, 341), null, 'другая длительность — другая версия');
  assert.equal(pickBest([orig, ext], 'Spitnoise & Alee', title, 341)?.id, ext.id);
});

test('pickBest: правильный перезалив с исполнителем в префиксе и в канале продолжает работать', () => {
  const dup = C('ok1', 'Hoodspire G - call it what you like (TikTok edition)', 140, 'Hoodspire G');
  assert.equal(pickBest([dup], 'Hoodspire G', 'call it what you like (tiktok edition)')?.id, 'ok1');
});

test('pickBest: iTunes-хвост «(オリジナル)» не мешает найти оригинал на YouTube', () => {
  const right = C('eUhUgBKP2x8', '[HD] m.o.v.e./Days', 311, 'Initial D Media');
  const wrong = C('KoFSQeOAYz4', 'm.o.v.e / Rage your dream', 284, 'avex');
  assert.equal(pickBest([right], 'm.o.v.e', 'Days(オリジナル)')?.id, 'eUhUgBKP2x8');
  assert.equal(pickBest([wrong, right], 'm.o.v.e', 'Days(オリジナル)')?.id, 'eUhUgBKP2x8');
  const slowed = C('slow1', 'm.o.v.e / Days (Slowed)', 330, 'avex');
  assert.equal(pickBest([slowed], 'm.o.v.e', 'Days(オリジナル)'), null, 'slowed-версия не подменяет оригинал');
});

test('pickBest: нейтральные пометки «Оригинал»/«Original Mix» не требуются в заголовке ролика', () => {
  const row = C('orig2', 'm.o.v.e / Days', 311, 'Initial D Media');
  assert.equal(pickBest([row], 'm.o.v.e', 'Days (Оригинал)')?.id, 'orig2');
  const row2 = C('orig3', 'Days', 240, 'Some Uploader');
  assert.equal(pickBest([row2], 'm.o.v.e', 'Days (Original Mix)')?.id, 'orig3');
});

test('pickBest: Extended Mix дуэта с feat. в названии находится на канале основного артиста', () => {
  const official = C('Pz7hxydAzqA', '1234 (feat. MC Ambush) (Extended Mix)', 212, 'Afrojack');
  const reup = C('Xs2fapUD5G8', 'Afrojack & Fedde Le Grand - 1234 (Feat. MC Ambush) [Extended Mix]', 213, 'Housetime Is Anytime');
  const short = C('BeOZJATETps', "Afrojack x Fedde Le Grand - 1234 (feat. MC Ambush) [Official Lyric Video]", 159, "Spinnin' Records");
  const artist = 'AFROJACK & Fedde Le Grand';
  const title = '1234 (feat. MC Ambush) [Extended Mix]';
  assert.equal(pickBest([short, official], artist, title, 212)?.id, 'Pz7hxydAzqA');
  assert.equal(pickBest([short, reup], artist, title, 212)?.id, 'Xs2fapUD5G8');
  assert.equal(pickBest([short], artist, title, 212), null, 'обычная версия не подменяет Extended Mix');
  const wrong = C('wrong', 'Someone Else - 1234 (Extended Mix)', 215, 'Someone Else');
  assert.equal(pickBest([wrong], artist, title, 212), null, 'чужой артист с тем же названием не проходит');
});
