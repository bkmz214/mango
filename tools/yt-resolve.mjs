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
    .toLowerCase()
    .replace(/[()[\]{}]/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

const BAD = ['karaoke', 'караоке', 'instrumental', 'минус', 'cover', 'кавер', 'remix', 'ремикс',
  'nightcore', 'slowed', 'speedup', 'sped up', '8d', 'reverb', 'reaction', 'tutorial', 'lesson',
  'guitar', 'piano version', 'acapella', 'a cappella', 'chipmunk', 'bass boost'];
const GOOD = ['topic', 'audio', 'official', 'lyrics', 'lyric', 'hq', 'hd', 'visualizer'];

/**
 * Оценка кандидата. `rank` — позиция в выдаче YouTube (0 = первый), решает тай-брейк.
 */
export function scoreCandidate(c, artist, title, rank = 0) {
  const dur = Number(c.duration || 0);
  if (!Number.isFinite(dur) || dur < 40 || dur > 900) return -Infinity; // обрезки и часовые миксы
  const topics = new Set(tokens(title));
  const hit = tokens(c.title);
  if (hit.length === 0 || topics.size === 0) return -Infinity;

  // Доля слов запроса в заголовке. Именно доля: длинный мусорный заголовок не должен
  // выигрывать у точного совпадения за счёт лишних слов
  // («Брат - Вечно молодой вечно пьяный» против «Смысловые Галлюцинации - Вечно Молодой»).
  const matched = new Set(hit.filter((w) => topics.has(w))).size;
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
    ...tokens(c.channel || c.uploader || ''),
    ...tokens(c.title || ''),
  ]);
  // Для маркеров GOOD/BAD остаётся строка: там подстрочное совпадение и нужно
  // («lyrics», «visualizer» — часть длинного заголовка).
  const blob = [...blobWords].join(' ');
  const artistHit = artWords.length > 0 && artWords.every((w) => blobWords.has(w));
  if (artWords.length) score += artistHit ? 5 : -4;

  // Порог допуска. Без него проходило «похожее по словам»: для
  // «FM STAR — Between Humidity and Time» подходил ролик
  // «The Gap Between Humidity and Comfort» (совпало 3 слова из 4, 75%) с канала
  // Energy Attic — владелец слышал разговор про влажность вместо музыки.
  // Правило: либо совпал артист, либо название почти целиком.
  // Исключение — японские/иероглифические заголовки: там слова названия не
  // совпадут никогда, и единственный признак — канал артиста.
  if (!artistHit && titleRatio < 0.8) return -Infinity;

  for (const g of GOOD) if (blob.includes(g)) score += 0.5;
  for (const b of BAD) if (blob.includes(b)) score -= 6;
  if (dur >= 90 && dur <= 480) score += 1; // студийная длина правдоподобнее «extended mix»
  score -= 0.2 * Math.max(0, hit.length - topics.size); // хвост лишних слов
  score -= rank * 0.1; // при равной оценке выигрывает более релевантный по выдаче
  return score;
}

/**
 * Кандидаты yt-dlp → лучший ролик (или null, если всё мусор).
 * @param {{id:string,title:string,duration:number,channel?:string}[]} candidates
 */
export function pickBest(candidates, artist, title) {
  const list = candidates || [];
  let best = null;
  let bestScore = -Infinity;
  for (let i = 0; i < list.length; i += 1) {
    const s = scoreCandidate(list[i], artist, title, i);
    if (s > bestScore) { bestScore = s; best = list[i]; }
  }
  return bestScore === -Infinity || bestScore < 0 ? null : best;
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
export const RESOLVE_VERSION = 4;

export function loadResolveCache(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const now = Date.now();
    const out = {};
    for (const [k, v] of Object.entries(data)) if (v && v.v === RESOLVE_VERSION && now - (v.at || 0) < TTL_MS) out[k] = v;
    return out;
  } catch { return {}; }
}

export function saveResolveCache(file, cache) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(cache));
  } catch { /* кэш не критичен: переживём и без него */ }
}
