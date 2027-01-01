import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildTasteSeeds, onlineSignature, fetchArtistRadio, scoreOnlineTrack, onlineWaveItem,
  yandexOnlineWaveItem, selectOnline, blendOnlineIntoWave, onlineSlotPositions, onlineShare, splitArtistName, isHolidayTitle, canonicalArtist, yandexArtistMatches, creditArtistMatches,
  orderCatalogByReadiness, spreadCatalogInWave, isCatalogWaveRow, relaxCooledOnline,
  scArtistMatches, soundcloudOnlineWaveItem, interleaveOnlineSources, mergeDiscoveryIntoOnline,
} from './wave-online.mjs'

const track = (id, artist, title, extra = {}) => ({
  id: 'itunes:' + id, artist, title, album: 'A', cover: 'https://c/' + id, preview: 'https://p/' + id,
  duration: 200, genre: 'Pop', source: 'itunes', ...extra,
})

test('splitArtistName: составной кредит делится на отдельных артистов', () => {
  assert.deepEqual(splitArtistName('ICEGERGERT, A-THIS 52'), ['ICEGERGERT, A-THIS 52', 'ICEGERGERT', 'A-THIS 52'])
  assert.ok(splitArtistName('NUEKI & TOLCHONOV').includes('NUEKI'))
  assert.ok(splitArtistName('Artist One feat. Artist Two').includes('Artist Two'))
  assert.deepEqual(splitArtistName(''), [])
})

test('canonicalArtist: кириллические написания сводятся к каноническому имени', () => {
  assert.equal(canonicalArtist('Мэдкид'), 'madk1d')
  assert.equal(canonicalArtist('  медкид '), 'madk1d')
  assert.equal(canonicalArtist('Мед Кид'), 'madk1d')
  assert.equal(canonicalArtist('Пошлая Моли'), 'Пошлая Молли')
  assert.equal(canonicalArtist('poshlaya moly'), 'Пошлая Молли')
  assert.equal(canonicalArtist('Miles Davis'), 'Miles Davis')
  assert.equal(canonicalArtist(''), '')
})

test('buildTasteSeeds: алиас из онбординга и истории даёт канонического артиста', () => {
  const fromChoice = buildTasteSeeds({ choice: { artists: ['Мэдкид'], tags: [] }, events: [] })
  assert.deepEqual(fromChoice.map((s) => s.value), ['madk1d'])
  const fromHistory = buildTasteSeeds({
    choice: null,
    events: [{ type: 'like', artist: 'медкид', title: 'питер паркер', ts: 1000 }],
    now: 1000,
  })
  assert.equal(fromHistory.length, 1)
  assert.equal(fromHistory[0].source, 'history')
  assert.equal(fromHistory[0].value, 'madk1d')
})

test('buildTasteSeeds: артисты и стили онбординга + история, без дублей', () => {
  const now = 1_800_000_000_000
  const seeds = buildTasteSeeds({
    now,
    choice: { artists: ['NUEKI & TOLCHONOV'], tags: ['jazz', '12345'] },
    events: [
      { type: 'like', artist: 'NUEKI', title: 'X', ts: now - 1000 },
      { type: 'finish', artist: 'Miles Davis', title: 'So What', ts: now - 2000 },
      { type: 'skip', artist: 'Bad Artist', title: 'Y', ts: now - 3000, pos: 2 },
    ],
  })
  assert.ok(seeds.some((s) => s.kind === 'style' && s.value === 'jazz'))
  assert.ok(seeds.some((s) => s.kind === 'artist' && s.value === 'NUEKI' && s.weight === 3))
  assert.ok(seeds.some((s) => s.kind === 'artist' && s.value === 'Miles Davis' && s.source === 'history'))
  assert.ok(!seeds.some((s) => s.kind === 'style' && s.value === '12345'))
  assert.equal(new Set(seeds.map((s) => s.kind + ':' + s.value.toLowerCase())).size, seeds.length)
  assert.equal(onlineSignature(seeds), onlineSignature([...seeds]))
  assert.match(onlineSignature(seeds), /style:jazz/)
  assert.notEqual(onlineSignature(seeds), onlineSignature([{ kind: 'artist', value: 'Other', weight: 1 }]))
})

test('buildTasteSeeds: положительная история важнее онбординга, заезженный выбранный артист выпадает', () => {
  const now = 1_800_000_000_000
  const H = 3600000
  const seeds = buildTasteSeeds({
    now,
    choice: { artists: ['ICEGERGERT, A-THIS 52', 'MoonDeity', 'Hardx, NX!ZE'], tags: [] },
    events: [
      { type: 'skip', artist: 'ICEGERGERT', title: 'A', ts: now - H, pos: 1, dur: 100 },
      { type: 'skip', artist: 'ICEGERGERT', title: 'B', ts: now - 2 * H, pos: 1, dur: 100 },
      { type: 'like', artist: 'MoonDeity', title: 'GO!', ts: now - 3 * H },
      { type: 'finish', artist: 'Cypariss, Scythermane & Lurk', title: 'DEAD TO ME', ts: now - 4 * H, pos: 100, dur: 120 },
    ],
  })
  const values = seeds.filter((s) => s.kind === 'artist').map((s) => s.value)
  assert.ok(!values.some((v) => /ICEGERGERT/i.test(v)), 'выбранный, но стабильно скипнутый артист не ведёт онлайн')
  assert.ok(values.includes('MoonDeity'))
  assert.ok(values.includes('Cypariss'), 'составной артист из лайкнутой истории делится на участников')
  assert.ok(values.includes('NX!ZE'), 'составной артист онбординга по-прежнему ищется по частям')
  assert.equal(seeds[0].source, 'history', 'история идёт первой, чтобы онлайн брал именно её')
})

