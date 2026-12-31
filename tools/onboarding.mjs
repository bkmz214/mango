// Холодный старт: кластеры каталога, выбор пользователя, профиль вкуса.
// Чистые функции + CLI, без HTTP. Данные — data/catalog.db, выбор — data/onboarding.json.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openCatalog, listWithVectors } from './catalog.mjs';
import { cosine } from './wave-catalog.mjs';
import { seedTags } from './first-run-seed.mjs';
import { playlistTrackKey } from './playlist-taste.mjs';
import { ALWAYS_TILE_TAGS, TILE_TAG_ORDER } from './genre-styles.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_DB = resolve(HERE, '../data/catalog.db');
const DEFAULT_CHOICE = resolve(HERE, '../data/onboarding.json');

/** Детерминированный ГПСЧ (mulberry32): одинаковый seed — одинаковые центроиды. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function dist(a, b) {
  return 1 - cosine(a, b);
}

function normalize(vec) {
  let n = 0;
  for (const v of vec) n += v * v;
  n = Math.sqrt(n);
  if (n === 0) return vec;
  for (let i = 0; i < vec.length; i += 1) vec[i] /= n;
  return vec;
}

function meanVector(vectors, dim) {
  const acc = new Float32Array(dim);
  if (!vectors.length) return acc;
  for (const v of vectors) {
    const n = Math.min(dim, v.length);
    for (let i = 0; i < n; i += 1) acc[i] += v[i];
  }
  for (let i = 0; i < dim; i += 1) acc[i] /= vectors.length;
  return acc;
}

/**
 * k-means++ на косинусном расстоянии.
 * @returns {{ centroids: Float32Array[], assign: number[] }}
 */
export function kmeansVectors(vectors, k, { seed = 42, iters = 25 } = {}) {
  const pts = (vectors || []).filter((v) => v && v.length);
  if (!pts.length) return { centroids: [], assign: [] };
  const dim = pts[0].length;
  const kk = Math.max(1, Math.min(Math.floor(k) || 1, pts.length));
  const rand = rng(seed);

  // k-means++: первый центр случайный, каждый следующий — с вероятностью ~ D^2.
  const centroids = [Float32Array.from(pts[Math.floor(rand() * pts.length)])];
  const d2 = new Float64Array(pts.length).fill(Infinity);
  while (centroids.length < kk) {
    const last = centroids[centroids.length - 1];
    let total = 0;
    for (let i = 0; i < pts.length; i += 1) {
      const d = dist(pts[i], last);
      if (d * d < d2[i]) d2[i] = d * d;
      total += d2[i];
    }
    if (total <= 0) {
      // Все точки совпали: добираем недостающие центры по индексу.
      centroids.push(Float32Array.from(pts[centroids.length % pts.length]));
      continue;
    }
    let target = rand() * total;
    let pick = pts.length - 1;
    for (let i = 0; i < pts.length; i += 1) {
      target -= d2[i];
      if (target <= 0) { pick = i; break; }
    }
    centroids.push(Float32Array.from(pts[pick]));
  }

  const assign = new Array(pts.length).fill(0);
  for (let it = 0; it < Math.max(1, iters); it += 1) {
    let moved = false;
    for (let i = 0; i < pts.length; i += 1) {
      let best = 0;
      let bestD = Infinity;
      for (let c = 0; c < centroids.length; c += 1) {
        const d = dist(pts[i], centroids[c]);
        if (d < bestD) { bestD = d; best = c; }
      }
      if (assign[i] !== best) { assign[i] = best; moved = true; }
    }

    const buckets = Array.from({ length: centroids.length }, () => []);
    for (let i = 0; i < pts.length; i += 1) buckets[assign[i]].push(i);
    for (let c = 0; c < centroids.length; c += 1) {
      if (!buckets[c].length) continue;
      const next = meanVector(buckets[c].map((i) => pts[i]), dim);
      centroids[c] = next;
    }

    // Пустой кластер забирает самую далёкую от своего центра точку — без случайности.
    for (let c = 0; c < centroids.length; c += 1) {
      if (buckets[c].length) continue;
      let far = -1;
      let farD = -1;
      for (let i = 0; i < pts.length; i += 1) {
        const d = dist(pts[i], centroids[assign[i]]);
        if (d > farD) { farD = d; far = i; }
      }
      if (far < 0) break;
      assign[far] = c;
      moveTo(buckets, assign, far);
      centroids[c] = Float32Array.from(pts[far]);
      moved = true;
    }

    if (!moved) break;
  }

  return { centroids, assign };
}

function moveTo(buckets, assign, idx) {
  for (const b of buckets) {
    const pos = b.indexOf(idx);
    if (pos >= 0) b.splice(pos, 1);
  }
  buckets[assign[idx]].push(idx);
}

/** Основной исполнитель: «A feat. B» -> «A». */
/** Все участники коллаборации в нижнем регистре: «X, Y feat. Z» → [x, y, z]. */
export function artistNameParts(artist) {
  return String(artist || '')
    .split(/\s*(?:,|;|\/|&|\bfeat\.?\b|\bft\.?\b|\bwith\b)\s*/i)
    .map((part) => part.toLowerCase().trim())
    .filter(Boolean);
}

