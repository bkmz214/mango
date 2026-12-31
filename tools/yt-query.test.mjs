// Тесты каскада поисковых запросов. Реальные имена взяты из волны, на которой
// 2026-12-06 не находились 9 треков из 40.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { alternateIds, exactRelease, firstArtist, ytQueryVariants, searchCliVariants } from './yt-query.mjs'
import * as queries from './yt-query.mjs'

test('SC import retries a reset only once within the original timeout', async () => {
  let calls = 0
  const reset = Object.assign(new Error('network'), {stderr:'ConnectionResetError: [WinError 10054]'})
  const search = async (q, limit, ms) => {
    assert.equal(q,'example'); assert.equal(limit,12); assert.ok(ms > 0 && ms <= 8000)
    if (!calls++) throw reset
    return ['match']
  }
  assert.deepEqual(await queries.searchScImport(search,'example'), ['match'])
  assert.equal(calls,2)
  calls=0
  await assert.rejects(queries.searchScImport(async()=>{calls++;throw reset},'example'),/network/)
  assert.equal(calls,2)
  calls=0
  await assert.rejects(queries.searchScImport(async()=>{calls++;throw Error('timeout')},'example'),/timeout/)
  assert.equal(calls,1)
})

const duo = 'prodByLone, ANDONIS'
const song = 'Legendary Lovers x Save Me'
const match = { id: 'X_QOH0PEDF0', title: song, channel: 'prodByLone', duration: 183 }

test('ytQueryVariants: NFC в полной строке, запросе с первым артистом и названии', () => {
  assert.deepEqual(ytQueryVariants('Jose\u0301 & Nashi', 'ILUSA\u0303O'), ['José & Nashi ILUSÃO', 'José ILUSÃO', 'ILUSÃO'])
})

test('alternateIds: резерв ILUSÃO принимает разложенную Ã, но не соседние версии близкой длительности', () => {
  const best = { id: 'main', title: 'ILUSÃO (Slowed)', channel: 'nashi', duration: 79 }
  const rows = [best,
    { ...best, id: 'super', title: 'ILUSÃO (Super Slowed)', duration: 83 },
    { ...best, id: 'ultra', title: 'ILUSÃO (Ultra Slowed)', duration: 89 },
    { ...best, id: 'backup', title: 'ILUSA\u0303O (Slowed)' },
  ]
  assert.deepEqual(alternateIds(rows, best, 'Nashi', best.title), ['backup'])
})

test('резервный CLI пропускает нерелевантный ролик, ищет по первому артисту и останавливается', async () => {
  const tried = []
  const hit = await searchCliVariants(duo, song, async q => {
    tried.push(q)
    return tried.length === 1 ? [{ ...match, title: 'Review of a projector', channel: 'Unrelated' }] : [match]
  })
  assert.deepEqual(tried, [duo + ' ' + song, 'prodByLone ' + song])
  assert.equal(hit.id, match.id)
})

test('сбой одного варианта не превращается в подтверждённый промах', async () => {
  await assert.rejects(searchCliVariants(duo, song, async q => {
    if (q.includes(',')) throw new Error('ECONNRESET')
    return []
  }), /ECONNRESET/)
  assert.equal(await searchCliVariants(duo, song, async () => []), null)
})

test('CLI не запускает новые процессы после исчерпания общего бюджета', async () => {
  let now = 0
  let count = 0
  await assert.rejects(searchCliVariants(duo, song, async (_, timeout) => {
    assert.ok(timeout > 0 && timeout <= 4000)
    count++
    now += 9000
    return []
  }, () => now), /таймаут/)
  assert.equal(count, 1)
})

test('firstArtist: запятая — берём первого', () => {
  assert.equal(firstArtist('PLAYA SSK, GolzX'), 'PLAYA SSK')
})

test('firstArtist: амперсанд — берём первого', () => {
  assert.equal(firstArtist('nashi & 4GOTTXN'), 'nashi')
  assert.equal(firstArtist('Snxff & MVRLLIN'), 'Snxff')
})

