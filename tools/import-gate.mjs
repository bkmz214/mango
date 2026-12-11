// Гейт «тот ли трек скачался» — один на все пути записи в библиотеку.
//
// Зачем отдельным модулем. Путей записи три: YouTube (hub.mjs downloadTrackInner),
// Яндекс-плейлист (hub.mjs ymDownloadInner) и CLI-импорт (ym-import.mjs). Пока
// проверка была скопирована в один из них, два других писали в библиотеку что
// угодно — так и появились подмены, которые потом вылавливал аудит
// (docs/audit-library-20261210.md). Копия в трёх местах расходится молча,
// поэтому логика живёт здесь, а тесты бьют по ней, а не по тексту исходников.
//
// Две заслонки, и обе нужны:
//   1. длительность — дешёвая, ловит «скачался другой трек целиком»;
//   2. звук — ловит подделку с верным названием, артистом И длиной, которую
//      первая заслонка пропускает (GoldZoro 183/183, NIGHTFXRCE 113/113 — оба
//      чужие). Замер: верные 0.95–0.998, подмены 0.020–0.109.
//      Подробности — docs/AUDIO-FINGERPRINT-MEASUREMENT.md.
//
// Модуль ничего не знает про сеть: probeDuration и verifyBySound передаются
// снаружи. Поэтому гейт проверяется офлайн, без токена и без ffmpeg.

/** Допуск по длительности: тот же, что у кандидатов в импорте. */
export function durationTolerance(wantDur) {
  return Math.max(10, Number(wantDur) * 0.12)
}

/**
 * Приговор по длительности. null — расхождения нет.
 *
 * Неизвестная длительность (0, NaN) — не приговор: у части источников её просто
 * нет, и это не повод выбрасывать файл. Звук в таком случае всё равно проверится.
 */
export function durationProblem(wantDur, gotDur) {
  const want = Number(wantDur)
  const got = Number(gotDur)
  if (!(want > 0) || !(got > 0)) return null
  const tol = durationTolerance(want)
  if (Math.abs(got - want) <= tol) return null
  return 'скачалось не то: ' + got.toFixed(1) + ' с вместо ' + want.toFixed(1) + ' с (допуск ' + tol.toFixed(0) + ' с)'
}

/**
 * Приговор по звуку. null — подмены нет.
 *
 * `unchecked` (нет токена, нет эталона, в источнике нет такой версии) — НЕ
 * приговор: это честное «проверить нечем». Считать его отказом значит выбрасывать
 * верные файлы редких жанров, которых нет в Яндексе.
 */
export function soundProblem(sound) {
  if (!sound || sound.verdict !== 'different') return null
  return 'скачался другой трек: ' + (sound.reason || 'звук не совпал')
}

/**
 * Полная проверка скачанного файла.
 *
 * Возвращает { ok, stage, reason, sound }:
 *   ok: false, stage: 'duration' — файл выбросить, звук даже не проверялся;
 *   ok: false, stage: 'sound'    — файл выбросить, это подмена;
 *   ok: true                     — файл годен; sound.verdict === 'unchecked'
 *                                  значит «проверить было нечем», и это видно
 *                                  вызывающему, а не выдаётся за успех.
 */
export async function checkDownloaded({
  file,
  artist,
  title,
  token,
  ffmpeg,
  workDir,
  wantDur = 0,
  probeDuration = null,
  verifyBySound = null,
}) {
  if (!verifyBySound) throw new Error('checkDownloaded: нужен verifyBySound')
  let gotDur = 0
  if (Number(wantDur) > 0 && probeDuration) {
    try {
      gotDur = await probeDuration(file)
    } catch {
      gotDur = 0
    }
  }
  const dur = durationProblem(wantDur, gotDur)
  if (dur) return { ok: false, stage: 'duration', reason: dur, sound: null }

  const sound = await verifyBySound({ file, artist, title, token, ffmpeg, workDir })
  const snd = soundProblem(sound)
  if (snd) return { ok: false, stage: 'sound', reason: snd, sound }

  return { ok: true, stage: 'ok', reason: '', sound }
}