test('buildTasteSeeds: свежие скачивания ведут онлайн-радио даже без прослушиваний', () => {
  const now = 1_800_000_000_000
  const seeds = buildTasteSeeds({
    now,
    choice: { artists: ['НЕ ТОТ АРТИСТ'], tags: [] },
    events: [],
    downloads: [
      { artist: 'SHADXWBXRN', title: 'GUNSHOT', ts: now - 1000 },
      { artist: 'Hardstyle Hero', title: 'Loud', ts: now - 2000 },
      { artist: 'Old Download', title: 'Gone', ts: now - 200 * 86400000 },
    ],
  })
  const values = seeds.filter((s) => s.kind === 'artist').map((s) => s.value)
  assert.ok(values.includes('SHADXWBXRN'))
  assert.ok(values.includes('Hardstyle Hero'))
  assert.ok(!values.includes('Old Download'), 'скачивания старше 90 дней не считаются')
  assert.equal(seeds[0].source, 'history', 'скачанное идёт в историю и впереди онбординга')
})

test('fetchArtistRadio: свои треки + похожие артисты, без мусора и коротких', async () => {
  const calls = []
  const deps = {
    itunesSearch: async (q, lim) => {
      calls.push([q, lim])
      if (q === 'Miles Davis') return [
        track(1, 'Miles Davis', 'So What'),
        track(2, 'Miles Davis', 'Short', { duration: 20 }),
        track(3, 'Miles Davis Quartet', 'Blue in Green'),
        track(4, 'Some Cover Band', 'So What'),
        track(5, 'Miles Davis', 'No Preview', { preview: '' }),
      ]
      if (q === 'John Coltrane') return [track(6, 'John Coltrane', 'Naima'), track(7, 'John Coltrane', 'Giant Steps')]
      return []
    },
    relatedArtists: async () => ['John Coltrane', 'Miles Davis', 'Thelonious Monk'],
  }
  const res = await fetchArtistRadio('Miles Davis', deps, { ownLimit: 5, relatedArtists: 2, relatedPer: 2 })
  const own = res.filter((r) => r.via === 'artist')
  const rel = res.filter((r) => r.via === 'related')
  assert.deepEqual(own.map((r) => r.track.title), ['So What', 'Blue in Green'])
  assert.ok(rel.length >= 1 && rel[0].relatedTo === 'Miles Davis' && rel[0].via === 'related')
  assert.ok(rel.every((r) => r.track.artist !== 'Some Cover Band'))
  assert.ok(!calls.some(([q]) => q === 'Miles Davis' && calls.filter(([x]) => x === q).length > 1))
})

test('scoreOnlineTrack: свой артист весит больше похожего', () => {
  const seed = { kind: 'artist', value: 'Miles Davis', weight: 3 }
  const own = scoreOnlineTrack({ via: 'artist', position: 0 }, seed)
  const rel = scoreOnlineTrack({ via: 'related', position: 0, relatedRank: 0 }, seed)
  assert.ok(own > rel)
  assert.ok(own > 0 && rel > 0)
})

test('selectOnline: сортировка, свежие повторы, один трек на артиста и без новогодних синглов', () => {
  const now = 1_800_000_000_000
  const pool = [
    { ...onlineWaveItem({ track: track(1, 'A', 'One'), via: 'artist', position: 0 }, { value: 'A', weight: 3 }, 3) },
    { ...onlineWaveItem({ track: track(5, 'A', 'Santa Claus Is Coming to Town'), via: 'artist', position: 0 }, { value: 'A', weight: 3 }, 5) },
    { ...onlineWaveItem({ track: track(2, 'B', 'Two'), via: 'artist', position: 0 }, { value: 'B', weight: 2 }, 2) },
    { ...onlineWaveItem({ track: track(3, 'C', 'Three'), via: 'artist', position: 0 }, { value: 'C', weight: 1 }, 1) },
    { ...onlineWaveItem({ track: track(4, 'C', 'Four'), via: 'artist', position: 1 }, { value: 'C', weight: 1 }, 0.9) },
  ]
  const events = [
    { type: 'start', artist: 'A', title: 'One', ts: now - 1000 },
    { type: 'start', artist: 'B', title: 'Two', ts: now - 20 * 86400000 },
  ]
  const picked = selectOnline(pool, { limit: 10, events, now })
  assert.deepEqual(picked.map((x) => x.title), ['Two', 'Three'])
  assert.equal(new Set(picked.map((x) => x.artist)).size, picked.length)
  assert.ok(isHolidayTitle('Sleigh Ride'))
  assert.equal(isHolidayTitle('So What'), false)
  assert.ok(isHolidayTitle('С Новым годом, Москва'))
})

test('blendOnlineIntoWave: первые три не трогает, хвост перемешивает, дублей нет', () => {
  const head = Array.from({ length: 20 }, (_, i) => ({ id: 'cat:' + i, artist: 'Artist' + i, title: 'T' + i }))
  const online = [
    { id: 'itunes:1', artist: 'Online1', title: 'O1' },
    { id: 'itunes:2', artist: 'Online2', title: 'O2' },
    { id: 'itunes:3', artist: 'Online3', title: 'O3' },
    { id: 'itunes:4', artist: 'Online4', title: 'O4' },
    { id: 'itunes:5', artist: 'Artist4', title: 'T4' }, // дубль каталога
  ]
  const { results, added } = blendOnlineIntoWave(head, online, { limit: 20, share: 0.4 })
  assert.equal(results.length, 20)
  assert.equal(added, 4)
  assert.deepEqual(results.slice(0, 3).map((r) => r.id), ['cat:0', 'cat:1', 'cat:2'])
  assert.equal(results.filter((r) => r.online || /^itunes:/.test(r.id)).length, 4)
  assert.equal(new Set(results.map((r) => r.artist + '|' + r.title)).size, 20)
  assert.ok(results.slice(3).every((r) => r.id !== 'itunes:5'))
})

