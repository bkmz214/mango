// Выбор правильного ролика YouTube под трек и учёт уже выбранных.
//
// yt-dlp `ytsearch1:` берёт первый результат — это регулярно кавер, ремикс или чужая
// песня с похожим названием. Здесь кандидаты оцениваются по длительности, совпадению
// слов, артисту в канале и мусорным маркерам в заголовке.
import path from 'node:path';
import fs from 'node:fs';

/** Слова заголовка: нижний регистр, без пунктуации, без служебных скобок. */
export function tokens(s) {
  return String(s || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[()[\]{}]/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

// Нейтральные издательские пометки в конце названия: у Apple «Our Power», а в
// Яндексе «Our Power (Original Mix)» — это один и тот же оригинал. Никогда не
// снимаем версии исполнения (Sped Up, Slowed, Remix, Nightcore, Cover, Karaoke):
// их смешение означает, что человек слышит не ту запись.
const NEUTRAL_EDITION = /[\(\[]\s*(?:original mix|original version|original|radio edit|club mix|extended mix|main mix|album version|explicit|clean|оригинальная версия|оригинал|оригинальная|オリジナルバージョン|オリジナル・バージョン|オリジナル)\s*[\)\]]/gi

export function stripEditionSuffix(title) {
  return String(title || '')
    .replace(NEUTRAL_EDITION, ' ')
    .replace(/\s+-\s+(?:original mix|radio edit)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
}

const BAD = ['karaoke', 'караоке', 'instrumental', 'минус', 'cover', 'кавер', 'remix', 'ремикс',
  'nightcore', 'slowed', 'speedup', 'sped up', '8d', 'reverb', 'reaction', 'tutorial', 'lesson',
  'guitar', 'piano version', 'acapella', 'a cappella', 'chipmunk', 'bass boost'];
const GOOD = ['topic', 'audio', 'official', 'lyrics', 'lyric', 'hq', 'hd', 'visualizer'];
// Слова версии/жанра, которые можно дописать к однословному названию:
// «floorage, Enmity - Outside (Hardtekk)» — это тот же трек «Outside».
// Незнакомые лишние слова («Trap Niggas» для «Trap») по-прежнему запрещены.
const TITLE_MODIFIERS = new Set(['hardtekk', 'hardstyle', 'hardcore', 'uptempo', 'rawstyle',
  'hardbass', 'jumpstyle', 'mylancore', 'phonk', 'funk', 'slowed', 'sped', 'speedup',
  'nightcore', 'reverb', 'super', 'ultra']);

// Сравниваем версию отдельно: общий хвост «sped up» не доказывает совпадение названий.
// Только метка в конце заголовка, не имя канала и не слова внутри «We Slowed Down».
function tempoTitle(value, artist) {
  const words = tokens(value);
  const match = /^(.+?) (?:(super|ultra) )?(spee?d ?up|slowed)(?: (?:reverb|echo))*(?: version)?(?: official)?(?: audio| video| lyrics)?$/.exec(words.join(' '));
  if (!match || match[1] === tokens(artist).join(' ')) return { words, tempo: '' };
  const tempo = (match[2] || '') + (match[3] === 'slowed' ? 'slow' : 'fast');
  return { words: match[1].split(' '), tempo };
}

/**
 * Штраф за ролик, который YouTube не считает музыкой.
 *
 * Замер 2026-12-11 по 10 реальным запросам: 2 из 10 выбранных роликов лежали
 * в категории не Music. Один — «Roblox TV News Channel Music» в People & Blogs
 * (ровно та жалоба «рандомные видео вместо песен»), второй — лирикс-видео
 * Nirvana, тоже People & Blogs, хотя внутри верная песня.
 *
 * Поэтому это ШТРАФ, а не запрет: категория врёт в обе стороны. При запрете
 * верная музыка с чужой меткой пропала бы совсем. Штраф 8 больше, чем даёт
 * точное совпадение названия без артиста (10 против 5+10 у полного), поэтому
 * при наличии настоящей музыки в выдаче она выигрывает, а если музыки нет
 * вовсе — играем то, что есть, а не молчим.
 */
export const NON_MUSIC_PENALTY = 8;

/** Есть ли в строке слово, которое вообще можно сравнить (латиница/кириллица). */
const COMPARABLE = /[\p{Script=Latin}\p{Script=Cyrillic}]/u;
function hasComparableWord(words) {
  return words.some((w) => w.length >= 3 && COMPARABLE.test(w));
}

/** Считает ли YouTube этот ролик музыкой. Пустой список — «не знаем». */
export function isMusicCategory(categories) {
  const list = Array.isArray(categories)
    ? categories
    : String(categories || '').split(/[,;|]/).map((s) => s.trim())
  for (const c of list) if (/music/i.test(String(c))) return true
  return false
}

/**
 * Оценка кандидата. `rank` — позиция в выдаче YouTube (0 = первый), решает тай-брейк.
 */
function translatedTitle(title) {
  return /^([а-яё]{5,})\s*\([a-z]{3,}\)$/i.exec(String(title).trim())?.[1].toLowerCase();
}

// Стилизованное написание допускается только при совпадении канала артиста.
function mixedCyrillic(word) {
  if (!/[а-яё]/.test(word)) return word;
  return word.replace(/[abcehkmnoptxy]/g, c => 'авсенкмнортху'['abcehkmnoptxy'.indexOf(c)]);
}

export function scoreCandidate(c, artist, title, rank = 0, releaseDuration = 0) {
  const dur = Number(c.duration || 0);
  if (!Number.isFinite(dur) || dur < 40 || dur > 900) return -Infinity; // обрезки и часовые миксы
  // Нейтральные пометки издания («(Original Mix)», «(オリジナル)») не должны
  // требовать того же хвоста в заголовке ролика: иначе iTunes-оригинал
  // «Days(オリジナル)» не находил YouTube-ролик «m.o.v.e./Days».
  const requested = tempoTitle(stripEditionSuffix(stripCredits(title)) || title);
  // «(feat. …)» в ролике — такой же кредит, как в названии релиза: без снятия
  // у однословного «1234 (feat. MC Ambush)» в кандидате оставались mc/ambush,
  // и правило однословного названия отбрасывало все полные версии. Снимаем
  // только feat-кредиты, не «(Official Audio)» — иначе служебные пометки
  // перестают штрафоваться как лишние слова и перезалив обгоняет оригинал.
  const candidate = tempoTitle(stripEditionSuffix(stripFeatCredits(c.title)), artist);
  if (requested.tempo !== candidate.tempo) return -Infinity;
  const topics = new Set(requested.words);
  const hit = candidate.words;
  if (hit.length === 0 || topics.size === 0) return -Infinity;

  // Доля слов запроса в заголовке. Именно доля: длинный мусорный заголовок не должен
  // выигрывать у точного совпадения за счёт лишних слов
  // («Брат - Вечно молодой вечно пьяный» против «Смысловые Галлюцинации - Вечно Молодой»).
  const base = translatedTitle(title);
  const channel = tokens(c.channel || c.uploader);
  const sameChannel = base && tokens(artist).length > 0 && tokens(artist).every(w => channel.includes(w));
  const stylized = sameChannel && (hit.length === 1 || hit[1] === 'by') && mixedCyrillic(hit[0]) === base;
  const matched = stylized ? topics.size : new Set(hit.filter((w) => topics.has(w))).size;
  const titleRatio = matched / topics.size;
  let score = titleRatio * 10;

  // Артист весомее названия: чужой исполнитель — почти всегда не тот трек, а
  // «правильный исполнитель + другое название» — законный релиз/версия.
  //
  // Сравниваем СЛОВА, а не подстроку. Подстрочный вариант пропускал чужое:
  // артист «FM STAR» совпадал со «Starry Sky» (обзор проектора) и «PUSH 2
  // START» (Tyla), и оба выигрывали у правильного ролика — владелец слышал
  // мужчину, рассказывающего про проектор, вместо музыки.
  const artWords = tokens(artist).filter((w) => w.length > 2);
  const blobWords = new Set([
    ...hit,
    ...channel,
    ...tokens(c.title || ''),
  ]);
  // Для маркеров GOOD/BAD остаётся строка: там подстрочное совпадение и нужно
  // («lyrics», «visualizer» — часть длинного заголовка).
  const blob = [...blobWords].join(' ');
  const artistHit = artWords.length > 0 && artWords.every((w) => blobWords.has(w));
  // У дуэта официальный ролик часто лежит на канале только основного артиста
  // («Afrojack» у «AFROJACK & Fedde Le Grand»): второй исполнитель не звучит
  // ни в канале, ни в заголовке. Такой кредит принимаем, но только при полном
  // совпадении названия и версии — иначе это чужой трек с того же канала.
  const primaryName = String(artist || '').split(/\s*(?:,|&|;|×|\bfeat\.?\b|\bft\.?\b|\bfeaturing\b|\s+x\s+)\s*/i)[0]
  const primaryWords = tokens(primaryName).filter((w) => w.length > 2)
  const primaryChannel = primaryWords.length > 0 && primaryWords.length < artWords.length &&
    primaryWords.every((w) => channel.includes(w) && artWords.includes(w))
  const creditChannel = !artistHit && primaryChannel
  if (base && artWords.length && !artistHit && !creditChannel) return -Infinity;
  for (const markers of [['remix', 'ремикс'], ['cover', 'кавер']]) {
    if (markers.some(w => topics.has(w)) !== markers.some(w => hit.includes(w))) return -Infinity;
  }
  // Extended Mix — отдельная длинная аранжировка: не подменяет обычную или
  // tiktok-версию (жалоба: Hoodspire G «tiktok edition» играл Robbie Doherty Extended Mix).
  const extended = (s) => /\bextended(?:\s+(?:mix|version))?\b/i.test(String(s || ''));
  const wantExtended = extended(title);
  const gotExtended = extended(c.title);
  if (wantExtended !== gotExtended) {
    // Иногда экстендед лежит без пометки в названии. Подменять версию можно
    // только по точной длительности релиза: 5:42 против 5:25 — разные версии.
    const ref = Number(releaseDuration);
    const sameLength = wantExtended && !gotExtended && Number.isFinite(ref) && ref > 0 &&
      Math.abs(dur - ref) <= Math.max(3, ref * 0.01);
    if (!sameLength) return -Infinity;
  }
  // Заголовок вида «Чужой Артист - Название» с левым префиксом другого исполнителя:
  // даже при совпадении 80% слов это чужой релиз, а не перезалив нашего трека.
  if (!artistHit && !creditChannel && artWords.length) {
    const dash = /^([^-–—]+?)\s+[-–—]\s+(.+)$/.exec(String(c.title || '').trim());
    if (dash) {
      const prefixWords = new Set(tokens(dash[1]));
      if (hasComparableWord([...prefixWords]) && !artWords.some(w => prefixWords.has(w))) return -Infinity;
    }
  }
  // У Topic имя канала указывает исполнителя. Совпадение названия само по себе
  // не оправдывает чужой релиз; у дуэта канал может принадлежать одному участнику.
  const topic = /^(.+?)\s+-\s+Topic\s*$/i.exec(c.channel || c.uploader || '');
  if (topic && !artistHit && !creditChannel && hasComparableWord(artWords)) {
    const channelWords = tokens(topic[1]);
    if (hasComparableWord(channelWords) && !artWords.some(w => channelWords.includes(w))) return -Infinity;
  }
  if (artWords.length) score += artistHit ? 5 : creditChannel ? 2 : -4;

  // Порог допуска. Без него проходило «похожее по словам»: для
  // «FM STAR — Between Humidity and Time» подходил ролик
  // «The Gap Between Humidity and Comfort» (совпало 3 слова из 4, 75%) с канала
  // Energy Attic — владелец слышал разговор про влажность вместо музыки.
  //
  // Правило: нужно свидетельство про НАЗВАНИЕ. Артист сам по себе — не
  // свидетельство, потому что у канала много треков (см. ниже). Название
  // считается совпавшим, если оно почти целиком в заголовке (0.8) либо —
  // новый случай 2026-12-12 — целиком содержится в запросе.
  //
  // Обратная сторона (замер 2026-12-12, реальная жалоба «играет не то»):
  // «brxzilec — лепестками слёз (mylancore)» выбирало «рассвет х mylancore» с
  // того же канала — совпал только жанровый хвост «mylancore», а артист давал
  // +5. Поэтому при совпавшем артисте название всё равно обязано совпасть
  // хотя бы наполовину.
  //
  // Покрытие кандидата запросом. Длинные «soundcloud-имена» — это один трек,
  // где название стоит во второй половине: «The sexy you is out uh… Push the
  // feeling on x Hotel room». Доля запроса в кандидате там 7/13 = 0.54, порог
  // 0.8 не проходится, хотя ВСЕ слова кандидата есть в запросе. Раньше такой
  // трек просто не играл (504). Минимум два значимых слова — иначе под правило
  // попал бы ролик с названием в одно слово.
  const candWords = [...new Set(hit)].filter((w) => w.length > 2);
  // Однословное название вроде «Trap» не доказывает, что «Trap Niggas» — тот
  // же трек. Разрешаем только служебные пометки и имя исполнителя.
  if (topics.size === 1) {
    const only = [...topics][0];
    if (only.length > 2) {
      const noise = new Set(['official', 'audio', 'video', 'lyrics', 'lyric', 'visualizer', 'music', 'hq', 'hd', 'topic', 'explicit', 'clean', 'feat', 'ft', 'featuring']);
      const allowed = new Set([...topics, ...tokens(artist), ...noise, ...TITLE_MODIFIERS]);
      if (hit.some((w) => w.length > 2 && !allowed.has(w))) return -Infinity;
    }
  }
  const covered = candWords.length >= 2 && candWords.every((w) => topics.has(w));
  // Иероглифический заголовок кандидата сравнивать не с чем (слова не совпадут
  // никогда) — там единственный признак остаётся канал артиста.
  // Даже одна буква или цифра может быть названием отдельного сингла.
  const candComparable = hit.some(w => COMPARABLE.test(w) || /\d/.test(w));
  if (!candComparable) {
    if (!artistHit) return -Infinity;
  } else if (!covered && titleRatio < 0.8 && !(artistHit && titleRatio >= 0.5) && !(creditChannel && titleRatio >= 0.8)) {
    return -Infinity;
  }
  // Покрытие — такой же сильный признак, как совпадение артиста: им закрываем
  // штраф за чужой канал у перезалива.
  if (covered && !artistHit) score += 4;

  for (const g of GOOD) if (blob.includes(g)) score += 0.5;
  for (const b of BAD) if (blob.includes(b)) score -= 6;
  // Категория известна только когда кандидата извлекли полностью: плоский
  // поиск её не отдаёт. Если она есть и это не музыка — штраф, не запрет.
  if (c.categories && !isMusicCategory(c.categories)) score -= NON_MUSIC_PENALTY;
  if (dur >= 90 && dur <= 480) score += 1; // студийная длина правдоподобнее «extended mix»
  score -= 0.2 * Math.max(0, hit.length - topics.size); // хвост лишних слов
  score -= rank * 0.1; // при равной оценке выигрывает более релевантный по выдаче
  return score;
}

/**
 * Кандидаты yt-dlp → лучший ролик (или null, если всё мусор).
 *
 * Второй заход без категорий нужен, чтобы штраф не приводил к тишине: если
 * в выдаче вообще нет музыки, лучше сыграть то, что есть (прежнее поведение),
 * чем не сыграть ничего. Молчание честнее только когда нет ПОДХОДЯЩЕГО ролика,
 * а не когда у всех неверная метка категории.
 *
 * @param {{id:string,title:string,duration:number,channel?:string,categories?:string[]}[]} candidates
 */
export function pickBest(candidates, artist, title, releaseDuration = 0) {
  const pick = (list) => {
    let best = null;
    let bestScore = -Infinity;
    for (let i = 0; i < list.length; i += 1) {
      const s = scoreCandidate(list[i], artist, title, i, releaseDuration);
      if (s > bestScore) { bestScore = s; best = list[i]; }
    }
    return bestScore === -Infinity || bestScore < 0 ? null : best;
  };
  const list = candidates || [];
  const withCat = pick(list);
  if (withCat) return withCat;
  // Никто не прошёл — возможно, из-за штрафа за категорию. Пробуем без него.
  return pick(list.map((c) => (c && c.categories ? { ...c, categories: null } : c)));
}

/** Разбирает stdout `yt-dlp --print "%(id)s\t%(duration)s\t%(title)s\t%(channel)s"`. */
export function parseCandidates(stdout) {
  return String(stdout || '')
    .split('\n')
    .map((line) => line.split('\t'))
    .filter((cols) => cols.length >= 3 && cols[0] && /^\d+$/.test((cols[1] || '').trim()))
    .map(([id, duration, title, channel]) => ({ id: id.trim(), duration: Number(duration) || 0, title: title || '', channel: channel || '' }));
}

const TTL_MS = 30 * 24 * 3600 * 1000;

// Версия выбора ролика. Записи без неё сделаны старым ранжированием, которое
// сравнивало артиста подстрокой: «FM STAR» совпадал со «Starry Sky», и на
// станции «Для сна» вместо музыки играл обзор проектора. Такой кэш живёт 30
// дней, поэтому версию поднимаем при каждом изменении scoreCandidate.
//
// 5 (2026-12-11) — добавлен штраф за категорию не-Music. Записи версии 4
// выбирались без этой проверки, поэтому в них остались ролики вроде «Roblox
// TV News» (замер: 2 из 10 выбранных были не музыкой). Цена подъёма — 122
// записи переразрешатся при первом воспроизведении, ~1.5-3 с на трек, и
// часть аудиокэша перекачается под новые id. Это дешевле, чем 30 дней играть
// чужое видео.
// 6 (2026-12-12) — артист без названия больше не проходит, добавлено покрытие
// кандидата запросом. Записи версии 5 выбирались правилом «совпал артист ИЛИ
// название»: у канала с десятком треков это давало любую песню того же
// артиста (замер: «brxzilec — лепестками слёз» → «рассвет х mylancore»).
// Подъём версии переразрешит 122 записи и перекачает часть аудиокэша под
// новые id. Дешевле, чем месяцами играть чужую песню.
// 7 — исключаем одноимённые записи чужих исполнителей на Topic-каналах.
// 8 (2026-12-26) — Extended Mix не подменяет tiktok/обычную версию, а ролик с
// префиксом другого исполнителя («Robbie Doherty - ...») не проходит без совпадения
// артиста. Подъём сбрасывает и yt-resolve.json, и метки скачанных .webm/.m4a.
// 9 (2026-12-30) — однословное название больше не принимает ролик с лишними
// словами («Future — Trap» больше не превращается в «Trap Niggas»).
// 10 (2026-12-31) — нейтральные пометки издания («Original Mix», «Оригинал»,
// «オリジナル») не требуются в заголовке ролика; для них длительность релиза
// отсекает одноимённую чужую запись (m.o.v.e «Days(オリジナル)» 5:10).
// 11: снимаем «(feat. …)» с названия кандидата и принимаем канал основного
// артиста дуэта при полном совпадении названия и версии.
export const RESOLVE_VERSION = 11;

export function loadResolveCache(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const now = Date.now();
    const out = {};
    for (const [k, v] of Object.entries(data)) {
      if (!v || v.v !== RESOLVE_VERSION || now - (v.at || 0) >= TTL_MS) continue;
      // Старый кэш не сохранял канал, поэтому только двуязычные записи
      // без подтверждения артиста проверяем заново, не сбрасывая остальной кэш.
      if (v.id && k.includes('|') && translatedTitle(k.slice(k.indexOf('|') + 1)) && !v.channel &&
          !tokens(k.split('|')[0]).every(w => tokens(v.title).includes(w))) continue;
      // Старые alt — любые ID из поиска без метаданных для проверки. Сохраняем
      // основной выбор, а запасные при необходимости найдём заново.
      delete v.alt;
      out[k] = v;
    }
    return out;
  } catch { return {}; }
}

export function saveResolveCache(file, cache) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(cache));
  } catch { /* кэш не критичен: переживём и без него */ }
}
export function stripCredits(title) {
  return String(title || '').replace(/\([^()]*\)|\[[^\[\]]*\]/g, group => {
    const text = group.slice(1, -1).trim()
    if (/^(?:official (?:audio|music video|video)|explicit(?: lyrics)?)$/i.test(text)) return ' '
    if (/^(?:feat\.?|ft\.?|prod\.? by)\s+.+/i.test(text) && !/\b(?:mix|remix|edit|live|cover|version|slowed|sped|instrumental|acoustic)\b/i.test(text)) return ' '
    return group
  }).trim()
}

function stripFeatCredits(title) {
  return String(title || '').replace(/\([^()]*\)|\[[^\[\]]*\]/g, group => {
    const text = group.slice(1, -1).trim()
    if (/^(?:feat\.?|ft\.?|featuring)\s+.+/i.test(text) && !/\b(?:mix|remix|edit|live|cover|version|slowed|sped|instrumental|acoustic)\b/i.test(text)) return ' '
    return group
  }).trim()
}
