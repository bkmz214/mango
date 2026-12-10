// tools/track-match.mjs — «тот ли это трек» по звуку, без librosa.
//
// Зачем. Импорт сверял только длительность. Подделка с верным названием,
// артистом и длиной проходила насквозь: замер 2026-12-10 показал файлы, где
// длина совпала секунда в секунду (183/183, 113/113), а звук был чужой.
//
// Почему не хромаграмма. `library-audit.mjs` сравнивает хромой через librosa,
// и это точно — но librosa нет в бандле (`bin/python` без numpy), а тянуть
// 150 МБ ради одной проверки на импорте дорого. Поэтому здесь огибающая
// энергии: ffmpeg уже в поставке, остальное — арифметика.
//
// Замер (окно 60 с, 10 треков, 2026-12-10):
//   верные  0.948 .. 0.998
//   подмены 0.328 .. 0.502
//   зазор   0.446 — порог 0.75 стоит посередине.
//
// Ограничение, названное честно: огибающая ловит совпадение ритма и динамики,
// а не гармонии. Трек, пересобранный из тех же лупов с другим вокалом, она
// может не отличить. Для библиотеки, куда попадают чужие треки целиком, этого
// достаточно; гармонию проверяет `library-audit.mjs --audio` при разборе.

import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

/** Кадр огибающей: 50 мс при 8 кГц. */
const FRAME = 400
/** Окно сравнения: 60 с. На 30 с подмена давала 0.70 — ритм успевал повториться. */
export const MATCH_WINDOW_SEC = 60
/** Ниже этого — другая запись. Замер: верные ≥ 0.948, подмены ≤ 0.502. */
export const MATCH_MIN = 0.75

/**
 * Огибающая энергии файла.
 *
 * PCM моно 8 кГц: для формы громкости больше не нужно, зато быстро и без
 * зависимостей. Возвращает RMS по кадрам в исходном масштабе — нормировка
 * делается при сравнении, чтобы громкость мастеринга не решала исход.
 *
 * @param {string} file
 * @param {string} ffmpeg
 * @returns {Float64Array}
 */
export function envelope(file, ffmpeg = 'ffmpeg') {
  const pcm = execFileSync(
    ffmpeg,
    ['-v', 'error', '-i', file, '-ac', '1', '-ar', '8000', '-f', 's16le', '-'],
    { maxBuffer: 512 * 1024 * 1024 },
  )
  const frames = Math.floor(Math.floor(pcm.length / 2) / FRAME)
  const env = new Float64Array(Math.max(0, frames))
  for (let i = 0; i < frames; i++) {
    let sum = 0
    const base = i * FRAME
    for (let j = 0; j < FRAME; j++) {
      const v = pcm.readInt16LE((base + j) * 2) / 32768
      sum += v * v
    }
    env[i] = Math.sqrt(sum / FRAME)
  }
  return env
}

/** Коэффициент корреляции двух окон одинаковой длины. */
function corr(x, y, w) {
  let sx = 0, sy = 0, sxy = 0, sxx = 0, syy = 0
  for (let i = 0; i < w; i++) {
    const a = x[i]
    const b = y[i]
    sx += a
    sy += b
    sxy += a * b
    sxx += a * a
    syy += b * b
  }
  const den = Math.sqrt((w * sxx - sx * sx) * (w * syy - sy * sy))
  if (den < 1e-12) return -1
  return (w * sxy - sx * sy) / den
}

/**
 * Лучшее совпадение огибающих.
 *
 * Окно фиксированной длины скользит по обоим файлам: эталон и проверяемый
 * могут начинаться с разной секунды и иметь разную длину — у slowed-версий
 * это норма. Возвращает максимум корреляции, −1 если сравнивать нечего.
 *
 * @param {Float64Array} a
 * @param {Float64Array} b
 * @returns {number}
 */
export function bestMatch(a, b) {
  const w = Math.min(MATCH_WINDOW_SEC * 20, a.length, b.length)
  if (w < 100) return -1
  const stepA = Math.max(1, Math.floor((a.length - w) / 20) || 1)
  const stepB = Math.max(1, Math.floor((b.length - w) / 40) || 1)
  let best = -1
  for (let i = 0; i + w <= a.length; i += stepA) {
    const x = a.subarray(i, i + w)
    for (let j = 0; j + w <= b.length; j += stepB) {
      const c = corr(x, b.subarray(j, j + w), w)
      if (c > best) best = c
    }
  }
  return best
}

/**
 * Похож ли скачанный файл на эталон.
 *
 * @param {string} file      проверяемый файл
 * @param {string} reference эталон (полный трек из Яндекса)
 * @param {string} ffmpeg
 * @returns {{ score: number, same: boolean }}
 */
export function compareFiles(file, reference, ffmpeg = 'ffmpeg') {
  const score = bestMatch(envelope(reference, ffmpeg), envelope(file, ffmpeg))
  return { score, same: score >= MATCH_MIN }
}