test('blendOnlineIntoWave: короткая очередь добивается онлайном до limit', () => {
  const head = [{ id: 'cat:1', artist: 'A', title: 'One' }, { id: 'cat:2', artist: 'B', title: 'Two' }]
  const online = Array.from({ length: 10 }, (_, i) => ({ id: 'itunes:' + i, artist: 'O' + i, title: 'T' + i }))
  const { results, added } = blendOnlineIntoWave(head, online, { limit: 8, share: 0.45 })
  assert.equal(results.length, 8)
  assert.equal(added, 6)
  assert.deepEqual(results.slice(0, 2).map((r) => r.id), ['cat:1', 'cat:2'])
})

test('blendOnlineIntoWave: пустая очередь и пустой онлайн безопасны', () => {
  assert.deepEqual(blendOnlineIntoWave([], [], { limit: 10 }), { results: [], added: 0 })
  assert.equal(blendOnlineIntoWave([], [{ id: 'itunes:1', artist: 'A', title: 'B' }], { limit: 10 }).added, 1)
})

test('blendOnlineIntoWave: при share=1 онлайн в первых слотах, каталог только в хвосте', () => {
  const head = Array.from({ length: 6 }, (_, i) => ({ id: 'cat:' + i, artist: 'Artist' + i, title: 'T' + i }))
  const online = Array.from({ length: 3 }, (_, i) => ({ id: 'ym:' + i, artist: 'Online' + i, title: 'O' + i }))
  const { results, added } = blendOnlineIntoWave(head, online, { limit: 6, share: 1, from: 0 })
  assert.equal(added, 3)
  assert.equal(results.length, 6)
  assert.deepEqual(results.slice(0, 3).map((r) => r.id), ['ym:0', 'ym:1', 'ym:2'])
  assert.deepEqual(results.slice(3).map((r) => r.id), ['cat:3', 'cat:4', 'cat:5'])
  // Защищённый локальный слот не заменяется, но онлайн всё равно идёт в начало.
  const protectedRes = blendOnlineIntoWave(
    [{ id: 'local:1', artist: 'Me', title: 'Mine', arm: { bucket: 'local' } }, ...head],
    online, { limit: 7, share: 1, from: 0, protect: (r) => r?.arm?.bucket === 'local' },
  )
  assert.deepEqual(protectedRes.results.slice(0, 4).map((r) => r.id), ['local:1', 'ym:0', 'ym:1', 'ym:2'])
})

test('onlineSlotPositions: только хвост после первых трёх, без дублей', () => {
  const pos = onlineSlotPositions(20, 8)
  assert.equal(pos.length, 8)
  assert.ok(pos.every((p) => p >= 3 && p < 20))
  assert.equal(new Set(pos).size, pos.length)
  // Слабый вкус: онлайну можно открывать волну с нулевого слота.
  const lead = onlineSlotPositions(20, 10, 0)
  assert.equal(lead[0], 0)
  assert.ok(lead.every((p, i) => i === 0 || p > lead[i - 1]))
  assert.deepEqual(onlineSlotPositions(3, 2), [])
  assert.deepEqual(onlineSlotPositions(10, 0), [])
  assert.equal(onlineShare(true) > onlineShare(false), true)
})

test('blendOnlineIntoWave: protect сохраняет слоты сессии и исследования', () => {
  const bucketAt = (i) => (i === 11 || i === 19 ? 'session' : i === 3 || i === 7 || i === 15 ? 'explore' : 'core')
  const head = Array.from({ length: 24 }, (_, i) => ({
    id: 'cat:' + i, artist: 'Artist' + i, title: 'T' + i, arm: { bucket: bucketAt(i), clusterId: 'c1' },
  }))
  const online = Array.from({ length: 5 }, (_, i) => ({ id: 'itunes:' + i, artist: 'Online' + i, title: 'O' + i }))
  const { results, added } = blendOnlineIntoWave(head, online, {
    limit: 24, share: 0.2, from: 3, protect: (item) => item.arm && item.arm.bucket !== 'core',
  })
  assert.equal(added, 5)
  for (let i = 0; i < 24; i += 1) {
    if (bucketAt(i) !== 'core') assert.equal(results[i].id, head[i].id, `слот ${i} (${bucketAt(i)}) защищён`)
  }
  assert.equal(results.filter((r) => String(r.id).startsWith('itunes:')).length, 5)
  assert.equal(new Set(results.map((r) => r.artist + '|' + r.title)).size, 24)
})

