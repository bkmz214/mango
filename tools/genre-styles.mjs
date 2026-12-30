// Стилевые теги из жанров iTunes и курируемые опоры для онлайн-радио.
//
// Зачем: колонка tag в каталоге заполнялась только строкой поискового запроса
// при первом засеве (и то лишь для первых 50 запросов из 96). Остальные треки
// (поп, рок, джаз, классика, соул…) оставались без тега и не попадали в плитки
// онбординга — приложение выглядело так, будто умеет только электронику.
//
// Здесь же лежат «опоры» — узнаваемые артисты для каждого стиля. По ним волна
// строит онлайн-радио: ищет в iTunes свежие треки этих артистов и похожих на
// них исполнителей, когда в локальном каталоге подходящего мало.

/** Жанр iTunes (в нижнем регистре) → канонический стилевой тег. */
export const GENRE_TAG_MAP = {
  // электроника и танцевальное
  electronic: 'electronic',
  electronica: 'electronic',
  'электроника': 'electronic',
  dance: 'dance',
  'танцевальная': 'dance',
  house: 'house',
  techno: 'techno',
  trance: 'trance',
  dubstep: 'dubstep',
  breakbeat: 'breakbeat',
  "jungle/drum'n'bass": 'drum and bass',
  'idm/experimental': 'idm',
  downtempo: 'downtempo',
  ambient: 'ambient',
  hardcore: 'hardcore',
  'baile funk': 'baile funk',
  'bass': 'electronic',
  // рэп и хип-хоп
  'hip-hop/rap': 'hip hop',
  'hip-hop': 'hip hop',
  'хип-хоп': 'hip hop',
  'rap': 'hip hop',
  'хип-хоп на русском языке': 'hip hop',
  'east coast rap': 'hip hop',
  'old school rap': 'hip hop',
  'alternative rap': 'hip hop',
  // поп
  pop: 'pop',
  'поп': 'pop',
  'vocal pop': 'pop',
  'indie pop': 'pop',
  'k-pop': 'k-pop',
  'j-pop': 'j-pop',
  // рок и метал
  rock: 'rock',
  'hard rock': 'rock',
  'rock & roll': 'rock',
  rockabilly: 'rock',
  alternative: 'alt rock',
  'альтернатива': 'alt rock',
  'indie rock': 'indie rock',
  punk: 'punk rock',
  metal: 'metal',
  'nu metal': 'nu metal',
  metalcore: 'metalcore',
  'death metal': 'death metal',
  'black metal': 'black metal',
  'doom metal': 'doom metal',
  // соул, фанк, джаз, блюз
  'r&b/soul': 'soul',
  'r&b и соул': 'soul',
  soul: 'soul',
  funk: 'funk',
  jazz: 'jazz',
  blues: 'blues',
  'electric blues': 'blues',
  gospel: 'gospel',
  // классика и оркестр
  classical: 'classical',
  'classical crossover': 'classical',
  piano: 'classical',
  soundtrack: 'soundtrack',
  'original score': 'soundtrack',
  musicals: 'soundtrack',
  // мир
  reggae: 'reggae',
  country: 'country',
  folk: 'folk',
  'traditional folk': 'folk',
  'singer/songwriter': 'folk',
  latin: 'latin',
  'pop latino': 'latin',
  'latin rap': 'latin',
  'urbano latino': 'reggaeton',
  reggaeton: 'reggaeton',
  'música mexicana': 'reggaeton',
  salsa: 'salsa',
  tango: 'tango',
  afrobeat: 'afrobeat',
  'afro-beat': 'afrobeat',
  'афробит': 'afrobeat',
  'afro-pop': 'afrobeat',
  'afro-fusion': 'afrobeat',
  'afrobeats': 'afrobeat',
};

