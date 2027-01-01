import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildTasteFilter, trackRegion, tasteFilterPenalty, tasteFilterBlocks,
  learnedGenrePenalties, artistCooldowns, artistCooldownPenalties,
  skippedArtistCooldowns, ARTIST_SKIP_COOLDOWN,
  artistCreditKeys, isCooledArtistName,
  positiveOtherTaste,
  REGION_PENALTY, ARTIST_COOLDOWN_PENALTY,
} from './taste-guards.mjs'
import { artistGroupKey } from './artist-affinity.mjs'
import { trackLang } from './lang.mjs'

const DAY = 86400000
const HOUR = 3600000
const NOW = 1_800_000_000_000

const catalogRows = [
  { id: 1, artist: 'Баста', title: 'Сансара', genre: 'Хип-хоп', tag: 'hip hop' },
  { id: 2, artist: 'Drake', title: 'God\'s Plan', genre: 'Hip-Hop/Rap', tag: 'hip hop' },
  { id: 3, artist: 'Arijit Singh', title: 'Kesariya', genre: 'Bollywood', tag: 'bollywood' },
  { id: 4, artist: 'Anirudh', title: 'Hridayam', genre: 'Indian Pop', tag: 'pop' },
  { id: 5, artist: 'Мияги & Эндшпиль', title: 'Captain', genre: 'Хип-хоп', tag: 'hip hop' },
  { id: 6, artist: 'Miyagi', title: 'Демон', genre: 'Хип-хоп', tag: 'hip hop' },
]

test('trackRegion: жанр важнее латиницы, алфавиты Индии распознаются', () => {
  assert.equal(trackRegion({ artist: 'Arijit Singh', title: 'Kesariya', genre: 'Bollywood' }), 'south_asia')
  assert.equal(trackRegion({ artist: 'Arijit Singh', title: 'Kesariya', tag: 'indian pop' }), 'south_asia')
  assert.equal(trackLang('Anirudh', 'வா'), 'ta')
  assert.equal(trackRegion({ artist: 'Anirudh', title: 'வா' }), 'south_asia')
  assert.equal(trackRegion({ artist: 'Drake', title: 'God\'s Plan' }), 'west')
  assert.equal(trackRegion({ artist: 'Мияги', title: 'Captain' }), 'ru')
  assert.equal(trackRegion({ artist: '', title: '' }), '')
})

test('пустой профиль: фильтра нет, холодный старт не режется', () => {
  const filter = buildTasteFilter({ events: [], choice: null, playlists: [], catalogRows, now: NOW })
  assert.equal(filter.confident, false)
  const bollywood = { artist: 'Arijit Singh', title: 'Kesariya', genre: 'Bollywood' }
  assert.equal(tasteFilterPenalty(filter, bollywood), 0)
  assert.equal(tasteFilterBlocks(filter, bollywood), false)
})

test('онбординг без языка/региона: жанры, артисты и треки сами задают допустимые регионы', () => {
  const choice = { tags: ['Хип-хоп'], artists: ['Баста'], trackIds: [1, 2] }
  const filter = buildTasteFilter({ events: [], choice, playlists: [], catalogRows, now: NOW })
  assert.equal(filter.confident, true)
  assert.ok(filter.allowed.has('ru'))
  assert.ok(filter.allowed.has('west'))
  assert.equal(filter.allowed.has('south_asia'), false)
  assert.equal(tasteFilterPenalty(filter, { artist: 'Баста', title: 'Сансара', genre: 'Хип-хоп' }), 0)
  assert.equal(tasteFilterPenalty(filter, { artist: 'Arijit Singh', title: 'Kesariya', genre: 'Bollywood' }), REGION_PENALTY)
  assert.equal(tasteFilterBlocks(filter, { artist: 'Arijit Singh', title: 'Kesariya', genre: 'Bollywood' }), true)
})

test('онбординг с индийским жанром/артистом не режет этот регион', () => {
  const choice = { tags: ['Bollywood'], artists: ['Arijit Singh'], trackIds: [3] }
  const filter = buildTasteFilter({ events: [], choice, playlists: [], catalogRows, now: NOW })
  assert.equal(filter.confident, true)
  assert.ok(filter.allowed.has('south_asia'))
  assert.equal(tasteFilterPenalty(filter, { artist: 'Arijit Singh', title: 'Kesariya', genre: 'Bollywood' }), 0)
})

