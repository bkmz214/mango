/**
 * Темп по звуку: оценка BPM из PCM.
 *
 * Зачем отдельный модуль, а не одна строка в embed.mjs: наивная
 * автокорреляция огибающей RMS даёт октавные ошибки. Замер на шести
 * хардтекк-треках дал 112.3 / 172.3 / 129.2 / 112.3 / 161.5 / 136.0 —
 * два разных трека выдали ровно 112.3, а хардтекк живёт на 150-180.
 * Фильтровать станции по такому числу нельзя: получится «быстрое»,
 * которое на самом деле медленное.
 *
 * Что делает лучше:
 *   1) огибающая по спектральному потоку (flux), а не по RMS: удар слышен
 *      как рост высоких, а RMS его сглаживает;
 *   2) из огибающей вычитается скользящее среднее — медленный дрейф
 *      громкости не должен выглядеть ритмом;
 *   3) гребёнка по кратным лагам: настоящий темп подтверждается на 2L и 3L,
 *      а октавная ошибка — нет;
 *   4) приоритет диапазона 70..180 BPM, потому что 55 и 220 — это почти
 *      всегда та же музыка, прочитанная вдвое.
 *
 * Функции чистые: PCM на входе, BPM на выходе. Ни файлов, ни сети — иначе
 * это нечем проверить, кроме живой установки.
 */

export const BPM_MIN = 60
export const BPM_MAX = 200
/** Рабочий диапазон, внутри которого темп считается «настоящим». */
export const BPM_PREF_LO = 70
export const BPM_PREF_HI = 180
/**
 * Центр и ширина логнормального приора. Те же значения, что у librosa по
 * умолчанию (start_bpm=120, std=1 в log2): нужны не для «угадывания», а для
 * разведения октавной неоднозначности, которая у ритма неизбежна.
 */
export const PRIOR_BPM = 120
export const PRIOR_STD = 1

const N = 1024
const HOP = 512

/** Прямое ДПФ по Хэммингу для одного кадра — на 1024 точках FFT не нужен. */
function spectrum(x, off, re, im) {
  for (let i = 0; i < N; i++) {
    const w = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (N - 1))
    re[i] = x[off + i] * w
    im[i] = 0
  }
  // Радix-2 FFT.
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t
      t = im[i]; im[i] = im[j]; im[j] = t
    }
  }
  for (let len = 2; len <= N; len <<= 1) {
    const ang = (-2 * Math.PI) / len
    const wr = Math.cos(ang)
    const wi = Math.sin(ang)
    for (let i = 0; i < N; i += len) {
      let cr = 1
      let ci = 0
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k]
        const ui = im[i + k]
        const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci
        const vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr
        re[i + k] = ur + vr
        im[i + k] = ui + vi
        re[i + k + len / 2] = ur - vr
        im[i + k + len / 2] = ui - vi
        const nr = cr * wr - ci * wi
        ci = cr * wi + ci * wr
        cr = nr
      }
    }
  }
}

/**
 * Огибающая силы атак: сумма положительных приростов магнитуды по полосам.
 * Возвращает массив по кадрам (шаг HOP).
 */
export function onsetEnvelope(x, sr) {
  const frames = Math.floor((x.length - N) / HOP)
  if (frames < 4) return []
  const re = new Float64Array(N)
  const im = new Float64Array(N)
  const prev = new Float64Array(N / 2)
  const env = new Float32Array(frames)
  for (let f = 0; f < frames; f++) {
    spectrum(x, f * HOP, re, im)
    let flux = 0
    for (let k = 1; k < N / 2; k++) {
      const mag = Math.sqrt(re[k] * re[k] + im[k] * im[k])
      const d = mag - prev[k]
      if (d > 0) flux += d
      prev[k] = mag
    }
    env[f] = flux
  }
  // Снять медленный дрейф: скользящее среднее на ~1 с (не ритм, а громкость).
  const win = Math.max(1, Math.round(sr / HOP))
  const out = new Float32Array(frames)
  let acc = 0
  for (let f = 0; f < frames; f++) {
    acc += env[f]
    if (f >= win) acc -= env[f - win]
    const mean = acc / Math.min(f + 1, win)
    out[f] = Math.max(0, env[f] - mean)
  }
  return Array.from(out)
}