test('yandexOnlineWaveItem: форма элемента волны и отказ на битых данных', () => {
  const row = {
    id: 'ym:139023933:36566057', artist: 'Ariis, TOKYOPHILE, MC MN', title: 'Montagem Solar Atmosfera',
    album: 'Single', cover: 'https://avatars.yandex.net/c', duration: 134, source: 'yandex',
  }
  const artistSeed = yandexOnlineWaveItem(row, { value: 'Ariis', weight: 3 }, 2.3456)
  assert.equal(artistSeed.id, 'ym:139023933:36566057')
  assert.equal(artistSeed.source, 'yandex')
  assert.equal(artistSeed.online, true)
  assert.equal(artistSeed.via, 'artist')
  assert.equal(artistSeed.reason, 'твой артист')
  assert.equal(artistSeed.cover, 'https://avatars.yandex.net/c')
  assert.equal(artistSeed.duration, 134)
  assert.equal(artistSeed.onlineScore, 2.346)
  assert.equal('preview' in artistSeed, false)
  const styleSeed = yandexOnlineWaveItem(row, { value: 'phonk', weight: 1, style: 'phonk', label: 'Фонк' }, 1)
  assert.equal(styleSeed.via, 'style')
  assert.equal(styleSeed.reason, 'стиль: Фонк')
  assert.equal(yandexOnlineWaveItem({ ...row, id: 'cat:1' }, { value: 'A' }, 1), null)
  assert.equal(yandexOnlineWaveItem({ ...row, title: '' }, { value: 'A' }, 1), null)
  assert.equal(yandexOnlineWaveItem({ ...row, artist: '' }, { value: 'A' }, 1), null)
  assert.equal(yandexOnlineWaveItem(null, { value: 'A' }, 1), null)
})

test('selectOnline: salt перемешивает выборку из пула, один и тот же salt воспроизводим', () => {
  const now = 1_800_000_000_000
  const pool = Array.from({ length: 14 }, (_, i) => {
    const n = 14 - i
    const artist = 'Artist' + i
    return yandexOnlineWaveItem({ id: 'ym:' + (1000 + i) + ':' + (2000 + i), artist, title: 'Track ' + i, duration: 180 },
      { value: artist, weight: 3 }, n / 10)
  })
  const plain = selectOnline(pool, { limit: 6, now })
  assert.deepEqual(plain.map((x) => x.id), ['ym:1000:2000', 'ym:1001:2001', 'ym:1002:2002', 'ym:1003:2003', 'ym:1004:2004', 'ym:1005:2005'])
  const zero = selectOnline(pool, { limit: 6, now, salt: 0 })
  assert.deepEqual(zero.map((x) => x.id), plain.map((x) => x.id))
  const a1 = selectOnline(pool, { limit: 6, now, salt: 11 })
  const a2 = selectOnline(pool, { limit: 6, now, salt: 11 })
  const b = selectOnline(pool, { limit: 6, now, salt: 12 })
  assert.deepEqual(a1.map((x) => x.id), a2.map((x) => x.id))
  assert.notDeepEqual(a1.map((x) => x.id), plain.map((x) => x.id))
  assert.notDeepEqual(a1.map((x) => x.id), b.map((x) => x.id))
  assert.equal(new Set(a1.map((x) => x.artist)).size, a1.length)
})

test('selectOnline: не больше двух треков на ведущего артиста (как финальный capArtists)', () => {
  const now = 1_800_000_000_000
  const pool = [
    { id: 'ym:1:1', artist: 'Shipu, CLOUD ZERO, NCTS', title: 'One', source: 'yandex', online: true, onlineScore: 3 },
    { id: 'ym:2:2', artist: 'Shipu, Aethra', title: 'Two', source: 'yandex', online: true, onlineScore: 2.9 },
    { id: 'ym:3:3', artist: 'Shipu feat. B', title: 'Three', source: 'yandex', online: true, onlineScore: 2.8 },
    { id: 'ym:4:4', artist: 'Other', title: 'Four', source: 'yandex', online: true, onlineScore: 2 },
  ]
  const picked = selectOnline(pool, { limit: 10, now })
  assert.deepEqual(picked.map((x) => x.title), ['One', 'Two', 'Four'])
})

test('yandexArtistMatches: сверяет артиста по целым словам, а не по совпадению названия', () => {
  assert.equal(yandexArtistMatches('Samik', 'Cheikh Adda, Cheikh Bachir'), false, 'Samik Ayniya в названии — не артист Samik')
  assert.equal(yandexArtistMatches('Samik', 'Илья Содеролов, Samik, Eightsight, Intuicia'), true)
  assert.equal(yandexArtistMatches('Flame Runner', 'Eocæn'), false)
  assert.equal(yandexArtistMatches('Flame Runner', 'Eru Flow Flame'), false)
  assert.equal(yandexArtistMatches('Flame Runner', 'Aries Light Runner'), false)
  assert.equal(yandexArtistMatches('Flame Runner', 'Flame Runner'), true)
  assert.equal(yandexArtistMatches('Billy Marchiafava', 'Shotgun Willy, Billy Marchiafava'), true)
  assert.equal(yandexArtistMatches('Sadfriendd', "Yb Wasg'ood, Sadfriendd, Obviousgod"), true)
  assert.equal(yandexArtistMatches('BNYX®', 'Hardrock, BNYX®, F1lthy'), true)
  assert.equal(yandexArtistMatches('', 'Anyone'), false)
})

test('buildTasteSeeds: вес составного кредита делится между соавторами, любимые не теряются', () => {
  const now = 1_800_000_000_000
  const seeds = buildTasteSeeds({
    now,
    choice: null,
    events: [
      { type: 'like', artist: 'sma$her & MXZI', title: 'A', ts: now - 1000 },
      { type: 'like', artist: 'sma$her, MC DA$ILVA', title: 'B', ts: now - 2000 },
      { type: 'like', artist: 'MUPP, SADFRIENDD & Sinizter', title: 'C', ts: now - 3000 },
      { type: 'like', artist: 'Hardx & NXZE', title: 'D', ts: now - 4000 },
    ],
  })
  const values = seeds.filter((s) => s.kind === 'artist').map((s) => s.value)
  for (const name of ['sma$her', 'MXZI', 'MC DA$ILVA', 'MUPP', 'SADFRIENDD', 'Sinizter', 'Hardx', 'NXZE']) {
    assert.ok(values.includes(name), `в затравках должен быть ${name}`)
  }
  assert.equal(values.filter((v) => v === 'sma$her').length, 1, 'sma$her не дублируется из-за двух коллабораций')
})