test('плейлисты учитываются в профиле: 3 индийских трека открывают регион, один — нет', () => {
  const ruPlaylists = [{ id: 'pl1', tracks: [{ artist: 'Баста', title: 'Сансара' }, { artist: 'Drake', title: 'God\'s Plan' }] }]
  const withRu = buildTasteFilter({ events: [], playlists: ruPlaylists, catalogRows, now: NOW })
  assert.equal(withRu.confident, true)
  assert.equal(withRu.allowed.has('south_asia'), false)

  const withIndia = [{ id: 'pl2', tracks: [
    { artist: 'Arijit Singh', title: 'Kesariya' },
    { artist: 'Anirudh', title: 'Hridayam' },
    { artist: 'Arijit Singh', title: 'Tum Hi Ho' },
  ] }]
  const filter = buildTasteFilter({ events: [], playlists: withIndia, catalogRows, now: NOW })
  assert.equal(filter.confident, true)
  assert.ok(filter.allowed.has('south_asia'))
  assert.equal(tasteFilterPenalty(filter, { artist: 'Arijit Singh', title: 'Kesariya', genre: 'Bollywood' }), 0)
})

test('история: положительные прослушивания задают регионы, превью и техсбои игнорируются', () => {
  const events = [
    { type: 'finish', artist: 'Баста', title: 'Сансара', ts: NOW - HOUR, pos: 200, dur: 200 },
    { type: 'finish', artist: 'Drake', title: 'God\'s Plan', ts: NOW - 2 * HOUR, pos: 200, dur: 200 },
    { type: 'finish', artist: 'Arijit Singh', title: 'Kesariya', ts: NOW - HOUR, preview: true, pos: 30, dur: 30 },
    { type: 'skip', artist: 'Arijit Singh', title: 'Kesariya', ts: NOW - HOUR, technical: true },
  ]
  const filter = buildTasteFilter({ events, catalogRows, now: NOW })
  assert.equal(filter.confident, true)
  assert.equal(filter.allowed.has('south_asia'), false)
  assert.equal(tasteFilterPenalty(filter, { artist: 'Arijit Singh', title: 'Kesariya', genre: 'Bollywood' }), REGION_PENALTY)

  const indian = [{ type: 'finish', artist: 'Arijit Singh', title: 'Kesariya', ts: NOW - HOUR, pos: 200, dur: 200 },
    { type: 'finish', artist: 'Anirudh', title: 'Hridayam', ts: NOW - HOUR, pos: 200, dur: 200 }]
  const open = buildTasteFilter({ events: indian, catalogRows, now: NOW })
  assert.ok(open.allowed.has('south_asia'))
})

test('жанр по частым скипам: 3 скипа Bollywood дают штраф даже без региона', () => {
  const skips = [1, 2, 3].map((i) => ({
    type: 'skip', artist: 'Arijit Singh', title: 'Kesariya', catalogId: 3, key: 'cat:3', ts: NOW - i * HOUR, ratio: 0.1, dur: 200,
  }))
  const penalties = learnedGenrePenalties(skips, catalogRows)
  assert.ok((penalties.get('bollywood') || 0) > 0)
  const filter = buildTasteFilter({ events: skips, catalogRows, now: NOW })
  assert.ok(tasteFilterPenalty(filter, { artist: 'Arijit Singh', title: 'Kesariya', genre: 'Bollywood' }) > 0)

  const positive = [{ type: 'finish', artist: 'Arijit Singh', title: 'Kesariya', catalogId: 3, ts: NOW - HOUR, pos: 200, dur: 200 }]
  assert.equal((learnedGenrePenalties(skips.concat(positive), catalogRows).get('bollywood') || 0), 0)
})

test('cooldown: 2 прослушивания за сутки → 24 часа, 3 за неделю → 3 дня', () => {
  const ev = (type, artist, title, ts, extra = {}) => ({ type, artist, title, ts, pos: 200, dur: 200, ...extra })
  const two = [ev('finish', 'Miyagi', 'A', NOW - 2 * HOUR), ev('finish', 'Miyagi', 'B', NOW - HOUR)]
  const short = artistCooldowns(two, { now: NOW })
  assert.equal(short.get(artistGroupKey('Miyagi')).rule, 'short')
  assert.equal(short.get(artistGroupKey('Miyagi')).until, NOW - HOUR + 24 * HOUR)
  assert.equal(artistCooldowns(two, { now: NOW + 24 * HOUR }).size, 0)

  const three = [ev('finish', 'Miyagi', 'A', NOW - 2 * DAY), ev('finish', 'Miyagi', 'B', NOW - DAY), ev('finish', 'Miyagi', 'C', NOW - HOUR)]
  const long = artistCooldowns(three, { now: NOW })
  assert.equal(long.get(artistGroupKey('Miyagi')).rule, 'long')
  assert.equal(long.get(artistGroupKey('Miyagi')).until, NOW - HOUR + 3 * DAY)
})