test('firstArtist: три артиста через запятую', () => {
  assert.equal(firstArtist('DJ SENSX, WiNDeiL, HRXSTAL'), 'DJ SENSX')
  assert.equal(firstArtist('QMIIR, HERXHEIMER & HEXDLESS'), 'QMIIR')
})

test('firstArtist: feat./ft./x как разделитель', () => {
  assert.equal(firstArtist('fortexe & gottish'), 'fortexe')
  assert.equal(firstArtist('A feat. B'), 'A')
  assert.equal(firstArtist('A ft. B'), 'A')
  assert.equal(firstArtist('A x B'), 'A')
})

test('firstArtist: одиночный артист не трогается', () => {
  assert.equal(firstArtist('Nirvana'), 'Nirvana')
  assert.equal(firstArtist('DJ ZUP RAIii'), 'DJ ZUP RAIii')
  assert.equal(firstArtist(''), '')
})

// Полная строка точнее: на «Casiio & Sling Dilly — Ol\' Chip» она попадает в
// нужный ролик за 840 мс, а «Casiio Ol\' Chip» ловит «Casio» и даёт мусор.
// Поэтому широкие варианты идут только фолбэком.
test('варианты: точная строка первая, широкие — фолбэк', () => {
  assert.deepEqual(ytQueryVariants('PLAYA SSK, GolzX', 'exhale'), [
    'PLAYA SSK, GolzX exhale',
    'PLAYA SSK exhale',
    'exhale',
  ])
})

test('варианты: одиночный артист не дублируется', () => {
  assert.deepEqual(ytQueryVariants('Nirvana', 'Smells Like Teen Spirit'), [
    'Nirvana Smells Like Teen Spirit',
    'Smells Like Teen Spirit',
  ])
})

test('варианты: нейтральная пометка Extended Mix снимается только в запросе', () => {
  const title = 'Our Harmony (Official Harmony of Hardcore 2022 Anthem) [Extended Mix]'
  const list = ytQueryVariants('Spitnoise & Alee', title)
  assert.ok(list[0].includes('[Extended Mix]'), 'точный запрос остаётся первым')
  assert.ok(list.includes('Spitnoise & Alee Our Harmony (Official Harmony of Hardcore 2022 Anthem)'))
  assert.ok(list.includes('Spitnoise Our Harmony (Official Harmony of Hardcore 2022 Anthem)'))
})

test('варианты: без артиста остаётся один запрос', () => {
  assert.deepEqual(ytQueryVariants('', 'Зачем'), ['Зачем'])
})

test('варианты: без названия ищем по артисту', () => {
  assert.deepEqual(ytQueryVariants('Natsajk', ''), ['Natsajk'])
})

test('варианты: пустые входы не дают пустых строк', () => {
  assert.deepEqual(ytQueryVariants('   ', '  '), [])
})

test('варианты: не больше трёх попыток', () => {
  assert.ok(ytQueryVariants('A, B & C', 't').length <= 3)
})

test('варианты: одиночный артист не даёт лишнего широкого варианта', () => {
  // firstArtist == artist, поэтому второй вариант — только название.
  assert.equal(ytQueryVariants('Nirvana', 'Numb').length, 2)
})

const sarra = { id: 'bPAaUOanca0', title: 'SARRA', channel: 'nashi', duration: 110 }
const fast = { ...sarra, id: 'eaOfoKpc13g', title: 'SARRA (sped up)', duration: 99 }

test('alternateIds: близкая длительность не делает sped up резервом оригинала', () => {
  const backup = { ...sarra, id: 'backup', title: 'SARRA (Official Audio)', duration: 109 }
  assert.deepEqual(alternateIds([sarra, fast, backup], sarra, 'Nashi', 'SARRA'), [backup.id])
})

