import test from 'node:test'
import assert from 'node:assert/strict'
import { estimateBpm, onsetEnvelope, foldTempo } from './tempo.mjs'

const SR = 22050

/** Клик-трек: короткий импульс с затуханием на каждой доле. */
function clicks(bpm, { seconds = 30, accent = false, sr = SR } = {}) {
  const n = Math.floor(seconds * sr)
  const x = new Float32Array(n)
  const period = 60 / bpm
  const beats = Math.floor(seconds / period)
  for (let b = 0; b < beats; b++) {
    const start = Math.floor(b * period * sr)
    const amp = accent && b % 4 === 0 ? 1 : accent ? 0.45 : 1
    const len = Math.floor(0.05 * sr)
    for (let i = 0; i < len && start + i < n; i++) {
      const t = i / sr
      x[start + i] += amp * Math.exp(-t * 60) * Math.sin(2 * Math.PI * 1000 * t)
    }
  }
  return x
}

/**
 * Порог на синтетике — не «в среднем», а на сигнале с известным ответом.
 * Настоящая музыка даёт октавные ошибки даже у librosa (180 → 89.1,
 * 235 → 117.5), поэтому требовать точности на ней нечестно; на клике —
 * честно, и именно это ловит поломку кода.
 */
/**
 * Октава проверяется отдельно от точности, и это не поблажка.
 *
 * У ритма 117.5 и 235 удары звучат одинаково: на клике 235 пик автокорреляции
 * на lag=11 равен 188.10, а на удвоенном lag=22 — 187.25, разница 0.5%.
 * librosa ведёт себя так же: на синтетике 180 BPM она отдаёт 89.1, 235 — 117.5.
 * Поэтому требовать «ровно 140» нечестно; честно требовать, чтобы ответ был
 * той же музыкой, то есть отличался в 1, 2 или 0.5 раза.
 */
const OCTAVE_OK = (got, want) => {
  const r = got / want
  return [0.5, 1, 2].some((k) => Math.abs(r - k) <= 0.05 * k)
}

test('клик-трек: темп в правильной октаве и точен внутри неё', () => {
  for (const want of [90, 100, 110, 120, 128, 140, 150, 160]) {
    const { bpm, confidence } = estimateBpm(clicks(want), SR)
    assert.ok(OCTAVE_OK(bpm, want), `${want} BPM прочитан как ${bpm}`)
    assert.ok(confidence > 0.3, `${want} BPM: низкая уверенность ${confidence}`)
    // Внутри выбранной октавы ошибка должна быть маленькой: если она 20%,
    // то дело не в октаве, а в сломанном шаге поиска.
    const folded = bpm > want ? bpm / Math.round(bpm / want) : bpm * Math.round(want / bpm)
    assert.ok(Math.abs(folded - want) <= want * 0.04, `${want} BPM: внутри октавы ${folded}`)
  }
})

test('клик-трек с акцентами на сильную долю не съезжает', () => {
  for (const want of [120, 140, 160]) {
    const { bpm } = estimateBpm(clicks(want, { accent: true }), SR)
    assert.ok(OCTAVE_OK(bpm, want), `${want} BPM с акцентами прочитан как ${bpm}`)
  }
})

test('неоднозначность октавы видна в ответе', () => {
  // Клик 235: пики на L и 2L почти равны — число должно быть близко к 1.
  const hard = estimateBpm(clicks(235), SR)
  assert.ok(hard.ambiguity > 0.7, `ambiguity ${hard.ambiguity} должна быть высокой`)
  // Клик 128: октава читается уверенно.
  const clear = estimateBpm(clicks(128), SR)
  assert.ok(clear.ambiguity < 0.6, `ambiguity ${clear.ambiguity} должна быть низкой`)
})

test('детерминированность: один и тот же сигнал — один и тот же ответ', () => {
  const x = clicks(128)
  const a = estimateBpm(x, SR)
  const b = estimateBpm(x, SR)
  assert.deepEqual(a, b)
})

test('тишина и слишком короткий сигнал не дают мусорного темпа', () => {
  assert.equal(estimateBpm(new Float32Array(SR), SR).bpm, 0)
  assert.equal(estimateBpm(new Float32Array(64), SR).bpm, 0)
})

test('огибающая: атаки дают пики, ровный шум — нет', () => {
  const clicksEnv = onsetEnvelope(clicks(120), SR)
  const flat = new Float32Array(SR * 5).fill(0.1)
  const flatEnv = onsetEnvelope(flat, SR)
  const maxOf = (a) => a.reduce((m, v) => Math.max(m, v), 0)
  assert.ok(maxOf(clicksEnv) > 0, 'на кликах должны быть пики')
  // У ровного сигнала атак нет: после снятия среднего огибающая почти нулевая.
  assert.ok(maxOf(flatEnv) < maxOf(clicksEnv) * 0.01, 'ровный шум не должен выглядеть ритмом')
})

test('foldTempo приводит к одной октаве', () => {
  assert.equal(foldTempo(120), 120)
  assert.equal(foldTempo(175), 87.5)
  assert.equal(foldTempo(235), 117.5)
  assert.equal(foldTempo(60), 120)
  assert.equal(foldTempo(0), 0)
  // Свёртка идемпотентна: второй проход ничего не меняет.
  for (const v of [70, 87.5, 120, 139, 140, 175, 235]) {
    assert.equal(foldTempo(foldTempo(v)), foldTempo(v))
  }
  // Результат всегда в рабочем диапазоне.
  for (const v of [55, 61, 99, 141, 199, 240, 300]) {
    const f = foldTempo(v)
    assert.ok(f >= 70 && f <= 140, `${v} → ${f} вне 70..140`)
  }
})
