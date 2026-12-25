// Станции занятий: ручные пресеты над жанрами каталога.
//
// Это не ML — набор жанров виден глазами и правится в одном месте. Жанры,
// которых нет в каталоге, отсеиваются при сборке.
//
// Почему отдельным модулем. Спецификация нужна двум местам: серверу
// (`hub-server.mjs` строит станции) и стенду (`station-eval.mjs` меряет их).
// Пока список жил в сервере, стенд мог мерить только свою копию — а копии
// расходятся молча, ровно так в библиотеку и попали 25 битых файлов.
//
// axis — направление в пространстве эмбеддингов, когда жанров в каталоге не
// хватает. Жанры отражают, откуда трек приехал, а не как он звучит, поэтому
// ось отвечает на «как должно звучать», а жанры только ограничивают пул.
//   calm  — тихо и без надрыва; спокойных жанров 47 треков из 4731, поэтому
//           «Для сна» без оси уходила в общий профиль — в хип-хоп и глитч;
//   loud  — противоположный край той же оси;
//   heavy — жёстко по звуку (метал, хард-рок, хардкор): габбер и uptempo;
//   party — энергично, но не жёстко: loud минус составляющая heavy.
// Громкий край оси спокойствия и ось тяжести — разные направления (косинус
// 0.28), поэтому «Вечеринка» и «Тяжёлое» разводятся только вместе с
// вычитанием: на одной оси обе набирали хардтекк.
export function sleepCandidate(track, genres) {
  if (!track.artist?.trim() || !track.title?.trim() || !genres.length) return false
  if (!genres.every(g => /^(ambient|new age|sleep|meditation|instrumental)$/i.test(g))) return false
  if (track.genre && !genres.some(g => g.toLowerCase() === track.genre.toLowerCase())) return false
  if ([track.artist, track.title].some(s => /^(unknown.*|неизвест.*|untitled|n\/a|[-?]+)$/i.test(s.trim()))) return false
  const text = [track.artist,track.title,track.album,track.genre].join(' ')
  if (/rock|metal|hard|core|techno|trance|dubstep|phonk|drum|bass|remix|speed|dance|рок|метал|хард|рейв|фонк|edm|industrial|punk|rave|trap|house|breakbeat/i.test(text)) return false
  if (/aggress|scream|thrash|mosh|distort|bring me the horizon|nightcore|breakcore|гитар|крик|панк|техно|транс|драйв/i.test(text)) return false
  if (track.bpm != null && !(Number(track.bpm) > 0 && Number(track.bpm) <= 95)) return false
  return /\b(sleep|calm|meditation|ambient|lullaby|quiet|soft piano|relaxing|relaxation|relax)\b|колыбельн|для сна|медитац/i.test(track.title)
}