/**
 * Совпадают ли кредиты артистов хотя бы одним именем.
 *
 * В подсказках онбординга артист приходит строкой кредита («Hardx, NX!ZE»),
 * а в каталоге и iTunes та же пара записана как «Hardx & NXZE». Сравнение
 * целых строк теряло таких исполнителей, и в профиль попадал только один
 * жанр. Достаточно совпадения любого имени из состава.
 */
export function artistCreditMatches(a, b) {
  const left = artistNameParts(a);
  const right = new Set(artistNameParts(b));
  return left.some((part) => right.has(part));
}

export function primaryArtist(artist) {

  return String(artist || '')
    .split(/\s*(?:,|;|\/|&|\bfeat\.?\b|\bft\.?\b|\bwith\b)\s*/i)[0]
    .trim() || String(artist || '').trim();
}

/** Жанр iTunes на русском: подписи кластеров должны говорить, а не пугать английским. */
const GENRE_RU = {
  Hardstyle: 'Хардстайл',
  Hardcore: 'Хардкор',
  'Electronic': 'Электроника',
  Dance: 'Танцевальное',
  'Dance/Electronic': 'Танцевальное',
  House: 'Хаус',
  Techno: 'Техно',
  Trance: 'Транс',
  'Drum & Bass': 'Драм-н-бейс',
  Dubstep: 'Дабстеп',
  Pop: 'Поп',
  'K-Pop': 'K-Pop',
  'J-Pop': 'J-Pop',
  'Hip-Hop/Rap': 'Хип-хоп',
  'Rap': 'Хип-хоп',
  'R&B/Soul': 'R&B / соул',
  Soul: 'Соул',
  Funk: 'Фанк',
  Jazz: 'Джаз',
  Blues: 'Блюз',
  Classical: 'Классика',
  'Soundtrack': 'Саундтрек',
  Alternative: 'Альтернатива',
  'Indie Rock': 'Инди',
  Rock: 'Рок',
  Metal: 'Метал',
  Punk: 'Панк',
  Reggae: 'Регги',
  Latin: 'Латина',
  'Reggaeton': 'Реггетон',
  Country: 'Кантри',
  Folk: 'Фолк',
  'New Age': 'Эмбиент',
  Ambient: 'Эмбиент',
  'Lo-Fi': 'Lo-Fi',
  Instrumental: 'Инструментал',
};