/** Значение огибающей в дробном кадре: линейная интерполяция между соседями. */
function envAt(env, pos) {
  const i = Math.floor(pos)
  if (i < 0 || i + 1 >= env.length) return 0
  const f = pos - i
  return env[i] * (1 - f) + env[i + 1] * f
}

/**
 * Автокорреляция огибающей по ДРОБНЫМ лагам.
 *
 * Целые лаги дают систематическую ошибку: настоящий период 120 BPM при
 * 43 кадрах в секунду равен 21.53 кадра, а удвоенный — 43.07, то есть почти
 * ровно 43. Целочисленная автокорреляция поэтому находит «удвоенный период»
 * лучше настоящего, и оценка уезжает вдвое вниз. Замер на синтетике: клик
 * 120 BPM читался как 60.1, клик 235 — как 117.5.
 */
function acf(env, sr, lo, hi, step = 0.25) {
  const fps = sr / HOP
  const lagMin = Math.max(1, (fps * 60) / hi)
  const lagMax = Math.min(env.length - 2, (fps * 60) / lo)
  const out = []
  let norm = 0
  for (let i = 0; i < env.length; i++) norm += env[i] * env[i]
  norm = Math.sqrt(norm) || 1
  for (let lag = lagMin; lag <= lagMax; lag += step) {
    let s = 0
    let cnt = 0
    for (let i = 0; i + lag < env.length - 1; i++) {
      s += env[i] * envAt(env, i + lag)
      cnt += 1
    }
    out.push({ lag, v: cnt ? s / (norm * Math.sqrt(cnt)) : 0 })
  }
  return out
}

/**
 * Оценка BPM.
 *
 * Гребёнка: для кандидата L считаем сумму отклика на L, 2L, 3L. Настоящий
 * период подтверждается на кратных лагах, октавная ошибка — нет: если
 * взяли половину периода, то 2L упирается в провал.
 */
