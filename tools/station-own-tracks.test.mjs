import test from 'node:test'
import assert from 'node:assert/strict'
import {
  isMixOrOutlier, slowedTitle, speededTitle, userTrackScore, pickOwnTracks, blendStationTracks, baseSongKey,
} from './station-selection.mjs'
import { ymAudioMatch } from './yt-query.mjs'

test('isMixOrOutlier режет 45-минутные миксы и марафоны, но пускает песни и неизвестную длину', () => {
  assert.equal(isMixOrOutlier({ title: 'Workout', duration: 45 * 60 + 54 }), true)
  assert.equal(isMixOrOutlier({ title: 'Minimal Techno - Dark Shark (Mixed by RTTWLR)', duration: 0 }), true)
  assert.equal(isMixOrOutlier({ title: 'Minimal Techno - Dark Shark (Mixed by RTTWLR)', duration: 300 }), false)
  assert.equal(isMixOrOutlier({ title: 'Cardio session', album: 'Running (60 Minutes Mix)' }), true)
  assert.equal(isMixOrOutlier({ title: 'DJ set in Berghain', duration: 5400 }), true)
  assert.equal(isMixOrOutlier({ title: 'Outro skit', duration: 22 }), true)
  assert.equal(isMixOrOutlier({ title: 'My Song', duration: undefined }), false)
  assert.equal(isMixOrOutlier({ title: 'My Song', duration: 0 }), false)
  assert.equal(isMixOrOutlier({ title: 'Our Power (Original Mix)', duration: 314 }), false)
  assert.equal(isMixOrOutlier({ title: '45 minutes to love', duration: 210 }), false)
})

test('slowedTitle отсекает только замедленные версии, а не sped up или обычную фонк-песню', () => {
  assert.equal(slowedTitle('BRAZILIAN DANÇA PHONK'), false)
  assert.equal(slowedTitle('MONTAGEM ESTRELA (SLOWED)'), true)
  assert.equal(slowedTitle('VEM VEM - Super Slowed'), true)
  assert.equal(slowedTitle('Sped Up X Hardtekk'), false)
})

test('Фонк и хардстайл пользователя идут в «Для тренировки», slowed и чилл — нет', () => {
  const workout = { id: 'activity:Для тренировки', kind: 'activity', name: 'Для тренировки' }
  const phonk = { artist: '6YNTHMANE, RXDXVIL', title: 'BRAZILIAN DANÇA PHONK', duration: 118 }
  const hard = { artist: 'GoldZoro', title: 'BLOW HARDSTYLE', duration: 183 }
  const hardtekk = { artist: 'Virtuals, HXTekks', title: 'Monster - Hardtekk', duration: 134 }
  const slowed = { artist: 'A', title: 'BRAZILIAN DANÇA PHONK (Slowed)', duration: 130 }
  const chill = { artist: 'A', title: 'lofi sleep rain', duration: 120 }
  assert.ok(userTrackScore(workout, phonk, 0) > 0)
  assert.ok(userTrackScore(workout, phonk, 128) > 0)
  assert.ok(userTrackScore(workout, hard, 150) > userTrackScore(workout, phonk, 150))
  assert.ok(userTrackScore(workout, hardtekk, 160) > 0)
  assert.equal(userTrackScore(workout, slowed, 110), 0)
  assert.equal(userTrackScore(workout, chill, 120), 0)
  assert.equal(userTrackScore(workout, phonk, 72), 0) // медленный темп — не для тренировки
  assert.ok(userTrackScore({ id: 'activity:Вечеринка', name: 'Вечеринка', kind: 'activity' }, phonk) > 0)
  // Жанровая станция берёт своё только с жанром каталога
  assert.ok(userTrackScore({ id: 'genre:Hardcore', name: 'Hardcore', kind: 'genre' }, { artist: 'A', title: 'Song', genre: 'Hardcore', duration: 200 }) > 0)
  assert.equal(userTrackScore({ id: 'genre:Hardcore', name: 'Hardcore', kind: 'genre' }, { artist: 'A', title: 'techno party', duration: 200 }), 0)
})