test('selectOnline: соавтор не чаще двух раз в волне, даже в разных коллаборациях и с разных затравок', () => {
  const now = 1_800_000_000_000
  const mk = (id, artist, title, seed, score) => ({ id, artist, title, source: 'yandex', online: true, onlineScore: score, seed })
  const pool = [
    mk('ym:1', 'Hardrock, BNYX®, F1lthy', 'WA\\VE', 'BNYX®', 3),
    mk('ym:2', 'Benji Blue Bills, BNYX®', 'Morgan', 'Benji Blue Bills', 2.9),
    mk('ym:3', 'Quavo, Yeat, BNYX®', 'New Trip', 'Quavo', 2.8),
    mk('ym:4', 'Other Artist', 'Fine', 'Other', 2.7),
  ]
  const picked = selectOnline(pool, { limit: 10, now })
  assert.deepEqual(picked.map((x) => x.id), ['ym:1', 'ym:2', 'ym:4'], 'третий трек с BNYX® в кредите отсечён')
})

test('selectOnline: круговой обход затравок — первый проход по одному треку с затравки, не больше двух с одной', () => {
  const now = 1_800_000_000_000
  const mk = (id, artist, title, seed, score) => ({ id, artist, title, source: 'yandex', online: true, onlineScore: score, seed })
  const pool = [
    mk('ym:1', 'Artist A', 'One', 'SeedS', 3),
    mk('ym:2', 'Artist B', 'Two', 'SeedS', 2.9),
    mk('ym:3', 'Artist C', 'Three', 'SeedS', 2.8),
    mk('ym:4', 'Artist D', 'Four', 'SeedT', 2.7),
  ]
  const picked = selectOnline(pool, { limit: 10, now })
  assert.deepEqual(picked.map((x) => x.id), ['ym:1', 'ym:4', 'ym:2'], 'сначала по одному с каждой затравки, потом второй с SeedS; третий с SeedS отсечён')
})

test('selectOnline: при равной оценке Яндекс идёт впереди iTunes', () => {
  const now = 1_800_000_000_000
  const it = { id: 'itunes:1', artist: 'Same Artist', title: 'It', source: 'itunes', online: true, onlineScore: 3, seed: 'A' }
  const ym = { id: 'ym:1:1', artist: 'Same Artist', title: 'Ym', source: 'yandex', online: true, onlineScore: 3, seed: 'A' }
  const picked = selectOnline([it, ym], { limit: 10, now })
  assert.deepEqual(picked.map((x) => x.title), ['Ym'])
})

test('creditArtistMatches: похожий артист обязан быть отдельным участником кредита', () => {
  assert.equal(creditArtistMatches('Pearl', 'Pearl Jam'), false, 'Pearl не должен цеплять Pearl Jam')
  assert.equal(creditArtistMatches('Slo', 'Slowdive'), false)
  assert.equal(creditArtistMatches('Pearl', 'Pearl'), true)
  assert.equal(creditArtistMatches('Slo', 'Slo & Twilight'), true)
  assert.equal(creditArtistMatches('Slo', 'Slo, Twilight & Tazzy'), true)
  assert.equal(creditArtistMatches('Billy Marchiafava', 'Shotgun Willy, Billy Marchiafava'), true)
  assert.equal(creditArtistMatches('Samik', 'Илья Содеролов, Samik, Eightsight, Intuicia'), true)
  assert.equal(creditArtistMatches('', 'Anyone'), false)
})

test('fetchArtistRadio: треки похожих артистов с чужим именем (Pearl Jam по запросу Pearl) отсекаются', async () => {
  const deps = {
    itunesSearch: async (q) => {
      if (q === 'TommyMuzzic') return []
      if (q === 'Pearl') return [
        track(1, 'Pearl Jam', 'Daughter'),
        track(2, 'Pearl', 'Real Pearl Track'),
      ]
      if (q === 'Slo') return [
        track(3, 'Slowdive', 'Alison'),
        track(4, 'Slo & Twilight', 'Smack That - Slowed'),
      ]
      return []
    },
    relatedArtists: async () => ['Pearl', 'Slo'],
  }
  const res = await fetchArtistRadio('TommyMuzzic', deps)
  const rel = res.filter((r) => r.via === 'related')
  assert.deepEqual(rel.map((r) => r.track.title).sort(), ['Real Pearl Track', 'Smack That - Slowed'])
  assert.ok(rel.every((r) => r.relatedTo === 'TommyMuzzic'))
  assert.ok(!rel.some((r) => /Pearl Jam|Slowdive/.test(r.track.artist)))
})

test('fetchArtistRadio: skipOwn не берёт своих тёзок из iTunes (Eightsight — Racks), но оставляет похожих', async () => {
  const deps = {
    itunesSearch: async (q) => {
      if (q === 'Eightsight') return [track(1, 'Eightsight', 'Racks')]
      if (q === 'Nakama') return [track(2, 'Nakama & Nxxkz', 'Скорость')]
      return []
    },
    relatedArtists: async () => ['Nakama'],
  }
  const full = await fetchArtistRadio('Eightsight', deps)
  assert.ok(full.some((r) => r.via === 'artist' && r.track.title === 'Racks'))
  const safe = await fetchArtistRadio('Eightsight', deps, { skipOwn: true })
  assert.ok(!safe.some((r) => r.via === 'artist' || r.track.title === 'Racks'))
  assert.ok(safe.some((r) => r.via === 'related' && r.track.title === 'Скорость'))
})

