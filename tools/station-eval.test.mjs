// Тесты стенда станций и темовой полосы.
//
// Стенд существует, чтобы правка станции имела число. Поэтому тесты бьют не
// по «функция не падает», а по трём вещам, которые уже ломались:
//   1. судья темпа обязан считать окно САМ, без октавного свёртывания —
//      иначе он повторяет ошибку фильтра и «подтверждает» её;
//   2. спокойный трек, прошедший удвоением, обязан считаться утечкой, а не
//      попаданием (это и есть «в тренировке попадалась спокойная»);
//   3. станции не должны быть копией друг друга — пересечение меряется.
import test from 'node:test'
import assert from 'node:assert/strict'

import { judgeTempo, jaccard, bpmOf, readTempo, LIMITS } from './station-eval.mjs'
import { ACTIVITIES, tempoBand } from './stations-spec.mjs'

const band150 = tempoBand({ tempo: 150 })
const band128 = tempoBand({ tempo: 128 })

test('tempoBand: полоса считается от цели, а не берётся константой', () => {
  assert.equal(band150.target, 150)
  assert.equal(band150.minBpm, 110)
  assert.equal(band128.target, 128)
  assert.equal(band128.minBpm, 93)
})

test('tempoBand: у станции без темпа полосы нет', () => {
  assert.equal(tempoBand({ name: 'Для сна' }), null)
  assert.equal(tempoBand({ tempo: 0 }), null)
  assert.equal(tempoBand(null), null)
})

test('judgeTempo: быстрый трек в цели — попадание', () => {
  assert.equal(judgeTempo(150, band150), 'ok')
  assert.equal(judgeTempo(145, band150), 'ok')
  assert.equal(judgeTempo(175, band150), 'ok')
})

test('judgeTempo: 60 BPM при цели 150 — утечка через удвоение, а не попадание', () => {
  // 60 × 2 = 120, |120 − 150| = 30 ≤ 35. Формально в окне, фактически спокойный.
  assert.equal(judgeTempo(60, band150), 'calm')
  assert.equal(judgeTempo(75, band150), 'calm')
  assert.equal(judgeTempo(85, band150), 'calm')
})

test('judgeTempo: ниже нижней границы полосы — всегда утечка, каким бы ни было удвоение', () => {
  for (const bpm of [57.5, 60, 65, 70, 80, 90, 92]) {
    assert.equal(judgeTempo(bpm, band150), 'calm', `${bpm} BPM обязан считаться спокойным`)
  }
})

test('judgeTempo: слишком медленный и слишком быстрый — вне окна', () => {
  assert.equal(judgeTempo(45, band150), 'out')
  assert.equal(judgeTempo(210, band150), 'out')
})

test('judgeTempo: без замера темпа — unknown, а не попадание', () => {
  assert.equal(judgeTempo(0, band150), 'unknown')
  assert.equal(judgeTempo(null, band150), 'unknown')
  assert.equal(judgeTempo(undefined, band150), 'unknown')
})

test('judgeTempo: станция без темпа принимает любой темп', () => {
  assert.equal(judgeTempo(60, null), 'ok')
  assert.equal(judgeTempo(180, null), 'ok')
})

test('judgeTempo: граница полосы включительна, за границей — отказ', () => {
  // допуск 35 при цели 150: 185 в окне, 186 уже нет.
  assert.equal(judgeTempo(185, band150), 'ok')
  assert.equal(judgeTempo(186, band150), 'out')
})

test('jaccard: одинаковые наборы — 1, непересекающиеся — 0', () => {
  assert.equal(jaccard([1, 2, 3], [1, 2, 3]), 1)
  assert.equal(jaccard([1, 2, 3], [4, 5, 6]), 0)
  assert.equal(jaccard([], [1]), 0)
})

test('jaccard: половина пересечения считается верно', () => {
  // A={1,2,3,4}, B={3,4,5,6}: пересечение 2, объединение 6.
  assert.equal(jaccard([1, 2, 3, 4], [3, 4, 5, 6]), 2 / 6)
})

test('bpmOf: сначала переносимый ключ, потом id — как в сервере', () => {
  const tempo = new Map([
    ['artist|title', 150],
    [42, 90],
  ])
  assert.equal(bpmOf(tempo, { id: 42, artist: 'Artist', title: 'Title' }), 150)
  assert.equal(bpmOf(tempo, { id: 42, artist: 'Другой', title: 'Другое' }), 90)
  assert.equal(bpmOf(tempo, { id: 7, artist: 'Нет', title: 'Такого' }), 0)
  assert.equal(bpmOf(tempo, null), 0)
})

test('readTempo: битый и отсутствующий файл дают пустую карту, а не падение', () => {
  assert.equal(readTempo('нет-такого-файла.json').size, 0)
})

test('пороги: утечка спокойного не больше 5 %, попадание в окно не меньше 95 %', () => {
  assert.equal(LIMITS.calmLeak, 0.05)
  assert.equal(LIMITS.inBand, 0.95)
  assert.equal(LIMITS.jaccard, 0.35)
})

test('станции имеют уникальные имена и жанры, Ностальгия отбирает по годам', () => {
  const nostalgia = ACTIVITIES.find(a => a.name === 'Ностальгия')
  assert.ok(nostalgia)
  assert.deepEqual([nostalgia.yearFrom, nostalgia.yearTo], [1970, 2009])
  assert.deepEqual(nostalgia.genres, [])
  const names = new Set()
  for (const a of ACTIVITIES) {
    assert.ok(a.name, 'у станции есть имя')
    assert.ok(!names.has(a.name), `имя станции повторяется: ${a.name}`)
    names.add(a.name)
    if (a === nostalgia) continue
    assert.ok(Array.isArray(a.genres) && a.genres.length, `у «${a.name}» нет жанров`)
  }
})

test('целевой темп задан для станций активности и настроения', () => {
  const targets = Object.fromEntries(ACTIVITIES.filter(a => a.tempo != null && a.tempo !== 0)
    .map(a => [a.name, tempoBand(a)?.target]))
  assert.deepEqual(targets, {
    'Вечеринка': 128, 'Для тренировки': 150, 'Для чтения': 70, 'Пробежка': 170,
    'В дорогу': 116, 'Доброе утро': 102, 'Мечтательное': 82, 'Лёгкая грусть': 72,
    'Романтика': 84, 'Радость': 118, 'Вдохновение': 96,
  })
})

test('station-eval CLI передаёт --now в общий parseEvalNow без Date.parse миллисекунд', async () => {
  const { readFileSync } = await import('node:fs')
  const src = readFileSync(new URL('./station-eval.mjs', import.meta.url), 'utf8')
  assert.ok(src.includes('parseEvalNow(nowRaw)'), 'station-eval должен звать parseEvalNow(nowRaw)')
  assert.ok(!src.includes('Date.parse(nowRaw)'), 'Date.parse(nowRaw) превращает миллисекунды в NaN')
})
