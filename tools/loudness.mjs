// Громкость трека: замер (EBU R128) и расчёт поправки для выравнивания.
//
// Зачем. Замер 2026-12-06 по 236 трекам: медиана -7.7 LUFS при норме -14,
// разброс p10..p90 — 10.9 дБ, у 201 из 236 пик выше 0 dBFS. То есть треки
// не просто громкие, они разной громкости на 11 дБ. В плеере поправки не было
// вовсе: следующий трек играл на 4-6 дБ громче предыдущего, и ручку крутили
// каждый раз вручную.
//
// Почему ebur128, а не earshot: earshot measure даёт те же числа (сверено:
// -9.3 LUFS и пик 1.3 в обоих), но тратит 14 с на трек против 0.76 с у ffmpeg.
// Здесь нужен замер на каждый скачанный трек, поэтому ffmpeg.
import { spawn } from 'node:child_process'

/** Цель. -14 LUFS — то, к чему приводят Spotify и YouTube. */
export const TARGET_LUFS = -14
/** Больше +12 дБ не поднимаем: тихий трек с высоким пиком иначе захрипит. */
export const MAX_BOOST_DB = 12
/** Больше -12 дБ не режем: ниже уже слышно, что «стало тихо». */
export const MAX_CUT_DB = -12
/** Запас до 0 dBFS. Пик выше -1 dBFS трогать нельзя — это уже перегруз. */
export const PEAK_HEADROOM_DB = 1

/**
 * Разбирает вывод `ffmpeg -af ebur128=peak=true`.
 * Возвращает { lufs, peakDbfs } или null, если строк нет.
 */
export function parseEbur128(text) {
  const src = String(text || '')
  // «I: -9.3 LUFS» — интегральная громкость. Берём последнее вхождение:
  // ffmpeg печатает сводку один раз, но промежуточные кадры тоже содержат I.
  const lufsHits = [...src.matchAll(/I:\s*(-?\d+(?:\.\d+)?)\s*LUFS/g)]
  const peakHits = [...src.matchAll(/Peak:\s*(-?\d+(?:\.\d+)?)\s*dBFS/g)]
  if (!lufsHits.length) return null
  const lufs = Number(lufsHits[lufsHits.length - 1][1])
  const peakDbfs = peakHits.length ? Number(peakHits[peakHits.length - 1][1]) : null
  if (!Number.isFinite(lufs)) return null
  return { lufs, peakDbfs: Number.isFinite(peakDbfs) ? peakDbfs : null }
}

/**
 * Поправка в дБ, чтобы трек зазвучал на target LUFS.
 *
 * Пик учитывается отдельно: громкий по среднему, но с пиком в 0 dBFS трек
 * нельзя поднимать — он захрипит. Поэтому буст ограничен запасом до -1 dBFS.
 * Резать из-за пика не нужно: если трек тихий, но пик высокий, оставляем как
 * есть (0 дБ), а не делаем его ещё тише.
 */
export function gainDbFor(lufs, peakDbfs = null, { target = TARGET_LUFS } = {}) {
  if (!Number.isFinite(lufs)) return 0
  let db = target - lufs
  if (db > 0 && Number.isFinite(peakDbfs)) {
    const room = -PEAK_HEADROOM_DB - peakDbfs
    // Поднимать некуда: пик уже у потолка. Не режем — просто не поднимаем.
    db = room > 0 ? Math.min(db, room) : 0
  }
  return Math.max(MAX_CUT_DB, Math.min(MAX_BOOST_DB, db))
}

/** То же в линейном множителе для GainNode. */
export function gainFactorFor(lufs, peakDbfs = null, opts = {}) {
  return 10 ** (gainDbFor(lufs, peakDbfs, opts) / 20)
}

/**
 * Замер файла через ffmpeg. Возвращает { lufs, peakDbfs } или null.
 * Таймаут 20 с: трек на 10 минут меряется за 2-3 с, больше — уже сбой.
 */
export function measureLoudness(file, { ffmpeg, timeoutMs = 20000 } = {}) {
  return new Promise((resolve) => {
    if (!ffmpeg) return resolve(null)
    let out = ''
    let done = false
    const finish = (v) => { if (!done) { done = true; resolve(v) } }
    let child
    try {
      child = spawn(ffmpeg, ['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128=peak=true:framelog=quiet', '-f', 'null', '-'], {
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'pipe'],
      })
    } catch {
      return resolve(null)
    }
    const timer = setTimeout(() => { try { child.kill() } catch { /* уже мёртв */ } finish(null) }, timeoutMs)
    // Сводка ebur128 печатается в stderr.
    child.stderr.on('data', (d) => { out += d })
    child.on('error', () => { clearTimeout(timer); finish(null) })
    child.on('close', () => {
      clearTimeout(timer)
      finish(parseEbur128(out))
    })
  })
}