function clusterLabel(members, n) {
  // Жанр > артист: «Хардстайл» объясняет подборку, «Avicii» — нет.
  const genres = new Map();
  let withGenre = 0;
  for (const m of members) {
    const g = String(m.genre || '').trim();
    if (!g) continue;
    withGenre += 1;
    genres.set(g, (genres.get(g) || 0) + 1);
  }
  let bestGenre = null;
  let bestG = 0;
  for (const [g, c] of genres) {
    if (c > bestG || (c === bestG && bestGenre && g < bestGenre)) {
      bestGenre = g;
      bestG = c;
    }
  }
  if (bestGenre && withGenre >= 5 && bestG / withGenre >= 0.35) {
    return GENRE_RU[bestGenre] || bestGenre;
  }

  const counts = new Map();
  for (const m of members) {
    const name = primaryArtist(m.artist);
    if (!name) continue;
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  let best = null;
  let bestCount = 0;
  for (const [name, c] of counts) {
    if (c > bestCount || (c === bestCount && best !== null && name < best)) {
      best = name;
      bestCount = c;
    }
  }
  return best || `Подборка ${n}`;
}

function topCover(members) {
  const counts = new Map();
  for (const m of members) {
    if (!m.cover_url) continue;
    counts.set(m.cover_url, (counts.get(m.cover_url) || 0) + 1);
  }
  let best = null;
  let bestCount = 0;
  for (const [url, c] of counts) {
    if (c > bestCount) { best = url; bestCount = c; }
  }
  return best;
}

// Курируемые обложки плиток стилей. Каталог seeding-ом iTunes часто кладёт
// в тег случайный/неподходящий релиз (у «Фонка» topCover брал «BARNEY THEME
// SONG (PHONK)», у «Хауса» — Beach House, у «Глитча» — Taylor Swift, у
// «Транса» — Quavo). Для заметных и проблемных плиток задаём обложку явно;
// остальные теги продолжают выбирать обложку из своих треков через topCover.
export const STYLE_COVER_OVERRIDES = {
  'hip hop': 'https://is1-ssl.mzstatic.com/image/thumb/Music112/v4/ab/16/ef/ab16efe9-e7f1-66ec-021c-5592a23f0f9e/17UMGIM88793.rgb.jpg/600x600bb.jpg',
  'trap': 'https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/e7/49/8f/e7498f65-df8f-bead-d6e3-2a8d4d642a79/886447235317.jpg/600x600bb.jpg',
  'house': 'https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/fd/4a/77/fd4a77db-0ebc-d043-41a2-f32fa1bb0fb4/dj.qrikkdwj.jpg/600x600bb.jpg',
  'techno': 'https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/57/e3/49/57e349a8-60cf-a137-0432-7f5973b87537/0617465009037.jpg/600x600bb.jpg',
  phonk: 'https://is1-ssl.mzstatic.com/image/thumb/Music116/v4/85/a0/3e/85a03e42-4dc8-cda4-2b1e-a439131fb1fb/5056686037224.png/600x600bb.jpg',
  'trance': 'https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/5a/55/11/5a5511ea-0025-f9a4-b405-48955a21cd9f/8718522399817.png/600x600bb.jpg',
  'jungle': 'https://is1-ssl.mzstatic.com/image/thumb/Music124/v4/46/9e/0d/469e0d74-def9-01cd-078d-e747a5306377/190296759079.jpg/600x600bb.jpg',
  'breakbeat': 'https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/96/8b/08/968b08e4-cb2b-54c2-32bb-dba77ad1c2ca/634904912161.png/600x600bb.jpg',
  'glitch': 'https://is1-ssl.mzstatic.com/image/thumb/Music/4c/84/cd/mzi.cvnhtmiq.jpg/600x600bb.jpg',
  'drum and bass': 'https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/44/f9/88/44f9888a-5085-5256-9605-c0d525316571/5060072303626.png/600x600bb.jpg',
  'alt rock': 'https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/9c/f5/04/9cf50453-c311-5324-ffe3-805a811efd73/dj.besjjjpd.jpg/600x600bb.jpg',
  'cloud rap': 'https://is1-ssl.mzstatic.com/image/thumb/Music114/v4/b8/e5/27/b8e527c8-aaf4-c7b7-5562-c479458ed7d9/886446092645.jpg/600x600bb.jpg',
  'dubstep': 'https://is1-ssl.mzstatic.com/image/thumb/Music124/v4/31/70/da/3170da66-9280-ccd2-1f97-57d8a1996f9e/075679970930.jpg/600x600bb.jpg',
  'idm': 'https://is1-ssl.mzstatic.com/image/thumb/Features125/v4/b5/4c/c2/b54cc20d-03f5-f2c4-4a0d-9b51ad65af89/dj.txuslqgv.jpg/600x600bb.jpg',
  'uptempo hardcore': 'https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/94/19/6d/94196dc1-586f-d355-18f2-0947b77d79d4/7300346291500.jpg/600x600bb.jpg',
  // Широкие жанры, которые раньше не доходили до плиток (каталог засеяли
  // только первыми 50 запросами). Обложки — узнаваемые альбомы жанра.
  pop: 'https://cdn-images.dzcdn.net/images/cover/f8364f090ba04f1b19b381ec0390f3e4/500x500-000000-80-0-0.jpg',
  rock: 'https://cdn-images.dzcdn.net/images/cover/f0282817b697279e56df13909962a54a/500x500-000000-80-0-0.jpg',
  jazz: 'https://is1-ssl.mzstatic.com/image/thumb/Music/7f/9f/d6/mzi.vtnaewef.jpg/600x600bb.jpg',
  electronic: 'https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/68/e0/8c/68e08c2d-0176-7790-5aa4-26da7d688c72/5056556115564_cover.jpg/600x600bb.jpg',
  classical: 'https://is1-ssl.mzstatic.com/image/thumb/Music128/v4/ce/c6/9e/cec69efe-daa4-b308-905d-ec43844202e4/00028943900621.rgb.jpg/600x600bb.jpg',
  soul: 'https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/d1/f4/bb/d1f4bbe5-bac3-2cdb-eebb-bb30b0fbde4e/19UMGIM40715.rgb.jpg/600x600bb.jpg',
  metal: 'https://is1-ssl.mzstatic.com/image/thumb/Music118/v4/ed/ee/7f/edee7f18-85b6-ebb4-0620-89cbe56fe205/858978005554.png/600x600bb.jpg',
  country: 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/f3/75/c1/f375c1d8-9666-0119-c54b-f06e9759da5b/886444492690.jpg/600x600bb.jpg',
  funk: 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/5c/8e/19/5c8e191d-b458-fc29-54ef-bd9367835044/886447618547.jpg/600x600bb.jpg',
  folk: 'https://is1-ssl.mzstatic.com/image/thumb/Music124/v4/63/3c/98/633c98ab-b4f3-3f40-798b-bdb49d923468/074640878626.jpg/600x600bb.jpg',
  reggae: 'https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/3c/c2/0d/3cc20dcc-8f4e-f060-36dd-7de52a7ec8fe/12UMGIM14712.rgb.jpg/600x600bb.jpg',
  latin: 'https://is1-ssl.mzstatic.com/image/thumb/Music114/v4/8c/0f/81/8c0f81f2-9f10-5e3d-b9de-5961a73e8e52/195081078724.jpg/600x600bb.jpg',
  reggaeton: 'https://cdn-images.dzcdn.net/images/cover/ef1cb84fc7b70a390d80af20768cf065/500x500-000000-80-0-0.jpg',
  soundtrack: 'https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/f4/5b/73/f45b735a-8d7a-9713-b217-0f8e1593c28b/794043201943.jpg/600x600bb.jpg',
  blues: 'https://is1-ssl.mzstatic.com/image/thumb/Music118/v4/bc/fa/b8/bcfab88a-c67d-54c2-418d-dcd28420a507/00602547481955.rgb.jpg/600x600bb.jpg',
  dance: 'https://cdn-images.dzcdn.net/images/cover/ec97306735b46ec334e0ce562290775b/500x500-000000-80-0-0.jpg',
  'k-pop': 'https://is1-ssl.mzstatic.com/image/thumb/Music122/v4/52/8e/5a/528e5a30-52b0-b68c-f184-635fcf15e6d7/22UM1IM01017.rgb.jpg/600x600bb.jpg',
  'j-pop': 'https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/7f/8c/90/7f8c90dd-e11f-30d5-271d-4b72eee970bd/195497666737.jpg/600x600bb.jpg',
};

function groupsFrom(rows, k, seed) {
  const { assign } = kmeansVectors(rows.map((r) => r.vec), k, { seed });
  const groups = new Map();
  for (let i = 0; i < rows.length; i += 1) {
    const c = assign[i];
    if (!groups.has(c)) groups.set(c, []);
    groups.get(c).push(rows[i]);
  }
  return [...groups.values()];
}

/**
 * Кластеры каталога. id стабилен между перезапусками: минимальный id участника.
 * @returns {Array<{ id: number, label: string, count: number, cover_url: string|null, samples: Array<{id:number,artist:string,title:string}> }>}
 */
/** Поджанры из тега сидинга: «фонк», «хардстайл», «джаз» — то, что человек узнаёт. */
const TAG_RU = {
  hardtekk: 'Хардтек',
  hardstyle: 'Хардстайл',
  'uptempo hardcore': 'Аптемп',
  rawstyle: 'Роустайл',
  phonk: 'Фонк',
  'drift phonk': 'Дрифт-фонк',
  hardbass: 'Хардбейс',
  'russian hardbass': 'Русский хардбейс',
  'slowed reverb': 'Slowed',
  'sped up': 'Sped up',
  nightcore: 'Найткор',
  rock: 'Рок',
  metal: 'Метал',
  electronic: 'Электроника',
  dance: 'Танцевальная',
  hardcore: 'Хардкор',
  'baile funk': 'Бэйл-фанк',
  'indie pop': 'Инди-поп',
  techno: 'Техно',
  'melodic techno': 'Мелодик-техно',
  'minimal techno': 'Минимал-техно',
  trance: 'Транс',
  psytrance: 'Псайтранс',
  house: 'Хаус',
  'deep house': 'Дип-хаус',
  'tech house': 'Тех-хаус',
  'progressive house': 'Прогрессив-хаус',
  dubstep: 'Дабстеп',
  'drum and bass': 'Драм-н-бейс',
  jungle: 'Джангл',
  breakbeat: 'Брейкбит',
  breakcore: 'Брейккор',
  'big beat': 'Биг-бит',
  electro: 'Электро',
  edm: 'EDM',
  'future bass': 'Фьючер-бейс',
  hyperpop: 'Хайперпоп',
  ambient: 'Эмбиент',
  downtempo: 'Даунтемпо',
  'trip hop': 'Трип-хоп',
  chillout: 'Чиллаут',
  'lo-fi beats': 'Lo-fi',
  chillhop: 'Чиллхоп',
  idm: 'IDM',
  glitch: 'Глитч',
  synthwave: 'Синтвейв',
  vaporwave: 'Вейпорвейв',
  'hip hop': 'Хип-хоп',
  'underground hip hop': 'Андеграунд-хип-хоп',
  'boom bap': 'Бум-бэп',
  trap: 'Трэп',
  drill: 'Дрилл',
  'cloud rap': 'Клауд-рэп',
  'russian rap': 'Русский рэп',
  'abstract hip hop': 'Эбстракт-хип-хоп',
  'instrumental hip hop': 'Инструментальный хип-хоп',
  'indie rock': 'Инди-рок',
  'alt rock': 'Альт-рок',
  'post punk': 'Пост-панк',
  shoegaze: 'Шугейз',
  'dream pop': 'Дрим-поп',
  grunge: 'Гранж',
  'punk rock': 'Панк-рок',
  'hardcore punk': 'Хардкор-панк',
  'nu metal': 'Ню-метал',
  metalcore: 'Металкор',
  'death metal': 'Дэт-метал',
  'black metal': 'Блэк-метал',
  'doom metal': 'Дум-метал',
  'progressive rock': 'Прог-рок',
  pop: 'Поп',
  '80s pop': 'Поп 80-х',
  '90s pop': 'Поп 90-х',
  'russian pop': 'Русская попса',
  'k-pop': 'K-Pop',
  'j-pop': 'J-Pop',
  synthpop: 'Синти-поп',
  eurodance: 'Евродэнс',
  soul: 'Соул',
  'neo soul': 'Нео-соул',
  funk: 'Фанк',
  disco: 'Диско',
  jazz: 'Джаз',
  'smooth jazz': 'Смус-джаз',
  bebop: 'Бибоп',
  blues: 'Блюз',
  gospel: 'Госпел',
  classical: 'Классика',
  'piano solo': 'Фортепиано',
  orchestral: 'Оркестр',
  soundtrack: 'Саундтреки',
  'film score': 'Киномузыка',
  opera: 'Опера',
  'chamber music': 'Камерная музыка',
  reggae: 'Регги',
  reggaeton: 'Реггетон',
  latin: 'Латина',
  afrobeat: 'Афробит',
  salsa: 'Сальса',
  tango: 'Танго',
  country: 'Кантри',
  folk: 'Фолк',
  'russian folk': 'Русский фолк',
};

function tagHash(tag) {
  let h = 2166136261;
  const str = String(tag || '');
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 1) % 2000000000;
}