export const ACTIVITIES = [
  {name:'Для чтения',axis:'calm',genres:['Classical','Instrumental'],tempo:70},
  {name:'Пробежка',axis:null,genres:['Drum & Bass','Dance','Electronic'],tempo:170},
  {name:'В дорогу',axis:null,genres:['Alternative','Indie Pop','Rock'],tempo:116},
  {name:'Доброе утро',axis:null,genres:['Pop','Acoustic','Folk'],tempo:102},
  {name:'Мечтательное',axis:'calm',genres:['Ambient','Dream Pop','Downtempo'],tempo:82},
  {name:'Лёгкая грусть',axis:'calm',genres:['Singer/Songwriter','Blues','Alternative'],tempo:72},
  {name:'Романтика',axis:null,genres:['R&B/Soul','Soul','Jazz'],tempo:84},
  {name:'Радость',axis:'party',genres:['Pop','Disco','Funk'],tempo:118},
  { name: 'Ностальгия', axis: null, genres: [], yearFrom: 1970, yearTo: 2009 },
  {name:'Вдохновение',axis:null,genres:['Soundtrack','Classical','New Age'],tempo:96},
  // tempo — целевой темп для мягкой добавки (см. TEMPO_BONUS_MAX). Он нужен
  // только станциям, где «быстрее/медленнее» и есть смысл занятия: тренировка
  // и вечеринка. Сну и работе темп ничего не добавляет — их разводит ось.
  //
  // core — жанры, которые станция ставит выше остальных в своём пуле. Это
  // мягкий приоритет, а не второй фильтр: пул задаёт `genres`, порядок внутри
  // пула задаёт бонус за `core`. Нужен потому, что жанры в каталоге очень
  // неравны по размеру: Electronic — 1038 треков, Techno — 44. Без приоритета
  // большая свалка вытесняет маленький, но точный жанр.
  //
  // Замер 2026-12-11, из-за которого Electronic убран из «Для тренировки»:
  // он занимал 1038 из 2087 пула (50 %) и давал 22 трека из 34 в выдаче,
  // вытесняя Hardcore до одного. При этом Electronic — это склад: эмбиент,
  // трип-хоп, даунтемпо. «Lamb — overkill» (161 BPM по замеру, но пульс
  // октавно неоднозначен, на слух ~80) пришёл именно оттуда.
  { name: 'Для тренировки', axis: null, tempo: 150, genres: ['Hardcore', 'Fitness & Workout', 'Techno', 'Dance'], core: ['Hardcore', 'Techno'] },
  { name: 'Для сна', axis: 'calm', genres: ['Ambient', 'New Age', 'Sleep', 'Meditation', 'Instrumental'] },
  // skip 150: без него станция брала тот же лоу-фай, что «Для сна» — 20
  // треков из 40 совпадали, пулы пересекаются на Instrumental и Ambient.
  // С skip=150 пересечений нет ни со «Сном», ни со «Спокойным», и остаётся
  // электроника для фона: Bonobo, Boards of Canada, Tycho, Burial, Emancipator.
  { name: 'Для работы', axis: 'calm', skip: 150, genres: ['Instrumental', 'Ambient', 'Electronic', 'House'] },
  // party — «энергично, но не жёстко»: громкий край оси спокойствия минус
  // составляющая тяжести. Без вычитания станция набирала хардтекк и хардстайл,
  // то есть ровно то, что должно звучать в «Тяжёлом».
  { name: 'Вечеринка', axis: 'party', tempo: 128, genres: ['Dance', 'House', 'Techno', 'Trance', 'Baile Funk'] },
  // skip: сколько треков с самого края оси пропустить. «Для сна» берёт самый
  // сонный край, «Спокойное» — следующий пояс: тоже тихо, но не колыбельные.
  { name: 'Спокойное', axis: 'calm', skip: 80, genres: ['Easy Listening', 'R&B/Soul', 'New Age', 'Ambient'] },
  // Rock и Alternative убраны: в этом каталоге это Blur, Foals, The Kooks,
  // Kino, Mumiy Troll — станция выдавала их вместо тяжёлого. Жёсткое лежит
  // в Hardcore (152 трека: хардбасс, uptempo, rawstyle), Metal (Rammstein) и
  // Hard Rock. Пул 166 < 200, поэтому жанровый фильтр снимается и ось решает
  // по звуку — в топ-100 оси только 65 треков помечены тяжёлым жанром.
  { name: 'Тяжёлое', axis: 'heavy', genres: ['Hardcore', 'Metal', 'Hard Rock'] },
  { name: 'Рэп', axis: null, genres: ['Hip-Hop/Rap', 'Hip-Hop'] },
]

/**
 * Темповая полоса станции в абсолютных BPM — без октавного свёртывания.
 *
 * Зачем отдельная функция. Фильтр `tempoRange` в `wave-catalog.mjs` сворачивает
 * октавы (k ∈ 0.5, 1, 2), чтобы 74 и 148 BPM считались одним темпом: по
 * огибающей они и правда неразличимы. Но у свёртки есть побочный эффект:
 * при цели 150 и допуске 35 спокойные 60 BPM проходят как «быстрые»
 * (60 × 2 = 120, |120 − 150| = 30 ≤ 35). Замер 2026-12-11: в жанровом пуле
 * «Для тренировки» 2087 треков, из них 392 (19 %) проходят именно так.
 *
 * Станции, где смысл занятия — «быстрее», обязаны иметь нижнюю границу без
 * свёртки: `minBpm`. Сну и работе она не нужна — там темпа нет вовсе.
 *
 * @returns {{ target: number, tolerance: number, minBpm: number } | null}
 */
export function tempoBand(activity) {
  const target = Number(activity && activity.tempo) || 0
  if (!(target > 0)) return null
  return {
    target,
    tolerance: 35,
    // Ниже этой границы трек не «быстрый» ни в какой октаве: 60 BPM — это
    // 60 BPM, даже если формально 120 при удвоении.
    minBpm: Math.round(target * 0.73),
  }
}