test('CLI продолжает поиск после sped up и не подмешивает slowed в запасные', async () => {
  const slow = { ...sarra, id: 'slow', title: 'SARRA - Slowed', duration: 119 }
  const hit = await searchCliVariants('Nashi', 'SARRA', async q => q === 'SARRA' ? [sarra, slow] : [fast])
  assert.deepEqual(hit, { ...sarra, alt: [] })
})

test('exactRelease: находит точный релиз при диакритике и дублях артистов в Яндексе', () => {
  const dance = { id: 'ym:123755118:30235077', title: 'DANCE OF PARADISE', artist: 'NUEKI, TOLCHONOV, MC Stér', duration: 121 }
  const luna = { id: 'ym:139967258:36969758', title: 'NA LUNA', artist: 'nightfxrce, DVSPAIR, NIGHTFXRCE', duration: 104 }
  assert.equal(exactRelease([dance], 'NUEKI, TOLCHONOV & Mc Ster', 'DANCE OF PARADISE'), dance)
  assert.equal(exactRelease([luna], 'nightfxrce, dvspair', 'NA LUNA'), luna)
  // Обратный порядок артистов не выдаём за точное совпадение состава.
  const wrong = { id: 'ym:1:2', title: 'NA LUNA', artist: 'dvspair, nightfxrce', duration: 104 }
  assert.equal(exactRelease([wrong], 'nightfxrce, dvspair', 'NA LUNA'), undefined)
  // Как и раньше, «fortexe & gottish» не матчится на одного «fortexe» или чужой дуэт.
  assert.equal(exactRelease([{ ...luna, artist: 'nightfxrce' }], 'nightfxrce, dvspair', 'NA LUNA'), undefined)
})

test('ymAudioMatch: masked title requires matching credits and a unique track ID', () => {
  const match = (rows, duration) => queries.ymAudioMatch(rows, 'madk1d', 'так похуй', duration)
  const row = { id: 'ym:137300017:35861245', artist: 'madk1d', title: 'так по***', duration: 108 }
  assert.equal(match([row], 108), row)
  assert.equal(match([{ ...row, artist: 'someone else' }]), undefined)
  assert.equal(match([{ ...row, title: 'так по*** (Remix)' }]), undefined)
  assert.equal(match([{ ...row, title: 'так по*** (Original Mix)' }]), undefined)
  assert.equal(match([row], 140), undefined)
  assert.equal(match([row, { ...row, id: 'ym:137300018:35861245' }]), undefined)
  assert.equal(match([row, { ...row, id: 'ym:137300017:40000000' }]), row)
  const exact = { ...row, title: 'так похуй', id: 'ym:137300019:35861245' }
  assert.equal(match([row, exact]), exact)
})
test('catalog duration rejects a same-title Yandex recording of a different length', () => {
  const wrong = { id: 'ym:1:1', artist: 'Fixture', title: 'Song', duration: 240 }
  const right = { ...wrong, id: 'ym:2:1', duration: 180 }
  assert.equal(queries.ymAudioMatch([wrong], 'Fixture', 'Song', 180), undefined)
  assert.equal(queries.ymAudioMatch([wrong, right], 'Fixture', 'Song', 180), right)
  const competing = { ...right, id: 'ym:3:1', duration: 181 }
  assert.equal(queries.ymAudioMatch([right, competing], 'Fixture', 'Song', 180), undefined)
  assert.equal(queries.ymAudioMatch([competing, right], 'Fixture', 'Song', 180), undefined)
  assert.equal(queries.ymAudioMatch([right, { ...right, id: 'ym:2:9' }], 'Fixture', 'Song', 180), right)
})