export function tagLabel(tag) {
  const key = String(tag || '').trim().toLowerCase();
  if (TAG_RU[key]) return TAG_RU[key];
  return key ? key.charAt(0).toUpperCase() + key.slice(1) : '';
}

/**
 * Плитки стилей: группируем по тегу сидинга, а не по k-means.
 * Так плитка называется «Фонк», а не «Avicii».
 */
/** Обычные, «широкие» жанры — идут первыми, дальше ниша по объёму. */
const BASE_TAGS = ['hip hop', 'russian rap', 'trap', 'house', 'techno', 'edm', 'drum and bass', 'dubstep', 'alt rock', 'indie rock', 'phonk', 'lo-fi beats', 'chillout', 'ambient', 'trance', 'trip hop']

/**
 * Теги для плиток: широкие жанры в прежнем порядке, затем остальные теги
 * сидинга — всего 96, а не 16.
 *
 * Раньше мастер отдавал только эти 16: пока каталог пуст (первые минуты после
 * установки), человек выбирал вкус по списку, которого нет в продукте, а
 * остальные жанры из seeds.txt не показывались вообще. Порядок первых 16
 * оставлен как был — на полном каталоге экран не меняется.
 */
function baseTags() {
  const seed = seedTags()
  if (!seed.length) return BASE_TAGS
  const have = new Set(BASE_TAGS)
  return [...BASE_TAGS, ...seed.filter((t) => !have.has(t))]
}