function normGenre(genre) {
  return String(genre || '').toLowerCase().replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Стилевой тег для жанра iTunes или null, если жанр не про музыку. */
export function styleTagForGenre(genre) {
  return GENRE_TAG_MAP[normGenre(genre)] || null;
}

/** Широкие жанры: показываем плитку, даже если треков в каталоге мало. */
export const ALWAYS_TILE_TAGS = new Set([
  'hip hop', 'pop', 'rock', 'jazz', 'electronic', 'russian rap', 'classical', 'soul',
  'metal', 'alt rock', 'dance', 'trap', 'house', 'techno', 'country', 'funk', 'reggae',
  'latin', 'reggaeton', 'soundtrack', 'folk', 'blues', 'gospel', 'hardcore', 'edm',
  'drum and bass', 'dubstep', 'phonk', 'indie rock', 'trance', 'k-pop', 'j-pop',
  'afrobeat', 'salsa', 'tango', 'baile funk', 'punk rock', 'nu metal', 'metalcore',
  'death metal', 'black metal', 'doom metal', 'progressive rock',
]);

/**
 * Порядок плиток онбординга: сначала широкие и узнаваемые жанры, затем стили.
 * Первые пять становятся верхней колодой «Премьеры», поэтому там — разное:
 * хип-хоп, поп, рок, джаз и электроника.
 */
export const TILE_TAG_ORDER = [
  'hip hop', 'pop', 'rock', 'jazz', 'electronic',
  'russian rap', 'classical', 'soul', 'metal', 'alt rock',
  'dance', 'trap', 'house', 'techno', 'country',
  'funk', 'reggae', 'latin', 'reggaeton', 'soundtrack',
  'folk', 'blues', 'gospel', 'hardcore', 'edm',
  'drum and bass', 'dubstep', 'phonk', 'indie rock', 'trance',
  'k-pop', 'j-pop', 'ambient', 'chillout', 'trip hop',
  'hyperpop', 'synthwave', 'dream pop', 'punk rock', 'nu metal',
  'metalcore', 'death metal', 'black metal', 'progressive rock', 'shoegaze',
  'post punk', 'grunge', 'disco', 'neo soul', 'synthpop',
];

/**
 * Артисты-опоры по стилям: по ним онлайн-радио находит треки, когда в каталоге
 * мало подходящего. Список намеренно короткий — 4–6 имён на стиль, дальше
 * волну расширяют похожие артисты из Deezer.
 */
export const STYLE_ANCHORS = {
  'hip hop': ['Kendrick Lamar', 'Drake', 'J. Cole', 'Travis Scott', 'Lil Baby', 'Future'],
  pop: ['Taylor Swift', 'Dua Lipa', 'The Weeknd', 'Ed Sheeran', 'Ariana Grande', 'Billie Eilish'],
  rock: ['Queen', 'Nirvana', 'AC/DC', 'Led Zeppelin', 'Foo Fighters', 'Linkin Park'],
  jazz: ['Miles Davis', 'John Coltrane', 'Bill Evans', 'Ella Fitzgerald', 'Chet Baker', 'Thelonious Monk'],
  electronic: ['The Chemical Brothers', 'The Prodigy', 'Justice', 'Aphex Twin', 'Bonobo', 'ODESZA'],
  'russian rap': ['Макс Корж', 'Скриптонит', 'Miyagi & Эндшпиль', 'Баста', 'GONE.Fludd', 'Хаски'],
  classical: ['Ludovico Einaudi', 'Max Richter', 'Yo-Yo Ma', 'Glenn Gould', 'Lang Lang', 'Berlin Philharmonic'],
  soul: ['Stevie Wonder', 'Aretha Franklin', 'Marvin Gaye', 'Al Green', 'Otis Redding', 'Frank Ocean'],
  metal: ['Metallica', 'Iron Maiden', 'Black Sabbath', 'Slipknot', 'System of a Down', 'Rammstein'],
  'alt rock': ['Radiohead', 'Muse', 'Arctic Monkeys', 'The Killers', 'Foo Fighters', 'twenty one pilots'],
  dance: ['Avicii', 'Calvin Harris', 'David Guetta', 'Kygo', 'Robin Schulz', 'MEDUZA'],
  trap: ['Travis Scott', 'Future', 'Young Thug', 'Gunna', 'Lil Uzi Vert', 'Playboi Carti'],
  house: ['Daft Punk', 'Disclosure', 'FISHER', 'Chris Lake', 'Meduza', 'Robin Schulz'],
  techno: ['Charlotte de Witte', 'Boris Brejcha', 'Adam Beyer', 'Amelie Lens', 'Tale Of Us', 'ANNA'],
  country: ['Johnny Cash', 'Morgan Wallen', 'Chris Stapleton', 'Luke Combs', 'Dolly Parton', 'Willie Nelson'],
  funk: ['Earth, Wind & Fire', 'James Brown', 'Kool & The Gang', 'Parliament', 'Funkadelic', 'Prince'],
  reggae: ['Bob Marley', 'Peter Tosh', 'Jimmy Cliff', 'UB40', 'Toots & The Maytals', 'Steel Pulse'],
  latin: ['Bad Bunny', 'J Balvin', 'Karol G', 'Shakira', 'Maluma', 'Rauw Alejandro'],
  reggaeton: ['Bad Bunny', 'J Balvin', 'Karol G', 'Rauw Alejandro', 'Maluma', 'Ozuna'],
  soundtrack: ['Hans Zimmer', 'John Williams', 'Ennio Morricone', 'Ludwig Göransson', 'Danny Elfman', 'Howard Shore'],
  folk: ['Bob Dylan', 'Simon & Garfunkel', 'The Lumineers', 'Mumford & Sons', 'Nick Drake', 'Fleet Foxes'],
  blues: ['B.B. King', 'Muddy Waters', 'Robert Johnson', 'Stevie Ray Vaughan', 'Eric Clapton', 'Gary Clark Jr.'],
  gospel: ['Kirk Franklin', 'Mahalia Jackson', 'Aretha Franklin', 'Marvin Sapp', 'Tasha Cobbs Leonard', 'Tamela Mann'],
  hardcore: ['D-Fence', 'Deadly Guns', 'GPF', 'N-Vitral', 'Billx', 'Dr. Peacock'],
  edm: ['Avicii', 'Calvin Harris', 'David Guetta', 'Martin Garrix', 'Kygo', 'The Chainsmokers'],
  'drum and bass': ['Pendulum', 'Sub Focus', 'Wilkinson', 'Netsky', 'Noisia', 'Chase & Status'],
  dubstep: ['Skrillex', 'Excision', 'Zomboy', 'Virtual Riot', 'Flux Pavilion', 'Nero'],
  phonk: ['Kordhell', 'DVRST', 'Freddie Dredd', 'INTERWORLD', 'Hensonn', 'Pharmacist'],
  'indie rock': ['Arctic Monkeys', 'The Strokes', 'Tame Impala', 'Cage the Elephant', 'Vampire Weekend', 'The Neighbourhood'],
  trance: ['Armin van Buuren', 'Above & Beyond', 'Tiësto', 'Gareth Emery', 'Aly & Fila', 'Paul van Dyk'],
  'k-pop': ['BLACKPINK', 'BTS', 'TWICE', 'Stray Kids', 'aespa', 'NewJeans'],
  'j-pop': ['YOASOBI', 'Kenshi Yonezu', 'Ado', 'LiSA', 'Utada Hikaru', 'Aimyon'],
  ambient: ['Brian Eno', 'Aphex Twin', 'Boards of Canada', 'Tycho', 'Bonobo', 'Ólafur Arnalds'],
  'lo-fi beats': ['Nujabes', 'J Dilla', 'Idealism', 'Saib', 'Brenky', 'Birocratic'],
  chillout: ['Zero 7', 'Röyksopp', 'Thievery Corporation', 'Air', 'Bonobo', 'Morcheeba'],
  'trip hop': ['Massive Attack', 'Portishead', 'Tricky', 'Morcheeba', 'Thievery Corporation', 'Bonobo'],
  hyperpop: ['Charli XCX', '100 gecs', 'Dorian Electra', 'A. G. Cook', 'Bladee', 'Ecco2k'],
  synthwave: ['Kavinsky', 'The Midnight', 'Perturbator', 'Gunship', 'Carpenter Brut', 'FM-84'],
  'dream pop': ['Beach House', 'Cocteau Twins', 'Mazzy Star', 'Cigarettes After Sex', 'Alvvays', 'Slowdive'],
  'punk rock': ['Green Day', 'Blink-182', 'The Offspring', 'Sum 41', 'Ramones', 'Sex Pistols'],
  'nu metal': ['Korn', 'Slipknot', 'Linkin Park', 'Limp Bizkit', 'System of a Down', 'Deftones'],
  metalcore: ['Bring Me The Horizon', 'Killswitch Engage', 'Parkway Drive', 'Architects', 'Bullet For My Valentine', 'Asking Alexandria'],
  'death metal': ['Death', 'Cannibal Corpse', 'Morbid Angel', 'Obituary', 'Entombed', 'Carcass'],
  'black metal': ['Mayhem', 'Burzum', 'Emperor', 'Darkthrone', 'Immortal', 'Dimmu Borgir'],
  'doom metal': ['Electric Wizard', 'Sleep', 'Candlemass', 'Saint Vitus', 'Pentagram', 'Windhand'],
  'progressive rock': ['Pink Floyd', 'Tool', 'Rush', 'King Crimson', 'Yes', 'Dream Theater'],
  shoegaze: ['My Bloody Valentine', 'Slowdive', 'Ride', 'Lush', 'Nothing', 'DIIV'],
  'post punk': ['Joy Division', 'Interpol', 'Editors', 'The Cure', 'Bauhaus', 'Fontaines D.C.'],
  grunge: ['Nirvana', 'Pearl Jam', 'Soundgarden', 'Alice in Chains', 'Stone Temple Pilots', 'The Smashing Pumpkins'],
  disco: ['Bee Gees', 'Donna Summer', 'ABBA', 'Chic', "KC & The Sunshine Band", 'Gloria Gaynor'],
  'neo soul': ['Erykah Badu', "D'Angelo", 'Lauryn Hill', 'Jill Scott', 'SZA', 'Cleo Sol'],
  synthpop: ['Depeche Mode', 'New Order', 'Pet Shop Boys', 'The Human League', 'Erasure', 'A-ha'],
  'deep house': ['Larry Heard', 'Kerri Chandler', 'Maya Jane Coles', 'Duke Dumont', 'Disclosure', 'Chris Lake'],
  'tech house': ['FISHER', 'Chris Lake', 'Michael Bibi', 'Cloonee', 'Dom Dolla', 'John Summit'],
  'melodic techno': ['Tale Of Us', 'Adriatique', 'Mathame', 'Innellea', 'Mind Against', 'Stephan Bodzin'],
  'minimal techno': ['Richie Hawtin', 'Robert Hood', 'Jeff Mills', 'Boris Brejcha', 'Magda', 'Ricardo Villalobos'],
  psytrance: ['Infected Mushroom', 'Astrix', 'Vini Vici', 'Ace Ventura', 'Liquid Soul', 'Sesto Sento'],
  breakbeat: ['The Prodigy', 'The Chemical Brothers', 'Fatboy Slim', 'The Crystal Method', 'Stanton Warriors', 'Hybrid'],
  breakcore: ['Venetian Snares', 'Igorrr', 'Squarepusher', 'Aphex Twin', 'Machine Girl', 'Sewerslvt'],
  'big beat': ['The Prodigy', 'Fatboy Slim', 'The Chemical Brothers', 'The Crystal Method'],
  electro: ['Kraftwerk', 'Justice', 'Boys Noize', 'Gesaffelstein', 'Zombie Nation', 'Digitalism'],
  'future bass': ['Flume', 'Marshmello', 'Illenium', 'San Holo', 'Slushii', 'Louis The Child'],
  idm: ['Aphex Twin', 'Boards of Canada', 'Autechre', 'Squarepusher', 'Plaid', 'Four Tet'],
  glitch: ['Autechre', 'Aphex Twin', 'Squarepusher', 'Flying Lotus', 'Tipper'],
  downtempo: ['Bonobo', 'Emancipator', 'Nightmares on Wax', 'Thievery Corporation', 'Zero 7', 'Air'],
  chillhop: ['Saib', 'Jazzinuf', 'Birocratic', 'Idealism', 'Sleepy Fish', 'Kupla'],
  vaporwave: ['Vektroid', '2814', 'Saint Pepsi', 'Macintosh Plus', 'Blank Banshee', 'George Clanton'],
  'hardstyle': ['Headhunterz', 'Wildstylez', 'Da Tweekaz', 'Sub Zero Project', 'Brennan Heart', 'Coone'],
  rawstyle: ['E-Force', 'Radical Redemption', 'Warface', 'D-Sturb', 'Malice', 'Rooler'],
  bebop: ['Charlie Parker', 'Dizzy Gillespie', 'Thelonious Monk', 'Bud Powell', 'Art Blakey', 'Sonny Rollins'],
  'smooth jazz': ['Kenny G', 'Norah Jones', 'George Benson', 'Grover Washington Jr.', 'Dave Koz', 'Sade'],
  'piano solo': ['Ludovico Einaudi', 'Yiruma', 'Ryuichi Sakamoto', 'Joep Beving', 'Max Richter', 'Ólafur Arnalds'],
  orchestral: ['Hans Zimmer', 'John Williams', 'Two Steps from Hell', 'London Symphony Orchestra', 'Ennio Morricone'],
  'film score': ['Hans Zimmer', 'John Williams', 'Ennio Morricone', 'Ludwig Göransson', 'Danny Elfman', 'Howard Shore'],
  opera: ['Luciano Pavarotti', 'Maria Callas', 'Andrea Bocelli', 'Plácido Domingo', 'José Carreras', 'Renée Fleming'],
  'chamber music': ['Yo-Yo Ma', 'Anne-Sophie Mutter', 'Kronos Quartet', 'Itzhak Perlman', 'Martha Argerich'],
  salsa: ['Marc Anthony', 'Celia Cruz', 'Héctor Lavoe', 'Rubén Blades', 'Grupo Niche', 'Fania All-Stars'],
  tango: ['Astor Piazzolla', 'Carlos Gardel', 'Gotan Project', 'Bajofondo', 'Osvaldo Pugliese', 'Aníbal Troilo'],
  afrobeat: ['Fela Kuti', 'Burna Boy', 'Wizkid', 'Davido', 'Tems', 'Rema'],
};

/** Опоры стиля: курируемый список или пустой массив (тогда берём артистов из каталога). */
export function styleAnchors(tag) {
  const key = String(tag || '').trim().toLowerCase();
  return STYLE_ANCHORS[key] ? [...STYLE_ANCHORS[key]] : [];
}

/** Проставить стилевой тег по жанру там, где тега ещё нет. Идемпотентно. */
export function backfillGenreTags(db, { dryRun = false } = {}) {
  const rows = db.prepare("SELECT id, genre FROM tracks WHERE (tag IS NULL OR tag = '') AND genre IS NOT NULL AND genre <> ''").all();
  const byTag = new Map();
  for (const r of rows) {
    const tag = styleTagForGenre(r.genre);
    if (!tag) continue;
    if (!byTag.has(tag)) byTag.set(tag, []);
    byTag.get(tag).push(r.id);
  }
  let updated = 0;
  if (!dryRun) {
    const upd = db.prepare('UPDATE tracks SET tag = ? WHERE id = ? AND (tag IS NULL OR tag = \'\')');
    db.exec('BEGIN');
    try {
      for (const [tag, ids] of byTag) for (const id of ids) updated += upd.run(tag, id).changes;
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  } else {
    for (const ids of byTag.values()) updated += ids.length;
  }
  return { updated, tags: [...byTag.keys()] };
}