test('selectOnline: запасные iTunes-треки идут после яндексовских, даже если их оценка выше', () => {
  const now = 1_800_000_000_000
  const ym = { id: 'ym:1:1', artist: 'Yandex Artist', title: 'Y', source: 'yandex', online: true, onlineScore: 1.5, seed: 'A' }
  const fb = { id: 'itunes:1', artist: 'Fallback Artist', title: 'F', source: 'itunes', online: true, onlineScore: 3, seed: 'B', fallback: true }
  const onlyOne = selectOnline([fb, ym], { limit: 1, now })
  assert.deepEqual(onlyOne.map((x) => x.id), ['ym:1:1'], 'пока есть основной источник, запасной слот не занимает')
  const both = selectOnline([fb, ym], { limit: 10, now })
  assert.deepEqual(both.map((x) => x.id), ['ym:1:1', 'itunes:1'], 'запасной добирает, когда основных не хватает')
})

test('orderCatalogByReadiness: закэшированные каталожные впереди, провалившие прогрев — в конце, онлайн не трогаем', () => {
  const online = (i) => ({ id: 'ym:' + i + ':' + i, artist: 'Y' + i, title: 'T' + i, source: 'yandex', online: true })
  const cat = (i, extra = {}) => ({ id: 'cat:' + i, artist: 'C' + i, title: 'K' + i, source: 'catalog', ...extra })
  const list = [online(1), online(2), cat(1), cat(2), cat(3), online(3)]
  const levels = { 'cat:1': 2, 'cat:2': 0, 'cat:3': 1 }
  const out = orderCatalogByReadiness(list, (it) => levels[it.id])
  assert.deepEqual(out.map((x) => x.id), ['ym:1:1', 'ym:2:2', 'cat:2', 'cat:3', 'cat:1', 'ym:3:3'])
  assert.equal(out[0], list[0], 'онлайн-слоты и их порядок сохранены')
  const local = { id: 'cat:local:5', artist: 'L', title: 'Local', source: 'catalog', songId: 'song-5' }
  const withLocal = orderCatalogByReadiness([local, cat(1), cat(2)], (it) => (it.id === 'cat:2' ? 0 : 2))
  assert.equal(withLocal[0], local, 'локальный трек не считается каталожным')
})

test('spreadCatalogInWave: каталожные не идут подряд и не занимают первые два места', () => {
  const rows = []
  for (let i = 0; i < 17; i += 1) rows.push({ id: 'ym:' + i + ':' + i, artist: 'Y' + i, title: 'T' + i, source: 'yandex', online: true })
  for (let i = 0; i < 7; i += 1) rows.push({ id: 'cat:' + i, artist: 'C' + i, title: 'K' + i, source: 'catalog' })
  const out = spreadCatalogInWave(rows, { start: 2 })
  assert.equal(out.length, rows.length)
  assert.equal(new Set(out.map((x) => x.id)).size, rows.length, 'ничего не потеряно и не задвоено')
  assert.deepEqual(out.slice(0, 2).map((x) => x.id), ['ym:0:0', 'ym:1:1'], 'первые два места — онлайн')
  for (let i = 1; i < out.length; i += 1) {
    assert.ok(!(isCatalogWaveRow(out[i - 1]) && isCatalogWaveRow(out[i])), 'каталожные не соседствуют на позиции ' + i)
  }
  const cats = out.filter(isCatalogWaveRow).map((x) => x.id)
  assert.deepEqual(cats, ['cat:0', 'cat:1', 'cat:2', 'cat:3', 'cat:4', 'cat:5', 'cat:6'], 'порядок каталожных (по готовности) сохранён')
  const online = out.filter((x) => !isCatalogWaveRow(x)).map((x) => x.id)
  assert.deepEqual(online, rows.slice(0, 17).map((x) => x.id), 'порядок онлайна сохранён')
  // Граничные случаи: без каталожных и только каталожные — без изменений.
  const onlyOnline = rows.slice(0, 5)
  assert.deepEqual(spreadCatalogInWave(onlyOnline), onlyOnline)
  const onlyCats = rows.slice(17)
  assert.deepEqual(spreadCatalogInWave(onlyCats), onlyCats)
})

test('relaxCooledOnline: при нехватке свежих добирает охлаждёнными, при избытке — только свежие', () => {
  const mk = (i) => ({ id: 'ym:' + i + ':' + i, artist: 'A' + i, title: 'T' + i })
  const cooledSet = new Set(['A0', 'A1', 'A2'])
  const isCooled = (it) => cooledSet.has(it.artist)
  const few = Array.from({ length: 5 }, (_, i) => mk(i))
  const mixed = relaxCooledOnline(few, isCooled)
  assert.equal(mixed.length, 5, 'охлаждённые вернулись в пул, а не оставили волну без онлайна')
  assert.deepEqual(mixed.slice(0, 2).map((x) => x.id), ['ym:3:3', 'ym:4:4'], 'свежие идут раньше охлаждённых')
  const many = Array.from({ length: 20 }, (_, i) => mk(i))
  const onlyFresh = relaxCooledOnline(many, isCooled)
  assert.equal(onlyFresh.length, 17)
  assert.ok(onlyFresh.every((it) => !isCooled(it)), 'когда свежих достаточно, охлаждённые не нужны')
})