/** Порядок плиток: сначала теги сидинга в их порядке, ниша — по объёму. */
function baseRank(tags) {
  const idx = new Map(tags.map((t, i) => [t, i]))
  return (tag) => (idx.has(tag) ? idx.get(tag) : tags.length + 100)
}

/**
 * Порог «сколько треков нужно тегу, чтобы стать плиткой».
 *
 * На полном каталоге это штатные 8–12. На разреженном порог надо опускать:
 * 183 трека на 96 тегов дают ~2 на тег, с порогом 8 плиток не оставалось
 * вовсе, мастер падал в k-means и показывал «Avicii» вместо «Фонка».
 * Явный minCount: 1 (его просит resolveChoiceTags) уважается как есть.
 */
function tileMinCount(rows, tagCount, minCount) {
  const perTag = rows / Math.max(1, tagCount)
  const adaptive = Math.floor(perTag / 2)
  const floor = Math.max(2, Math.min(minCount, adaptive || 2))
  return Math.min(floor, minCount)
}
export function buildStyleTiles(db, { minCount = 12, limit = 24 } = {}) {
  const rows = db ? listWithVectors(db) : [];
  const tags = baseTags();
  const floor = tileMinCount(rows.length, tags.length, minCount);
  const groups = new Map();
  for (const r of rows) {
    const tag = String(r.tag || '').trim().toLowerCase();
    if (!tag) continue;
    if (!groups.has(tag)) groups.set(tag, []);
    groups.get(tag).push(r);
  }
  const tiles = [];
  for (const [tag, members] of groups) {
    // Широкие жанры показываем, даже если треков в каталоге пока мало: их
    // добирает онлайн-радио, а человек должен увидеть знакомую плитку.
    if (members.length < floor && !ALWAYS_TILE_TAGS.has(tag)) continue;
    const cover = STYLE_COVER_OVERRIDES[tag] || topCover(members);
    tiles.push({
      id: tagHash(tag),
      tag,
      label: tagLabel(tag),
      kind: 'style',
      count: members.length,
      cover_url: cover,
      samples: members.slice(0, 6).map((m) => ({ id: m.id, artist: m.artist, title: m.title })),
    });
  }
  // Холодный старт: каталога нет вообще — показываем базовые жанры.
  // Иначе онбординг пуст и новому пользователю нечего выбрать.
  if (!tiles.length && !rows.length) {
    const cold = [...TILE_TAG_ORDER, ...tags].filter((t, i, a) => a.indexOf(t) === i);
    return cold.slice(0, limit).map((tag) => ({
      id: tagHash(tag), tag, label: tagLabel(tag), kind: 'style', count: 0, cover_url: null, samples: [],
    }));
  }
  const rank = baseRank(tags)
  const tileRank = (tag) => {
    const i = TILE_TAG_ORDER.indexOf(tag);
    return i >= 0 ? i : TILE_TAG_ORDER.length + rank(tag);
  };
  return tiles.sort((a, b) => tileRank(a.tag) - tileRank(b.tag) || b.count - a.count || a.label.localeCompare(b.label)).slice(0, limit);
}

/** Средний вектор треков выбранных стилей. */
export function styleProfile(db, tags, dim) {
  const wanted = new Set((tags || []).map((t) => String(t).trim().toLowerCase()).filter(Boolean));
  if (!wanted.size) return null;
  if (!db) return null;
  const hits = listWithVectors(db).filter((r) => wanted.has(String(r.tag || '').trim().toLowerCase()));
  if (!hits.length) return null;
  return { vec: normalize(meanVector(hits.map((r) => r.vec), dim || hits[0].vec.length)), tracks: hits.length };
}

