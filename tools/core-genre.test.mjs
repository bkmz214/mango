// Тесты квоты ядра жанров в rankCatalog.
//
// Зачем отдельный файл. Механизм новый и неочевидный: он делает ДВА прохода
// по тому же фильтру и сливает результаты. Ошибка в нём не падает — она
// тихо отдаёт станцию одному жанру, ровно как было до правки.
//
// Замер, из-за которого это появилось (2026-12-11): в «Для тренировки»
// Dance занимал 70 % выдачи, Hardcore — 13 из 60 при 152 доступных, Techno —
// ни одного. Добавка к оценке это не лечила: 0.06 давала 27 % ядра, 0.12 —
// 42 %, дальше насыщение. Квота дала 40 % сразу.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openCatalog, upsertTrack, setVector } from './catalog.mjs'
import { rankCatalog, CORE_GENRE_SHARE } from './wave-catalog.mjs'
import { waveKeyOf } from './wave-exclude.mjs'

/**
 * Каталог, где большой жанр не только многочисленнее, но и релевантнее —
 * как в жизни. 90 треков Dance ближе к профилю, 10 Hardcore дальше.
 *
 * Без этого различие не проверить: при одинаковых векторах порядок решает
 * индекс, и маленький жанр случайно оказывается сверху. Замер 2026-12-11
 * показал обратное: косинус у Dance систематически выше, поэтому без квоты
 * Hardcore вытеснялся, а не наоборот.
 */
function makeLopsided(n = 100, coreCount = 10) {
  const dir = mkdtempSync(join(tmpdir(), 'core-genre-'))
  const db = openCatalog(join(dir, 'catalog.db'))
  const ids = { core: [], filler: [] }
  for (let i = 0; i < n; i += 1) {
    const isCore = i < coreCount
    const { id } = upsertTrack(db, {
      deezer_id: 'it:' + i,
      artist: 'Artist ' + i,
      title: 'Track ' + i,
      genre: isCore ? 'Hardcore' : 'Dance',
      popularity: i,
    })
    const v = new Float32Array(8)
    for (let k = 0; k < 8; k += 1) {
      // Добивка почти совпадает с профилем, ядро — заметно дальше.
      v[k] = isCore ? Math.cos((k + 1) * 1.4) : Math.cos((k + 1) * 0.5)
    }
    setVector(db, id, v)
    if (isCore) ids.core.push(id)
    else ids.filler.push(id)
  }
  return { db, dir, ids }
}

const PROFILE = (() => {
  const v = new Float32Array(8)
  for (let k = 0; k < 8; k += 1) v[k] = Math.cos((k + 1) * 0.5)
  return v
})()

test('CORE_GENRE_SHARE: доля ядра в разумных пределах', () => {
  // Меньше 0.2 — ядро не видно, приоритет бесполезен.
  // Больше 0.7 — станция перестаёт быть станцией и становится одним жанром.
  assert.ok(CORE_GENRE_SHARE >= 0.2, 'ядро тонет в добивке')
  assert.ok(CORE_GENRE_SHARE <= 0.7, 'ядро съедает станцию целиком')
})

test('coreGenres: ядро получает свою квоту, а не тонет в большом жанре', () => {
  const { db, dir, ids } = makeLopsided(100, 10)
  try {
    const res = rankCatalog(db, {
      profile: PROFILE, limit: 20, novelty: 0, perArtist: 99,
      genres: ['Dance', 'Hardcore'], coreGenres: ['Hardcore'],
    })
    assert.equal(res.length, 20, 'выдача не должна укорачиваться')
    const coreHit = res.filter((r) => ids.core.includes(r.id)).length
    const want = Math.round(20 * CORE_GENRE_SHARE)
    // Квота — нижняя граница, а не потолок: если ядро и так релевантно,
    // его может оказаться больше. Меньше квоты — вот это ошибка.
    assert.ok(coreHit >= want, `ядро обязано занять хотя бы ${want} мест из 20, заняло ${coreHit}`)
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }) }
})

test('coreGenres: исключения не теряются в рекурсии ядра и добивки', () => {
  const { db, dir } = makeLopsided(100, 10)
  try {
    const excluded = new Set([waveKeyOf('Artist 0', 'Track 0'), waveKeyOf('Artist 1', 'Track 1')])
    const res = rankCatalog(db, {
      profile: PROFILE, limit: 20, novelty: 0, perArtist: 99,
      genres: ['Dance', 'Hardcore'], coreGenres: ['Hardcore'], excluded,
    })
    assert.equal(res.length, 20)
    assert.ok(res.every((r) => !excluded.has(waveKeyOf(r.artist, r.title))), 'исключённые треки вернулись через ветку ядра')
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }) }
})