test('scArtistMatches: SoundCloud-трек проходит только если затравка в кредите или фичеринге', () => {
  assert.equal(scArtistMatches('TommyMuzzic', { artist: 'TommyMuzzic', title: 'Starboy (TikTok Remix)' }), true)
  assert.equal(scArtistMatches('Hardx', { artist: 'HARDX', title: 'ELECTROSOULS' }), true, 'регистр не важен')
  assert.equal(scArtistMatches('Eightsight', { artist: 'DISIK', title: 'Общий карман (feat. BORODAAA, Rellikt & Eightsight)' }), true, 'фичеринг в названии')
  assert.equal(scArtistMatches('Илья Содеролов', { artist: 'eightsight', title: 'Забытые Ключи (при Уч. Илья Содеролов)' }), true, '«при уч.» в названии')
  assert.equal(scArtistMatches('TommyMuzzic', { artist: 'nisasydi', title: 'Animals X Starboy (Slowed to Perfection)' }), false, 'чужой ремикс без затравки в кредите')
  assert.equal(scArtistMatches('TommyMuzzic', { artist: 'Someone', title: 'TommyMuzzic type beat' }), false, 'имя в названии без feat — не кредит')
  assert.equal(scArtistMatches('', { artist: 'A', title: 'B' }), false)
})

test('soundcloudOnlineWaveItem: полный трек с url, id sc:…, длительностью и seed', () => {
  const seed = { value: 'akkiemi', weight: 2, style: null }
  const it = soundcloudOnlineWaveItem({ id: 'sc:2437061700', url: 'https://soundcloud.com/akkiemi/xyz', title: 'батальон эмо (slowed)', artist: 'akkiemi', cover: 'https://i1.sndcdn.com/a.jpg', duration: 118 }, seed, 1.8)
  assert.deepEqual({ id: it.id, url: it.url, source: it.source, online: it.online, seed: it.seed, duration: it.duration, onlineScore: it.onlineScore }, {
    id: 'sc:2437061700', url: 'https://soundcloud.com/akkiemi/xyz', source: 'soundcloud', online: true, seed: 'akkiemi', duration: 118, onlineScore: 1.8,
  })
  assert.equal(it.reason, 'твой артист')
  assert.equal(soundcloudOnlineWaveItem({ id: 'sc:1', url: '' }, seed, 1), null)
  assert.equal(soundcloudOnlineWaveItem({ id: 'yt:abc', url: 'https://x' }, seed, 1), null)
})

test('interleaveOnlineSources: SoundCloud равномерно попадает в первые слоты после Яндекса', () => {
  const y = (i) => ({ id: 'ym:' + i + ':' + i, artist: 'Y' + i, title: 'T' + i, source: 'yandex' })
  const s = (i) => ({ id: 'sc:' + i, artist: 'S' + i, title: 'C' + i, source: 'soundcloud' })
  const list = [...Array.from({ length: 17 }, (_, i) => y(i)), ...Array.from({ length: 5 }, (_, i) => s(i))]
  const out = interleaveOnlineSources(list, { head: 3, target: 18 })
  assert.equal(out.length, 22, 'ничего не потеряно')
  assert.deepEqual(out.slice(0, 3).map((x) => x.source), ['yandex', 'yandex', 'yandex'], 'первые три слота — быстрый Яндекс')
  const first = out.slice(0, 18)
  assert.equal(first.filter((x) => x.source === 'soundcloud').length, 5, 'весь SoundCloud внутри первых 18 онлайн-слотов')
  assert.deepEqual(first.filter((x) => x.source === 'yandex').map((x) => x.id), list.slice(0, 13).map((x) => x.id), 'порядок Яндекса сохранён')
  assert.deepEqual(first.filter((x) => x.source === 'soundcloud').map((x) => x.id), ['sc:0', 'sc:1', 'sc:2', 'sc:3', 'sc:4'], 'порядок SoundCloud сохранён')
  assert.deepEqual(out.slice(18).map((x) => x.id), ['ym:13:13', 'ym:14:14', 'ym:15:15', 'ym:16:16'], 'лишние Яндекс-треки остались в хвосте')
  assert.deepEqual(interleaveOnlineSources(list.filter((x) => x.source === 'yandex'), { head: 3, target: 18 }).map((x) => x.id), list.slice(0, 17).map((x) => x.id), 'без SoundCloud порядок не меняется')
  // Если selectOnline поставил SoundCloud выше Яндекса, первые слоты всё равно занимает быстрый Яндекс.
  const scFirst = interleaveOnlineSources([s(0), y(1), s(1), y(2), y(3), y(4), y(5)], { head: 2, target: 6 })
  assert.deepEqual(scFirst.slice(0, 2).map((x) => x.source), ['yandex', 'yandex'])
  assert.ok(scFirst.slice(2, 6).some((x) => x.source === 'soundcloud'), 'SoundCloud остаётся внутри целей')
})