test('ymAudioMatch reconciles a guest billed in the title and in provider credits', () => {
  const artist = 'Band, Producer & Duo'
  const title = 'Demo (feat. Riko Blaze)'
  const row = { id: 'ym:4:1', artist: 'Band, Producer, Duo, Ricko Blaze', title, duration: 208 }
  const match = (rows, duration) => queries.ymAudioMatch(rows, artist, title, duration)
  assert.equal(match([row], 208.012), row)
  const exactGuest = { ...row, artist: 'Band, Producer, Duo, Riko Blaze' }
  assert.equal(match([exactGuest], 208), exactGuest)
  assert.equal(match([row, { ...row, id: 'ym:4:2' }], 208), row)
  assert.equal(match([row, { ...row, id: 'ym:5:1' }], 208), undefined)
  assert.equal(match([row, { ...row, id: 'ym:6:1', artist }], 208), undefined)
  assert.equal(match([row, { ...row, id: 'ym:5:1' }, { ...row, id: 'ym:6:1', artist, title: title + ' (Original Mix)' }], 208), undefined)
  assert.equal(match([row]), undefined)
  assert.equal(match([row], 222), undefined)
  assert.equal(match([{ ...row, title: 'Demo (Slowed) (feat. Riko Blaze)' }], 208), undefined)
  assert.equal(match([{ ...row, artist: 'Band, Producer, Duo, Riko Night' }], 208), undefined)
  assert.equal(match([{ ...row, artist: 'Producer, Band, Duo, Ricko Blaze' }], 208), undefined)
  assert.equal(match([{ ...row, artist: 'Band, Duo, Ricko Blaze' }], 208), undefined)
  assert.equal(match([{ ...row, artist: 'Band, Producer, Duo, Ricko Blaze, Extra' }], 208), undefined)
})

test('ymAudioMatch: без длительности принимает тот же дуэт в другом порядке', () => {
  const row = { id: 'ym:105785099:22955548', artist: 'MUPP, Sadfriendd', title: '6feet!', duration: 134 }
  assert.equal(queries.ymAudioMatch([row], 'SADFRIENDD & MUPP', '6feet!'), row)
  assert.equal(queries.ymAudioMatch([row], 'SADFRIENDD & MUPP', '6feet!', 134), undefined)
  assert.equal(queries.ymAudioMatch([row], 'Other & MUPP', '6feet!'), undefined)
})

test('ymAudioMatch: несколько изданий с тем же первым артистом — первое по релевантности', () => {
  const mn = { id: 'ym:139023933:36566057', artist: 'Ariis, TOKYOPHILE, MC MN', title: 'Montagem Solar Atmosfera', duration: 134 }
  const pogba = { id: 'ym:138785576:36467198', artist: 'Ariis, TOKYOPHILE, MC POGBA', title: 'Montagem Solar Atmosfera', duration: 134 }
  assert.equal(queries.ymAudioMatch([mn, pogba], 'ARIIS', 'Montagem Solar Atmosfera'), mn)
  assert.equal(queries.ymAudioMatch([{ ...mn, artist: 'Other, Ariis' }], 'ARIIS', 'Montagem Solar Atmosfera'), undefined)
})

test('ymAudioMatch: пунктуация, разделители и гость в названии', () => {
  const sm = { id: 'ym:152438878:42548890', artist: 'HussinBeats, prodArvee', title: 'S&M - HARDTEKK', duration: 144 }
  assert.equal(queries.ymAudioMatch([sm], 'HUSSINBEATS & prodArvee', 'S&M (HARDTEKK)'), sm)
  const afro = { id: 'ym:63544345:10642831', artist: 'Afrojack, Fedde Le Grand, MC Ambush', title: '1234 (Extended Mix; feat. MC Ambush)', duration: 212 }
  assert.equal(queries.ymAudioMatch([afro], 'AFROJACK & Fedde Le Grand', '1234 (feat. MC Ambush) [Extended Mix]'), afro)
  const slowed = { ...sm, id: 'ym:152438881:42548890', title: 'S&M - HARDTEKK SLOWED', duration: 160 }
  assert.equal(queries.ymAudioMatch([slowed], 'HUSSINBEATS & prodArvee', 'S&M (HARDTEKK)'), undefined)
  const hardstyle = { id: 'ym:154264654:43315909', artist: 'GoldZoro', title: 'Say My Name (Hardstyle)', duration: 122 }
  assert.equal(queries.ymAudioMatch([hardstyle], 'GoldZoro', 'Say My Name'), undefined)
})