test('pickOwnTracks не возвращает две версии одной песни и уважает исключения', () => {
  const meta = { id: 'activity:Для тренировки', kind: 'activity', name: 'Для тренировки' }
  const rows = [
    { id: 'ym:1', artist: 'DJ A', title: 'Track One Hardtekk', duration: 120 },
    { id: 'ym:2', artist: 'DJ A', title: 'Track One Hardtekk (Original Mix)', duration: 122 },
    { id: 'ym:3', artist: 'DJ B', title: 'Track Two Phonk', duration: 110 },
  ]
  const got = pickOwnTracks(meta, rows, { excluded: new Set(['dj b|track two phonk']), shuffle: false })
  assert.equal(got.length, 1)
  assert.equal(got[0].id, 'ym:1')
  assert.notEqual(baseSongKey('DJ A', 'Track One'), '')
})

test('blendStationTracks кладёт ~55% своих, первый — свой, без дублей с каталогом', () => {
  const own = Array.from({ length: 20 }, (_, i) => ({ id: 'ym:' + i, artist: 'Own' + i, title: 'Hit ' + i }))
  const cat = [{ id: 'cat:99', artist: 'Own0', title: 'Hit 0' }, ...Array.from({ length: 20 }, (_, i) => ({ id: 'cat:' + i, artist: 'Cat' + i, title: 'Other ' + i }))]
  const out = blendStationTracks(own, cat, 20, 0.55)
  assert.equal(out.length, 20)
  assert.equal(out[0].id.startsWith('ym:'), true)
  const ownCount = out.filter(t => t.id.startsWith('ym:')).length
  assert.ok(ownCount >= 11, `своих должно быть около 11–12, получили ${ownCount}`)
  assert.ok(!out.some(t => t.id === 'cat:99'), 'трек, уже взятый из своих, не дублируется каталогом')
  // Если своих нет — остаётся каталог
  assert.equal(blendStationTracks([], cat, 10).length, 10)
})

test('ymAudioMatch снимает (Original Mix), но не подменяет версию Sped Up/Slowed/Remix', () => {
  const orig = { id: 'ym:56869869:8463729', artist: 'PARTYRAISER, Darkcontroller', title: 'Our Power (Original Mix)', duration: 314 }
  assert.equal(ymAudioMatch([orig], 'Partyraiser, darkcontroller', 'Our Power'), orig)
  assert.equal(ymAudioMatch([orig], 'Other Artist', 'Our Power'), undefined)
  assert.equal(ymAudioMatch([orig], 'Partyraiser', 'Our Power'), orig)
  const sped = { id: 'ym:1:2', artist: 'PARTYRAISER, Darkcontroller', title: 'Our Power (Sped Up)', duration: 250 }
  assert.equal(ymAudioMatch([sped], 'Partyraiser, darkcontroller', 'Our Power'), undefined)
  const remix = { id: 'ym:1:3', artist: 'PARTYRAISER, Darkcontroller', title: 'Our Power (Hardbouncer Remix)', duration: 310 }
  assert.equal(ymAudioMatch([remix], 'Partyraiser, darkcontroller', 'Our Power'), undefined)
  const soloSped = { id: 'ym:2:2', artist: 'Nightcore Girl', title: 'Coqueta (Sped Up)', duration: 180 }
  assert.equal(ymAudioMatch([soloSped], 'Nightcore Girl', 'Coqueta'), undefined)
})

test('speeded (Sped Up / Speed Up / Nightcore) не попадает в тренировку и пробежку', () => {
  const workout = { id: 'activity:Для тренировки', kind: 'activity', name: 'Для тренировки' }
  const run = { id: 'activity:Пробежка', kind: 'activity', name: 'Пробежка' }
  assert.equal(speededTitle('Automotivo Bibi Fogosa (Speed Up)'), true)
  assert.equal(speededTitle('Jealous Phonk - Sped Up'), true)
  assert.equal(speededTitle('Montagem Original'), false)
  assert.equal(userTrackScore(workout, { artist: 'A', title: 'Phonk Beast (Speed Up)', duration: 120 }, 130), 0)
  assert.equal(userTrackScore(run, { artist: 'A', title: 'Phonk Beast (Sped Up)', duration: 120 }, 130), 0)
  assert.equal(userTrackScore(workout, { artist: 'A', title: 'Cool for the Summer hardstyle slow', duration: 205 }, 150), 0)
})