export function buildClusters(db, { k = 12, perCluster = 40, seed = 42 } = {}) {
  const rows = listWithVectors(db);
  if (!rows.length) return [];
  const groups = groupsFrom(rows, k, seed);
  return groups
    .map((members) => {
      const sorted = members.slice().sort((a, b) => a.id - b.id);
      const samples = members
        .slice()
        .sort((a, b) => (b.popularity || 0) - (a.popularity || 0) || a.id - b.id)
        .slice(0, Math.max(1, perCluster))
        .map((m) => ({ id: m.id, artist: m.artist, title: m.title }));
      return {
        id: sorted[0].id,
        label: clusterLabel(members, sorted[0].id),
        count: members.length,
        cover_url: topCover(members),
        // Центроид: онбординг сохраняет его в выборе, чтобы id кластера было не нужно.
        vec: Array.from(normalize(meanVector(members.map((m) => m.vec), members[0].vec.length)), (x) => Math.round(x * 1e6) / 1e6),
        samples,
      };
    })
    .sort((a, b) => b.count - a.count || a.id - b.id);
}

/** Разбор выбора: числа, строки, мусор — приводим к безопасному виду. */
export function matchTasteTracks(meta, tracks) {
  const byName = new Map()
  for (const row of meta) {
    const k = playlistTrackKey(row)
    byName.set(k, byName.has(k) ? null : row)
  }
  const hits = new Map()
  for (const track of tracks) {
    if (!track.artist || !track.title) continue
    const row = byName.get(playlistTrackKey(track))
    if (row && row.duration > 0 && track.duration > 0 && Math.abs(row.duration - track.duration) > 3) continue
    if (row) hits.set(row.id,{ id:row.id, artist:row.artist, title:row.title })
    if (hits.size === 100) break
  }
  return [...hits.values()]
}

function normalizeChoice(input) {
  const raw = input && typeof input === 'object' ? input : {};
  const ids = Array.isArray(raw.clusterIds) ? raw.clusterIds : [];
  const artists = Array.isArray(raw.artists) ? raw.artists : [];
  const trackIds = [...new Set((Array.isArray(raw.trackIds) ? raw.trackIds : []).filter(id => Number.isSafeInteger(id) && id > 0))].slice(0, 100);
  const imported = {};
  for (const field of ['likedIds','playlistIds']) {
    const values = Array.isArray(raw[field]) ? raw[field].filter(n => Number.isSafeInteger(n) && n > 0) : [];
    if (values.length) imported[field] = [...new Set(values)].slice(0,100);
  }
  // Снимок центроидов: id k-means плавают при росте каталога, сами векторы — нет.
  const clusterVecs = (Array.isArray(raw.clusterVecs) ? raw.clusterVecs : [])
    .slice(0, 64)
    .map((c) => {
      const id = Number(c && c.id);
      const vec = Array.isArray(c && c.vec) ? c.vec.map(Number).filter((x) => Number.isFinite(x)) : [];
      if (!Number.isFinite(id) || vec.length < 8) return null;
      return { id, tracks: Math.max(1, Math.round(Number(c && c.tracks) || 1)), vec };
    })
    .filter(Boolean);
  const tags = [...new Set((Array.isArray(raw.tags) ? raw.tags : []).map((t) => String(t || '').trim().toLowerCase()).filter(Boolean))].slice(0, 32);
  // Старые сохранения могли содержать одновременно тег и его числовой ID.
  const styleIds = new Set(tags.map(tagHash));
  return {
    clusterIds: [...new Set(ids.map(Number).filter(n => Number.isFinite(n) && !styleIds.has(n)))],
    ...(tags.length ? { tags } : {}),
    ...(trackIds.length ? { trackIds } : {}),
    ...imported,
    artists: [...new Set(artists.map((a) => String(a || '').trim()).filter(Boolean))],
    clusterVecs,
  };
}

/** Вектор вкуса лежит рядом с выбором: id кластеров меняются при росте каталога, вектор — нет. */
export function saveProfile(path, profile) {
  const payload = {
    v: 1,
    evidence: Math.round((profile && profile.evidence) || 0),
    clusters: (profile && profile.clusters) || 0,
    artists: (profile && profile.artists) || 0,
    vec: profile && profile.vec ? Array.from(profile.vec, (x) => Math.round(x * 1e6) / 1e6) : null,
    ts: Math.floor(Date.now() / 1000),
  };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(payload), 'utf8');
  return payload;
}

/**
 * Холодный старт только по плейлистам пользователя: если ручного выбора нет,
 * ось доверия из коллекции становится стартовым профилем с умеренным весом.
 */
export function playlistTasteProfile(taste) {
  if (!taste || !taste.axis || !taste.axis.some(Boolean)) return null
  const matched = Number(taste.matched) || 0
  if (matched < 8) return null
  return { vec: taste.axis, evidence: Math.min(matched, 12), clusters: 0, artists: 0, styles: 0, playlists: Number(taste.lists) || 0 }
}

export function readProfile(path) {
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8'));
    if (!raw || !Array.isArray(raw.vec) || !raw.vec.length) return null;
    return { vec: Float32Array.from(raw.vec), evidence: raw.evidence || 0, clusters: raw.clusters || 0, artists: raw.artists || 0, ts: raw.ts || 0 };
  } catch {
    return null;
  }
}