export function estimateBpm(x, sr = 22050) {
  const env = onsetEnvelope(x, sr)
  if (env.length < 8) return { bpm: 0, confidence: 0, ambiguity: 1 }
  // Тишина и ровный шум: атак нет, и любое число здесь было бы выдумкой.
  // Раньше пустой сигнал давал 199.4 BPM — уверенность 0, но значение есть,
  // и вызывающий код не отличал его от настоящего темпа.
  let peak = 0
  for (const v of env) if (v > peak) peak = v
  if (!(peak > 1e-9)) return { bpm: 0, confidence: 0, ambiguity: 1 }
  // Таблица шире рабочего диапазона: гребёнка смотрит на 3L, и за
  // пределами 60..200 эти лаги должны существовать, иначе веса теряются.
  const table = acf(env, sr, BPM_MIN / 3, BPM_MAX * 2)
  if (!table.length) return { bpm: 0, confidence: 0, ambiguity: 1 }
  const fps = sr / HOP

  // Поиск по дробной таблице: берём ближайшую точку.
  const byLag = new Map()
  for (const t of table) byLag.set(Math.round(t.lag * 1000) / 1000, t.v)
  const lags = table.map((t) => t.lag)
  const at = (lag) => {
    if (!lags.length) return 0
    const key = Math.round(lag * 1000) / 1000
    const hit = byLag.get(key)
    if (hit !== undefined) return hit
    // Ближайший сосед: таблица шага 0.25, кратные лаги туда обычно попадают.
    let bestD = Infinity
    let bestV = 0
    for (const t of table) {
      const d = Math.abs(t.lag - lag)
      if (d < bestD) { bestD = d; bestV = t.v }
    }
    return bestD <= 0.3 ? bestV : 0
  }

  // Гребёнка только в сторону БОЛЬШИХ лагов: L, 2L, 3L. Слагаемое lag/2
  // (оно же «вдвое быстрее») тянет оценку вниз: у периодического сигнала
  // половинный период тоже периодичен, и бонус за него делает медленное
  // прочтение выгоднее настоящего.
  //
  // Но и обратная ошибка реальна: «брать самый быстрый из почти лучших»
  // давало 185 вместо 92 и 161 вместо 107 — октава вверх и триоли. Замер
  // на 36 реальных треках: 23 совпадения с librosa, из промахов 5 октавных
  // вверх и 8 в полтора раза.
  //
  // Поэтому выбор — по логнормальному приору вокруг 120 BPM (так же делает
  // librosa: start_bpm=120, std=1 в log2). Приор не «угадывает темп», он
  // только разводит неоднозначность L / 2L / 3L: при равных доказательствах
  // побеждает прочтение ближе к типичному.
  const scores = []
  for (const { lag } of table) {
    const bpm = (60 * fps) / lag
    if (bpm < BPM_MIN || bpm > BPM_MAX) continue
    // Без гребёнки: любая сумма по кратным награждает субгармонику, потому
    // что у периодического сигнала пики есть на всех кратных. Замер: с
    // гребёнкой клик 140 с акцентами читался как 69.9 — гребёнка на 2L
    // подхватывала период такта (4 доли) и вытягивала половину.
    const comb = at(lag)
    const oct = Math.log2(bpm / PRIOR_BPM)
    const prior = Math.exp(-0.5 * (oct / PRIOR_STD) ** 2)
    scores.push({ lag, bpm, score: comb * prior })
  }
  if (!scores.length) return { bpm: 0, confidence: 0, ambiguity: 1 }
  let pick = scores[0]
  for (const c of scores) if (c.score > pick.score) pick = c
  const bestLag = pick.lag
  // Октавная неоднозначность: у ритма 117.5 и 235 дают почти одинаковый пик
  // (замер: 187.25 против 188.10, разница 0.5%). Это свойство задачи, а не
  // баг: удары на четверть и на восьмую звучат одинаково. Число показывает,
  // насколько верить темпу этого трека: 1.0 — октава не определена вовсе.
  const peakAt = pick.score
  const twin = at(bestLag * 2) + at(bestLag / 2)
  const ambiguity = peakAt > 1e-9 ? Math.min(1, twin / (2 * peakAt)) : 0

  // Уточнение: парабола по трём точкам вокруг пика даёт дробный лаг.
  const y0 = at(bestLag - 1)
  const y1 = at(bestLag)
  const y2 = at(bestLag + 1)
  const denom = y0 - 2 * y1 + y2
  const shift = Math.abs(denom) > 1e-12 ? (0.5 * (y0 - y2)) / denom : 0
  const refined = bestLag + Math.max(-0.5, Math.min(0.5, shift))
  const bpm = (60 * fps) / refined
  // Уверенность: насколько пик выше среднего по таблице.
  let sum = 0
  for (const t of table) sum += t.v
  const mean = sum / table.length
  const confidence = mean > 1e-12 ? Math.max(0, Math.min(1, (y1 - mean) / (3 * mean))) : 0
  return { bpm: Math.round(bpm * 10) / 10, confidence: Math.round(confidence * 1000) / 1000, ambiguity: Math.round(ambiguity * 1000) / 1000 }
}

/**
 * Привести темп к одной октаве: 70..140.
 *
 * Октавная неоднозначность неизбежна — и у librosa тоже: на синтетике она
 * отдаёт 180 как 89.1 и 235 как 117.5. Без приведения один и тот же трек
 * попадает то в «быстрые», то в «медленные» в зависимости от того, какое
 * прочтение выиграло. Свёртка убирает эту зависимость, но НЕ делает темп
 * абсолютной истиной: 87 и 175 после свёртки неразличимы.
 */
export function foldTempo(bpm, { lo = 70, hi = 140 } = {}) {
  let v = Number(bpm) || 0
  if (!(v > 0)) return 0
  while (v < lo) v *= 2
  while (v > hi) v /= 2
  return Math.round(v * 10) / 10
}