test('discovery-элементы: причина «похож на X», флаг discovery и via related у Яндекса и SoundCloud', () => {
  const seed = { value: 'Ghostface Playa', weight: 2.5, style: null, relatedTo: 'MUPP' }
  const ym = yandexOnlineWaveItem({ id: 'ym:1:2', artist: 'Ghostface Playa', title: 'Track', duration: 180 }, seed, 2.2)
  assert.equal(ym.reason, 'похож на MUPP')
  assert.equal(ym.via, 'related')
  assert.equal(ym.discovery, true)
  assert.equal(ym.relatedTo, 'MUPP')
  const sc = soundcloudOnlineWaveItem({ id: 'sc:10', url: 'https://soundcloud.com/g/p', artist: 'Ghostface Playa', title: 'Track', duration: 180 }, seed, 2.1)
  assert.equal(sc.reason, 'похож на MUPP')
  assert.equal(sc.via, 'related')
  assert.equal(sc.discovery, true)
  const normal = yandexOnlineWaveItem({ id: 'ym:1:2', artist: 'MUPP', title: 'Track', duration: 180 }, { value: 'MUPP', weight: 3 }, 2.5)
  assert.equal(normal.reason, 'твой артист')
  assert.equal(normal.discovery, undefined)
})

test('selectOnline: avoidCredits не пускает артиста из знакомых, maxPerCredit=1 даёт разных новых', () => {
  const mk = (i, artist, discovery = true) => ({
    id: (discovery ? 'sc:' : 'ym:') + i, artist, title: 'T' + i, source: discovery ? 'soundcloud' : 'yandex',
    onlineScore: 2, seed: 'seed-' + i, ...(discovery ? { discovery: true } : {}),
  })
  const known = [mk(1, 'MUPP', false), mk(2, 'Hardx', false)]
  const disc = [mk(3, 'MUPP'), mk(4, 'Ghostface Playa'), mk(5, 'Ghostface Playa, Co'), mk(6, 'KSLV Noh')]
  const picked = selectOnline(disc, { limit: 5, avoidCredits: new Set(['mupp']), maxPerCredit: 1 })
  assert.deepEqual(picked.map((x) => x.id), ['sc:4', 'sc:6'], 'MUPP исключён, повтор артиста не берётся')
  const pickedKnown = selectOnline(disc, { limit: 5, avoidCredits: new Set(['mupp']), maxPerCredit: 2 })
  assert.ok(pickedKnown.every((x) => !String(x.artist).toLowerCase().includes('mupp')), 'avoidCredits работает при любом лимите')
})

test('mergeDiscoveryIntoOnline: 6 новых из 24 после первых трёх слотов, без соседних, хвост сохранён', () => {
  const mk = (prefix, n) => Array.from({ length: n }, (_, i) => ({ id: prefix + i, artist: prefix + 'A' + i, title: 'T' + i, discovery: prefix === 'd' ? true : undefined }))
  const known = mk('k', 30)
  const disc = mk('d', 8)
  const out = mergeDiscoveryIntoOnline(known, disc.slice(0, 6), { head: 3, target: 24 })
  assert.equal(out.length, 36, 'ничего не потеряно')
  assert.deepEqual(out.slice(0, 3).map((x) => x.id), ['k0', 'k1', 'k2'], 'первые три — знакомые')
  const first = out.slice(0, 24)
  const dIn = first.filter((x) => x.discovery)
  assert.equal(dIn.length, 6, 'в первых 24 ровно квота новых (6)')
  assert.equal(new Set(dIn.map((x) => x.id)).size, 6)
  for (let i = 4; i < 24; i += 1) assert.ok(!(first[i].discovery && first[i - 1].discovery), 'новые не идут подряд')
  const ids = out.map((x) => x.id)
  assert.equal(new Set(ids).size, ids.length, 'дублей нет')
  assert.deepEqual(mergeDiscoveryIntoOnline(known, [], { head: 3, target: 24 }), known, 'без новых порядок не меняется')
  const scarce = mergeDiscoveryIntoOnline(known.slice(0, 10), disc.slice(0, 6), { head: 3, target: 24 })
  assert.equal(scarce.length, 16)
  assert.equal(scarce.filter((x) => x.discovery).length, 6)
})

test('selectOnline: maxPerSeed добирает с одной затравки больше двух треков, когда затравок мало', () => {
  const now = 1_800_000_000_000
  const mk = (i) => ({ id: 'ym:' + i, artist: 'Artist ' + i, title: 'T' + i, source: 'yandex', online: true, onlineScore: 10 - i, seed: 'SeedS' })
  const pool = [0, 1, 2, 3, 4].map(mk)
  assert.deepEqual(selectOnline(pool, { limit: 5, now }).map((x) => x.title), ['T0', 'T1'])
  assert.deepEqual(selectOnline(pool, { limit: 4, now, maxPerSeed: 4 }).map((x) => x.title), ['T0', 'T1', 'T2', 'T3'])
})

test('buildTasteSeeds: скип после заметного прослушивания не минусует, лайк перекрывает скип', () => {
  const now = 1_800_000_000_000
  const events = [
    { type: 'like', artist: 'X', title: 'Liked', ts: now - 3000, pos: 0 },
    { type: 'skip', artist: 'X', title: 'Liked', ts: now - 2000, pos: 10, dur: 120 },
    { type: 'finish', artist: 'Z', title: 'Hit', ts: now - 4000, pos: 120, dur: 120 },
  ]
  // 20 скипов Z после 30 секунд из 2 минут: «завлекла, но не удержала», не минус.
  for (let i = 0; i < 20; i += 1) events.push({ type: 'skip', artist: 'Z', title: 'Long ' + i, ts: now - 1000 - i * 10, pos: 30, dur: 120 })
  const seeds = buildTasteSeeds({ events, downloads: [], now })
  const names = seeds.map((s) => s.value)
  assert.ok(names.includes('X'), 'скип после лайка не отменяет позитив X')
  assert.ok(names.includes('Z'), 'скипы после заметного прослушивания не обнуляют позитив Z')
})