export function saveChoice(path, choice) {
  const { clusterIds, artists, tags, clusterVecs, trackIds, likedIds, playlistIds } = normalizeChoice(choice);
  const payload = { v: 1, clusterIds, artists, ts: Math.floor(Date.now() / 1000) };
  if (trackIds) payload.trackIds = trackIds;
  if (likedIds) payload.likedIds = likedIds;
  if (playlistIds) payload.playlistIds = playlistIds;
  if (tags && tags.length) payload.tags = tags;
  if (clusterVecs.length) payload.clusterVecs = clusterVecs;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return payload;
}

/** @returns {{v:1,clusterIds:number[],artists:string[],ts:number}|null} */
export function readChoice(path) {
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8'));
    if (!raw || typeof raw !== 'object' || raw.v !== 1) return null;
    return { v: 1, ...normalizeChoice(raw), ts: Number(raw.ts) || 0 };
  } catch {
    return null;
  }
}

/**
 * Профиль холодного старта: центроид выбранных кластеров + треки выбранных артистов.
 * clusterIds должны прийти из buildClusters с тем же k (по умолчанию 12).
 * @returns {{ vec: Float32Array|null, evidence: number, clusters: number, artists: number }}
 */
/** Теги, выбранные пользователем: явные + из плиток стилей. */
export function resolveChoiceTags(db, choice) {
  const { clusterIds, tags = [] } = normalizeChoice(choice);
  if (!clusterIds.length) return tags;
  const tileByld = new Map(buildStyleTiles(db, { minCount: 1, limit: 999 }).map((t) => [t.id, t.tag]));
  return [...new Set([...tags, ...clusterIds.map((id) => tileByld.get(id)).filter(Boolean)])];
}

export function buildOnboardingProfile(db, choice, { k = 12, seed = 42, artistExtras = null, styleExtras = null } = {}) {
  const { clusterIds, artists, trackIds = [], likedIds = [], playlistIds = [] } = normalizeChoice(choice);
  const tags = resolveChoiceTags(db, choice);
  // id, которые не являются плиткой стиля, — это кластеры k-means.
  const tileIds = new Set(tags.map(tagHash));
  const kmClusterIds = clusterIds.filter((id) => !tileIds.has(id));
  const empty = { vec: null, evidence: 0, clusters: 0, artists: 0, styles: 0 };
  if (!clusterIds.length && !artists.length && !tags.length && !trackIds.length && !likedIds.length && !playlistIds.length) return empty;

  const rows = db ? listWithVectors(db) : [];
  // Холодный старт: каталога может не быть вообще, но векторы артистов, добытые
  // из библиотеки или из сети (artistExtras), — есть. Раньше они выбрасывались
  // вместе с каталогом, и онбординг нового пользователя давал пустой профиль.
  let dim = rows.length ? rows[0].vec.length : 0;
  if (!dim && artistExtras && artistExtras.size) {
    for (const v of artistExtras.values()) {
      const first = v && Array.isArray(v.vecs) ? v.vecs[0] : null;
      if (first && first.length) { dim = first.length; break; }
    }
  }
  // Жанры тоже могут прийти из сети, когда каталога нет.
  if (!dim && styleExtras && styleExtras.size) {
    for (const v of styleExtras.values()) {
      const first = v && Array.isArray(v.vecs) ? v.vecs[0] : null;
      if (first && first.length) { dim = first.length; break; }
    }
  }
  if (!dim) return empty;

  // Кластеры: сначала снимок из выбора, k-means — только для id без снимка.
  const clusterVecs = [];
  let usedClusters = 0;
  let clusterTrackCount = 0;
  if (kmClusterIds.length) {
    const snapshots = new Map();
    for (const snap of (choice && choice.clusterVecs) || []) {
      if (snap && snap.vec.length === dim) snapshots.set(snap.id, snap);
    }
    const missing = new Set();
    for (const id of kmClusterIds) {
      const snap = snapshots.get(id);
      if (!snap) { missing.add(id); continue; }
      usedClusters += 1;
      clusterTrackCount += snap.tracks;
      clusterVecs.push(normalize(Float32Array.from(snap.vec)));
    }
    if (missing.size && rows.length) {
      for (const members of groupsFrom(rows, k, seed)) {
        const id = Math.min(...members.map((m) => m.id));
        if (!missing.has(id)) continue;
        usedClusters += 1;
        clusterTrackCount += members.length;
        clusterVecs.push(normalize(meanVector(members.map((m) => m.vec), dim)));
      }
    }
  }


  // Стили (поджанры сидинга) — самый понятный сигнал для холодного старта.
  let styleCount = 0;
  if (tags.length) {
    const st = styleProfile(db, tags, dim);
    if (st) {
      clusterVecs.push(st.vec);
      styleCount = st.tracks;
    }
    if (styleExtras && styleExtras.size) {
      // Дополняем выбор только жанрами без каталоговых векторов.
      const catalogTags = new Set(rows.map((r) => String(r.tag || '').trim().toLowerCase()));
      const missing = new Set(tags.map((tag) => String(tag).trim().toLowerCase()).filter((tag) => tag && !catalogTags.has(tag)));
      for (const tag of missing) {
        const hit = styleExtras.get(tag);
        if (!hit || !Array.isArray(hit.vecs) || !hit.vecs.length) continue;
        for (const v of hit.vecs) {
          if (v && v.length === dim) clusterVecs.push(normalize(Float32Array.from(v)));
        }
        styleCount += hit.tracks || hit.vecs.length;
      }
    }
  }

  // Артисты: отдельный голос на каждого — из каталога и из библиотеки (artistExtras).
  const artistVecs = [];
  let artistTrackCount = 0;
  let artistsMatched = 0;
  if (artists.length) {
    for (const name of artists) {
      const want = String(name || '').toLowerCase().trim();
      if (!want) continue;
      const vecs = [];
      for (const r of rows) {
        if (artistCreditMatches(r.artist, want)) vecs.push(r.vec);
      }
      const extra = artistExtras && artistExtras.get ? artistExtras.get(want) : null;
      if (extra && Array.isArray(extra.vecs) && extra.vecs.length) {
        for (const v of extra.vecs) vecs.push(v);
      }
      if (!vecs.length) continue;
      artistsMatched += 1;
      artistTrackCount += vecs.length;
      artistVecs.push(normalize(meanVector(vecs, dim)));
    }
  }

  const seen = new Set();
  const groups = [trackIds, likedIds, playlistIds].map(ids => {
    const wanted = new Set(ids.filter(id => !seen.has(id)));
    ids.forEach(id => seen.add(id));
    return wanted.size ? rows.filter(r => wanted.has(r.id) && r.vec.length === dim).map(r => r.vec) : [];
  });
  const recordCount = groups.reduce((sum, group) => sum + group.length, 0);
  if (!clusterVecs.length && !artistVecs.length && !recordCount) {
    return { ...empty, clusters: usedClusters };
  }

  const acc = new Float32Array(dim);
  const add = (vec, weight) => {
    for (let i = 0; i < dim; i += 1) acc[i] += vec[i] * weight;
  };
  // Доли фиксированы: сколько плиток и артистов выбрано, баланс не меняет.
  // Жанр — широкий центр, артисты — уточнение; один блок без второго получает весь вес.
  const hasGenres = clusterVecs.length > 0;
  const hasArtists = artistVecs.length > 0;
  if (hasGenres) add(normalize(meanVector(clusterVecs, dim)), hasArtists ? 0.6 : 1);
  if (hasArtists) add(normalize(meanVector(artistVecs, dim)), hasGenres ? 0.4 : 1);

  groups.forEach((group,i) => { if (group.length) add(normalize(meanVector(group, dim)), [1.5,1.2,0.5][i]); });
  const vec = normalize(acc);

  return {
    vec: vec.some((v) => v !== 0) ? vec : null,
    // Единая шкала с buildProfile: вес явного выбора, а не число треков в
    // выбранном жанре/артисте. Плитка «техно» на 5000 треков не должна значить
    // больше 5000 прослушиваний и вечно перебивать последующее поведение.
    evidence: usedClusters + (styleCount > 0 ? tags.length : 0) + artistsMatched + recordCount,
    clusters: usedClusters,
    artists: artistsMatched,
    styles: styleCount ? tags.length : 0,
  };
}