test('cooldown: лайк+finish одного трека — одно прослушивание; скипы/превью не считаются; группа артиста одна', () => {
  const events = [
    { type: 'like', artist: 'Miyagi & Эндшпиль', title: 'Captain', ts: NOW - HOUR, pos: 200, dur: 200 },
    { type: 'finish', artist: 'Miyagi', title: 'Captain', ts: NOW - 2 * HOUR, pos: 200, dur: 200 },
    { type: 'like', artist: 'Miyagi', title: 'Captain', ts: NOW - 3 * HOUR },
    { type: 'finish', artist: 'Miyagi', title: 'Демон', ts: NOW - 4 * HOUR, pos: 200, dur: 200 },
    { type: 'skip', artist: 'Miyagi', title: 'Other', ts: NOW - HOUR, ratio: 0.1, dur: 200 },
    { type: 'finish', artist: 'Miyagi', title: 'Preview', ts: NOW - HOUR, preview: true, pos: 30, dur: 30 },
  ]
  const map = artistCooldowns(events, { now: NOW })
  // Разные названия артиста — та же группа; лайк и finish одного трека дедуплицированы.
  assert.equal(map.get(artistGroupKey('Miyagi')).rule, 'short')
  assert.equal(map.get(artistGroupKey('Miyagi')).plays, 2)
  const penalties = artistCooldownPenalties(events, { now: NOW })
  assert.equal(penalties.get(artistGroupKey('Miyagi')), ARTIST_COOLDOWN_PENALTY)
})

test('cooldown артиста по скипам: 2 разных трека за 6 часов — пауза 12 часов, включая быстрые скипы', () => {
  const ev = (type, artist, title, hoursAgo, extra = {}) => ({ type, artist, title, ts: NOW - hoursAgo * HOUR, ...extra })
  const events = [
    ev('skip', 'Astxr', 'One', 5, { pos: 1, dur: 120 }),
    ev('skip', 'Astxr', 'Two', 4, { pos: 2, dur: 120 }),
    ev('skip', 'Astxr', 'Two', 1, { pos: 1, dur: 120 }),
    ev('skip', 'Astxr', 'Three', 20),
    ev('skip', 'Dan Korshunov', 'X', 4),
    ev('skip', 'Dan Korshunov', 'Y', 3),
    ev('skip', 'Dan Korshunov', 'Z', 2),
    ev('skip', 'Old', 'A', 10),
    ev('skip', 'Old', 'B', 9),
  ]
  const map = skippedArtistCooldowns(events, { now: NOW })
  assert.ok(map.has(artistGroupKey('Astxr')))
  assert.equal(map.get(artistGroupKey('Astxr')).skips, 2, 'два разных трека в окне; третий скип того же названия не удваивает')
  assert.equal(map.has(artistGroupKey('Old')), false, 'скипы старше окна 6 часов не считаются')
  const later = NOW + 13 * HOUR
  assert.equal(skippedArtistCooldowns(events, { now: later }).has(artistGroupKey('Dan Korshunov')), false)
  assert.equal(ARTIST_SKIP_COOLDOWN.cooldownHours, 12)
})

test('скипы учат конкретный стиль (тег), а не широкий Electronic', () => {
  const rows = [
    { id: 1, artist: 'Hardstyle Demon', title: 'Loud', genre: 'Electronic', tag: 'hardstyle' },
    { id: 2, artist: 'Phonk Kid', title: 'Drive', genre: 'Electronic', tag: 'phonk' },
  ]
  const skips = [1, 2].map((i) => ({ type: 'skip', artist: 'Hardstyle Demon', title: 'Loud', catalogId: 1, ts: NOW - i * HOUR, ratio: 0.05, dur: 180 }))
  const pen = learnedGenrePenalties(skips, rows, { now: NOW })
  assert.ok((pen.get('hardstyle') || 0) > 0, 'два скипа хардстайла штрафуют тег hardstyle')
  assert.equal(pen.get('electronic') || 0, 0, 'любимый phonk в том же Electronic не должен страдать')
  assert.equal(learnedGenrePenalties([{ ...skips[0], ts: NOW - 40 * DAY }], rows, { now: NOW }).size, 0, 'старые скипы не копятся вечно')
  const filter = { genrePenalties: pen, confident: false, allowed: new Set() }
  assert.ok(tasteFilterPenalty(filter, rows[0]) > 0, 'штраф применяется к треку с genre Electronic и tag hardstyle')
  assert.equal(tasteFilterPenalty(filter, rows[1]), 0, 'трек того же жанра с тегом phonk не штрафуется')
})

