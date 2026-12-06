// Тесты замера громкости и поправки.
//
// Синтетика повторяет настоящий вывод ffmpeg: сводка ebur128 печатается
// в stderr и содержит четыре блока — Integrated, LRA, True peak, а также
// служебные строки с Threshold. Парсер обязан взять именно I и Peak,
// не спутав их с LRA и порогами.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseEbur128, gainDbFor, gainFactorFor, measureLoudness,
  TARGET_LUFS, MAX_BOOST_DB, MAX_CUT_DB,
} from './loudness.mjs'

// Реальный вывод на треке a2lrbyBsb3VyZWlyb3xlZG0 (сверен с earshot: -9.3 / 1.3).
const REAL = `
[Parsed_ebur128_0 @ 000001] Summary:

  Integrated loudness:
    I:          -9.3 LUFS
    Threshold: -19.3 LUFS

  Loudness range:
    LRA:         5.1 LU
    Threshold: -29.3 LUFS
    LRA low:   -12.7 LUFS
    LRA high:   -7.6 LUFS

  True peak:
    Peak:        1.3 dBFS
`

test('parseEbur128: берёт интегральную громкость и пик из сводки', () => {
  const r = parseEbur128(REAL)
  assert.equal(r.lufs, -9.3)
  assert.equal(r.peakDbfs, 1.3)
})

test('parseEbur128: LRA и Threshold не путаются с I', () => {
  // LRA low/high и Threshold тоже содержат «LUFS» — ошибка здесь дала бы
  // поправку на 3-5 дБ мимо, что как раз и слышно как «громче/тише».
  const r = parseEbur128(REAL)
  assert.notEqual(r.lufs, 5.1)   // LRA
  assert.notEqual(r.lufs, -12.7) // LRA low
  assert.notEqual(r.lufs, -7.6)  // LRA high
  assert.notEqual(r.lufs, -19.3) // Threshold
})

test('parseEbur128: без блока True peak пик = null, громкость остаётся', () => {
  const noPeak = '  Integrated loudness:\n    I:   -12.0 LUFS\n'
  const r = parseEbur128(noPeak)
  assert.equal(r.lufs, -12)
  assert.equal(r.peakDbfs, null)
})

test('parseEbur128: покадровый вывод — берётся последнее значение', () => {
  // Без framelog=quiet ffmpeg печатает I на каждый кадр.
  const frames = `
    I:  -20.0 LUFS
    I:  -15.0 LUFS
    I:  -11.5 LUFS
  Integrated loudness:
    I:  -10.2 LUFS
`
  assert.equal(parseEbur128(frames).lufs, -10.2)
})

test('parseEbur128: пустой вывод и мусор → null', () => {
  assert.equal(parseEbur128(''), null)
  assert.equal(parseEbur128('ffmpeg version 9.0.2\n'), null)
  assert.equal(parseEbur128(null), null)
})

test('parseEbur128: положительный пик (перегруз) читается как есть', () => {
  // Замер 2026-12-06: у 201 из 236 треков пик выше 0 dBFS.
  const over = '    I:   -7.1 LUFS\n    Peak:        2.3 dBFS\n'
  const r = parseEbur128(over)
  assert.equal(r.lufs, -7.1)
  assert.equal(r.peakDbfs, 2.3)
})

test('gainDbFor: громкий трек прижимается к цели', () => {
  // -9.3 при цели -14 → режем на 4.7 дБ.
  assert.equal(Number(gainDbFor(-9.3, 1.3).toFixed(2)), -4.7)
})

test('gainDbFor: трек на цели не трогается', () => {
  assert.equal(gainDbFor(TARGET_LUFS, -2), 0)
})

test('gainDbFor: тихий трек поднимается, но не выше запаса до пика', () => {
  // -20 LUFS, пик -3 dBFS: хочется +6, но до -1 dBFS есть только +2.
  assert.equal(gainDbFor(-20, -3), 2)
})

test('gainDbFor: тихий трек с пиком у потолка не поднимается и не режется', () => {
  // -30 LUFS, пик 0 dBFS: поднимать некуда, но и делать тише нельзя.
  assert.equal(gainDbFor(-30, 0), 0)
})

test('gainDbFor: буст ограничен сверху', () => {
  assert.equal(gainDbFor(-60, -20), MAX_BOOST_DB)
})

test('gainDbFor: срез ограничен снизу', () => {
  assert.equal(gainDbFor(0, 0), MAX_CUT_DB)
})

test('gainDbFor: без пика работает только по громкости', () => {
  assert.equal(gainDbFor(-20, null), 6)
})

test('gainDbFor: нет данных → 0, не бросает', () => {
  assert.equal(gainDbFor(undefined), 0)
  assert.equal(gainDbFor(null), 0)
  assert.equal(gainDbFor(NaN), 0)
})

test('gainDbFor: своя цель перекрывает встроенную', () => {
  assert.equal(gainDbFor(-20, null, { target: -10 }), 10)
})

test('gainFactorFor: множитель соответствует децибелам', () => {
  // -6 дБ — это примерно половина амплитуды.
  assert.ok(Math.abs(gainFactorFor(-8, -10) - 10 ** (-6 / 20)) < 1e-9)
  assert.equal(gainFactorFor(TARGET_LUFS, 0), 1)
})

test('gainFactorFor: прижимает громкий трек ниже единицы', () => {
  assert.ok(gainFactorFor(-7.7, 1.5) < 1)
})

test('gainFactorFor: поднимает тихий трек выше единицы', () => {
  assert.ok(gainFactorFor(-22, -8) > 1)
})

test('measureLoudness: без ffmpeg → null, не бросает', async () => {
  assert.equal(await measureLoudness('нет-такого.m4a', {}), null)
})

test('measureLoudness: несуществующий файл → null, не бросает', async () => {
  // ffmpeg вернёт ошибку, парсер не найдёт строк — результат null.
  const r = await measureLoudness('C:/нет/такого/файла.m4a', { ffmpeg: 'C:/ffmpeg/bin/ffmpeg.exe', timeoutMs: 5000 })
  assert.equal(r, null)
})