// ---------------------------------------------------------------------------
// CLI: node tools/onboarding.mjs clusters|save|read|profile …
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    opts[key] = next && !next.startsWith('--') ? (i += 1, next) : true;
  }
  return opts;
}

async function main() {
  const [cmd = 'clusters', ...rest] = process.argv.slice(2);
  const opts = parseArgs(rest);
  const dbPath = resolve(process.cwd(), String(opts.db || DEFAULT_DB));
  const choicePath = resolve(process.cwd(), String(opts.choice || DEFAULT_CHOICE));

  if (cmd === 'clusters') {
    const db = openCatalog(dbPath);
    try {
      const list = buildClusters(db, { k: Number(opts.k) || 12, perCluster: Number(opts.perCluster) || 40 });
      console.log(JSON.stringify(list, null, 2));
    } finally {
      db.close();
    }
    return;
  }

  if (cmd === 'save') {
    const clusterIds = String(opts.clusters || '').split(',').map(Number).filter(Number.isFinite);
    const artists = String(opts.artists || '').split(',').map((s) => s.trim()).filter(Boolean);
    console.log(JSON.stringify(saveChoice(choicePath, { clusterIds, artists })));
    return;
  }

  if (cmd === 'read') {
    console.log(JSON.stringify(readChoice(choicePath)));
    return;
  }

  if (cmd === 'profile') {
    const choice = readChoice(choicePath);
    const db = openCatalog(dbPath);
    try {
      const p = buildOnboardingProfile(db, choice, { k: Number(opts.k) || 12 });
      console.log(JSON.stringify({
        evidence: p.evidence,
        clusters: p.clusters,
        artists: p.artists,
        dim: p.vec ? p.vec.length : 0,
      }));
    } finally {
      db.close();
    }
    return;
  }

  console.error(`Неизвестная команда: ${cmd}. Доступно: clusters, save, read, profile`);
  process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main().catch((e) => {
    console.error(e?.message || e);
    process.exitCode = 1;
  });
}