test('baseSongKey различает разных DJ, но схлопывает версии одного автора; кавер не дублирует оригинал в порции', () => {
  assert.notEqual(baseSongKey('DJ DUDAH', 'Montagem A'), baseSongKey('DJ SENSX', 'Montagem A'))
  const meta = { id: 'activity:Пробежка', kind: 'activity', name: 'Пробежка' }
  const got = pickOwnTracks(meta, [
    { id: 'ym:1', artist: 'Bibi Babydoll', title: 'Automotivo Bibi Fogosa', duration: 100 },
    { id: 'ym:2', artist: 'Madori', title: 'AUTOMOTIVO BIBI FOGOSA (Cover)', duration: 101 },
    { id: 'ym:3', artist: 'DJ DUDAH', title: 'Montagem X', duration: 110 },
    { id: 'ym:4', artist: 'DJ SENSX', title: 'Montagem X', duration: 112 },
  ], { shuffle: false, limit: 10 })
  assert.equal(got.filter((t) => /bibi fogosa/i.test(t.title)).length, 1)
  // Одинаковое «голое» название Montagem X у разных DJ тоже ставится один раз за порцию.
  assert.equal(got.length, 2)
})

test('жанровые/mood станции берут своё, slowed ограничен по доле и никогда не идёт первым', () => {
  const dance = { id: 'genre:Dance', kind: 'genre', name: 'Dance', genres: ['Dance'] }
  const moodRap = { id: 'mood:1', kind: 'mood', name: 'Hip-Hop/Rap' }
  const party = { id: 'activity:Вечеринка', kind: 'activity', name: 'Вечеринка' }
  const heavy = { id: 'activity:Тяжёлое', kind: 'activity', name: 'Тяжёлое' }

  assert.ok(userTrackScore(moodRap, { artist: 'Rap Guy', title: 'Street Story', genre: 'hip-hop/rap', duration: 180 }) > 0)
  const rapTrack = { artist: 'MC One', title: 'Hip Hop Street Rap', duration: 180 }
  assert.ok(userTrackScore(moodRap, rapTrack) > 0)
  assert.ok(userTrackScore({ id: 'mood:2', kind: 'mood', name: 'Electronic' }, { artist: 'Z', title: 'Synth Hardtekk', duration: 140 }) > 0)

  // На вечеринке хардстайл любимца идёт выше бразильского фонка.
  const hs = { artist: 'X', title: 'LOUD HARDSTYLE', duration: 150 }
  const ph = { artist: 'Y', title: 'MONTAGEM AUTOMOTIVO', duration: 120 }
  assert.ok(userTrackScore(party, hs) > userTrackScore(party, ph))
  // В тяжёлой станции владельца его хардтекк тоже проходит.
  assert.ok(userTrackScore(heavy, { artist: 'Z', title: 'Dark Hardtekk', duration: 145 }) > 0)

  // Жанровая Dance: 30 slowed-фонка и 8 обычных электронных — в выборке нет первым slowed и доля slowed небольшая.
  const pool = [
    ...Array.from({ length: 30 }, (_, i) => ({ id: 's' + i, artist: 'S' + i, title: 'Automotivo Phonk (Slowed)', duration: 120 })),
    ...Array.from({ length: 8 }, (_, i) => ({ id: 'n' + i, artist: 'N' + i, title: 'Club Beat ' + i, genre: 'Dance', duration: 180 })),
  ]
  const got = pickOwnTracks(dance, pool, { shuffle: false, limit: 12 })
  assert.ok(got.length >= 8)
  assert.equal(slowedTitle(got[0].title), false, 'первый трек не slowed')
  const slowCount = got.filter((t) => slowedTitle(t.title)).length
  assert.ok(slowCount <= 3, `slowed в жанровой порции ограничен (получили ${slowCount} из ${got.length})`)
})
