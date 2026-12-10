// tools/track-match.test.mjs — гейт «тот ли это трек» по звуку.
//
// Замер, на котором стоят пороги (2026-12-10, окно 60 с, 10 треков):
//   верные  0.948 .. 0.998
//   подмены 0.328 .. 0.502
// Отсюда MATCH_MIN = 0.75 — середина зазора, а не «на глаз».
//
// Живые файлы для теста генерируются ffmpeg'ом: тон, шум, пауза. Это
// синтетика, но она проверяет главное — что разные записи не совпадают,
// а один и тот же сигнал со сдвигом совпадает.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { envelope, bestMatch, compareFiles, MATCH_MIN, MATCH_WINDOW_SEC } from './track-match.mjs'

const FF = process.env.FFMPEG || 'bin/ffmpeg.exe'

function hasFfmpeg() {
  try {
    execFileSync(FF, ['-version'], { stdio: 'ignore' })
    return true
  } catch { return false }
}

const skip = !hasFfmpeg() && 'нет ffmpeg'

// Пишем в папку проекта, а не в %TEMP%: песочница не даёт ffmpeg писать в
// системный temp («Permission denied» на выходном файле), и тест падал не
// из-за кода, а из-за окружения.
const TEST_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "_tmp", "test-match")

function tmpDir() {
  mkdirSync(TEST_ROOT, { recursive: true })
  return mkdtempSync(join(TEST_ROOT, 'case-'))
}

/** Генерирует wav заданной длительности с предсказуемой структурой. */
function makeWav(file, { seconds, tone, pulseEvery = 0 }) {
  // Тон + (опционально) ритмичные всплески: огибающая должна их видеть.
  // Без кавычек вокруг выражения: execFileSync не идёт через shell, и кавычки
  // попали бы в сам фильтр — ffmpeg ответил бы «Error opening output file».
  const args = ['-y', '-v', 'error', '-f', 'lavfi', '-i', `sine=frequency=${tone}:duration=${seconds}`]
  if (pulseEvery > 0) {
    // Запятые внутри выражения экранируем: ffmpeg иначе считает их
    // разделителями между фильтрами и отвечает «No option name near …».
    args.push('-af', `volume=if(lt(mod(t\\,${pulseEvery})\\,0.1)\\,2\\,0.2):eval=frame`)
  }
  args.push(file)
  execFileSync(FF, args)
}

test('пороги: MATCH_MIN между замеренными полосами', () => {
  // Верные были 0.948+, подмены 0.502-. Порог обязан быть между.
  assert.ok(MATCH_MIN > 0.502, 'порог ниже худшей подмены — подмена пройдёт')
  assert.ok(MATCH_MIN < 0.948, 'порог выше худшего верного — верный трек отклонится')
})

test('окно сравнения — секунды, а не кадры', () => {
  assert.equal(typeof MATCH_WINDOW_SEC, 'number')
  // На 30 с подмена давала 0.70: ритм успевал повториться. Окно должно быть больше.
  assert.ok(MATCH_WINDOW_SEC >= 45, 'слишком короткое окно: подмена совпадёт по ритму')
})

test('envelope: длина растёт с длительностью, значения непустые', { skip }, () => {
  const dir = tmpDir()
  const short = join(dir, 'short.wav')
  const long = join(dir, 'long.wav')
  makeWav(short, { seconds: 5, tone: 440, pulseEvery: 0.5 })
  makeWav(long, { seconds: 20, tone: 440, pulseEvery: 0.5 })

  const a = envelope(short, FF)
  const b = envelope(long, FF)
  assert.ok(a.length > 50, 'огибающая короткого файла пустая')
  assert.ok(b.length > a.length * 3, 'длинный файл должен дать больше кадров')
  assert.ok(a.some((v) => v > 0), 'огибающая целиком нулевая')
  rmSync(dir, { recursive: true, force: true })
})

test('bestMatch: один сигнал со сдвигом — высокое совпадение', { skip }, () => {
  const dir = tmpDir()
  const a = join(dir, 'a.wav')
  const b = join(dir, 'b.wav')
  makeWav(a, { seconds: 30, tone: 440, pulseEvery: 0.7 })
  // Тот же сигнал, но начинается на 5 с позже: файл короче, содержимое то же.
  execFileSync(FF, ['-y', '-v', 'error', '-i', a, '-ss', '5', b])

  const score = bestMatch(envelope(a, FF), envelope(b, FF))
  assert.ok(score > 0.9, 'тот же сигнал дал ' + score.toFixed(3) + ', ожидали > 0.9')
  rmSync(dir, { recursive: true, force: true })
})

test('bestMatch: разные тоны — низкое совпадение', { skip }, () => {
  const dir = tmpDir()
  const a = join(dir, 'a.wav')
  const b = join(dir, 'b.wav')
  // Разный ритм всплесков — это и есть «другая запись» для огибающей.
  makeWav(a, { seconds: 30, tone: 440, pulseEvery: 0.7 })
  makeWav(b, { seconds: 30, tone: 660, pulseEvery: 1.9 })

  const score = bestMatch(envelope(a, FF), envelope(b, FF))
  assert.ok(score < MATCH_MIN, 'разные записи дали ' + score.toFixed(3) + ', ожидали < ' + MATCH_MIN)
  rmSync(dir, { recursive: true, force: true })
})

test('compareFiles: возвращает score и вердикт по порогу', { skip }, () => {
  const dir = tmpDir()
  const a = join(dir, 'a.wav')
  makeWav(a, { seconds: 20, tone: 440, pulseEvery: 0.6 })

  const same = compareFiles(a, a, FF)
  assert.ok(same.same, 'файл сам с собой должен совпасть')
  assert.ok(same.score > 0.99, 'сам с собой дал ' + same.score.toFixed(3))

  const other = join(dir, 'other.wav')
  makeWav(other, { seconds: 20, tone: 880, pulseEvery: 2.3 })
  const diff = compareFiles(other, a, FF)
  assert.equal(diff.same, false, 'разные записи не должны совпасть')
  rmSync(dir, { recursive: true, force: true })
})

test('bestMatch: слишком короткий вход — −1, а не случайное число', { skip }, () => {
  const dir = tmpDir()
  const tiny = join(dir, 'tiny.wav')
  makeWav(tiny, { seconds: 1, tone: 440 })
  const env = envelope(tiny, FF)
  assert.equal(bestMatch(env, env), -1, 'на 1 секунде сравнивать нечего')
  rmSync(dir, { recursive: true, force: true })
})