test('coreGenres: без ядра большой жанр вытесняет маленький (старое поведение)', () => {
  // Тест фиксирует именно то, что было дырой: релевантная добивка занимает
  // всю выдачу, и маленький жанр в неё не попадает вовсе.
  const { db, dir, ids } = makeLopsided(100, 10)
  try {
    const res = rankCatalog(db, {
      profile: PROFILE, limit: 20, novelty: 0, perArtist: 99,
      genres: ['Dance', 'Hardcore'],
    })
    const coreHit = res.filter((r) => ids.core.includes(r.id)).length
    assert.equal(coreHit, 0, `без ядра маленький жанр должен вытесняться, а занял ${coreHit}`)
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }) }
})

test('coreGenres: пустой или отсутствующий список ничего не меняет', () => {
  const { db, dir } = makeLopsided(100, 10)
  try {
    const a = rankCatalog(db, { profile: PROFILE, limit: 20, novelty: 0, perArtist: 99, genres: ['Dance', 'Hardcore'] })
    const b = rankCatalog(db, { profile: PROFILE, limit: 20, novelty: 0, perArtist: 99, genres: ['Dance', 'Hardcore'], coreGenres: [] })
    const c = rankCatalog(db, { profile: PROFILE, limit: 20, novelty: 0, perArtist: 99, genres: ['Dance', 'Hardcore'], coreGenres: null })
    assert.deepEqual(a.map((r) => r.id), b.map((r) => r.id))
    assert.deepEqual(a.map((r) => r.id), c.map((r) => r.id))
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }) }
})

test('coreGenres: ядро вне пула не опустошает станцию', () => {
  // Ядро задано мимо жанров станции — не гадаем, работаем как без ядра.
  const { db, dir } = makeLopsided(100, 10)
  try {
    const res = rankCatalog(db, {
      profile: PROFILE, limit: 20, novelty: 0, perArtist: 99,
      genres: ['Dance'], coreGenres: ['Hardcore'],
    })
    assert.equal(res.length, 20, 'выдача обязана остаться полной')
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }) }
})

test('coreGenres: ядро меньше квоты — остаток добирается добивкой', () => {
  // 3 трека ядра при квоте 8: станция не должна опустеть до трёх треков.
  const { db, dir, ids } = makeLopsided(100, 3)
  try {
    const res = rankCatalog(db, {
      profile: PROFILE, limit: 20, novelty: 0, perArtist: 99,
      genres: ['Dance', 'Hardcore'], coreGenres: ['Hardcore'],
    })
    assert.equal(res.length, 20, 'недостача ядра добирается добивкой')
    const coreHit = res.filter((r) => ids.core.includes(r.id)).length
    assert.equal(coreHit, 3, 'все три трека ядра обязаны попасть')
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }) }
})

test('coreGenres: дублей в выдаче нет', () => {
  // Два прохода по тому же фильтру легко дают один трек дважды.
  const { db, dir } = makeLopsided(100, 10)
  try {
    const res = rankCatalog(db, {
      profile: PROFILE, limit: 30, novelty: 0, perArtist: 99,
      genres: ['Dance', 'Hardcore'], coreGenres: ['Hardcore'],
    })
    const ids = res.map((r) => r.id)
    assert.equal(new Set(ids).size, ids.length, 'в выдаче повторы')
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }) }
})

test('coreGenres: фильтр темпа действует и на ядро, и на добивку', () => {
  // Ядро не должно быть лазейкой в обход темпа: иначе «Для тренировки»
  // вернёт спокойный хардкор через квоту.
  const { db, dir, ids } = makeLopsided(100, 10)
  try {
    const tempo = new Map()
    tempo.target = 150
    for (const id of ids.core) tempo.set(id, 60)      // ядро спокойное
    for (const id of ids.filler) tempo.set(id, 150)   // добивка в цели
    const res = rankCatalog(db, {
      profile: PROFILE, limit: 20, novelty: 0, perArtist: 99,
      genres: ['Dance', 'Hardcore'], coreGenres: ['Hardcore'],
      tempoMults: tempo, tempoRange: 35, tempoMinBpm: 110,
    })
    const coreHit = res.filter((r) => ids.core.includes(r.id)).length
    assert.equal(coreHit, 0, 'спокойное ядро не должно проходить через квоту')
    assert.equal(res.length, 20, 'выдача не должна опустеть')
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }) }
})