test('positiveOtherTaste: не-доминирующий язык остаётся доступен только в реально любимых стилях', () => {
  const rows = [
    { id: 1, artist: 'Hardstyle Demon', title: 'Loud', genre: 'Dance', tag: 'hardstyle' },
    { id: 2, artist: 'Random English', title: 'Pop', genre: 'Pop', tag: 'pop' },
  ]
  const events = [
    { type: 'finish', artist: 'Hardstyle Demon', title: 'Loud', ts: NOW - HOUR, pos: 180, dur: 180 },
    { type: 'skip', artist: 'Random English', title: 'Pop', ts: NOW - 2 * HOUR, ratio: 0.05, dur: 180 },
    { type: 'finish', artist: 'Кино', title: 'Группа крови', ts: NOW - 3 * HOUR, pos: 200, dur: 200 },
  ]
  const allow = positiveOtherTaste(events, rows, 'ru', { now: NOW })
  assert.ok(allow.tags.has('hardstyle'))
  assert.ok(!allow.tags.has('pop'), 'скипнутый стиль не становится исключением')
  assert.ok(allow.artists.has(artistGroupKey('Hardstyle Demon')))
  assert.ok(!allow.artists.has(artistGroupKey('Кино')), 'доминирующий язык не нуждается в исключении')
})

test('cooldown по скипам: соавторы коллаба охлаждаются вместе с первым артистом', () => {
  const ev = (type, artist, title, hoursAgo) => ({ type, artist, title, ts: NOW - hoursAgo * HOUR })
  assert.deepEqual(new Set(artistCreditKeys('tontrader, Maskid')), new Set(['tontrader', 'maskid']))
  assert.ok(artistCreditKeys('Alpha & Beta feat. Gamma').includes('gamma'))
  const one = [ev('skip', 'tontrader, Maskid', 'do it x hoodtrap', 1)]
  assert.equal(skippedArtistCooldowns(one, { now: NOW }).has('maskid'), false, 'одного скипа мало')
  const two = [
    ...one,
    ev('skip', 'tontrader, Maskid', 'Voyage Voyage x mylancore slowed', 0.5),
  ]
  const map = skippedArtistCooldowns(two, { now: NOW })
  assert.ok(map.has(artistGroupKey('tontrader')), 'первый артист охлаждён')
  assert.ok(map.has('maskid'), 'соавтор Maskid тоже охлаждён — из-за него он снова лез в волну')
  assert.equal(isCooledArtistName(map, 'Maskid'), true)
  assert.equal(isCooledArtistName(map, 'Maskid & Someone'), true, 'коллаб с охлаждённым соавтором не проходит')
  assert.equal(isCooledArtistName(map, 'Other Artist'), false)
})

test('cooldown по скипам: лайк/дослушивание и заметное прослушивание не охлаждают артиста', () => {
  const ev = (type, artist, title, hoursAgo, extra = {}) => ({ type, artist, title, ts: NOW - hoursAgo * HOUR, ...extra })
  const events = [
    // Лайкнутый трек и скип после лайка не считаются; второй ранний скип — только один.
    ev('like', 'Liked Artist', 'A', 2),
    ev('skip', 'Liked Artist', 'A', 1, { pos: 2, dur: 120 }),
    ev('skip', 'Liked Artist', 'B', 1, { pos: 1, dur: 120 }),
    // Прослушал 40 секунд из 120 и переключил — не отказ; дослушанный трек тоже.
    ev('finish', 'Engaged', 'C', 4, { pos: 120, dur: 120 }),
    ev('skip', 'Engaged', 'C', 1, { pos: 40, dur: 120 }),
    ev('skip', 'Engaged', 'D', 2, { pos: 3, dur: 120 }),
    ev('skip', 'Engaged', 'E', 3, { ratio: 0.3, dur: 100 }),
    // Два ранних скипа по-прежнему дают паузу.
    ev('skip', 'Early', 'F', 1, { pos: 2, dur: 120 }),
    ev('skip', 'Early', 'G', 2, { pos: 3, dur: 120 }),
  ]
  const map = skippedArtistCooldowns(events, { now: NOW })
  assert.equal(map.has(artistGroupKey('Early')), true)
  assert.equal(map.has(artistGroupKey('Liked Artist')), false)
  assert.equal(map.has(artistGroupKey('Engaged')), false)
})
