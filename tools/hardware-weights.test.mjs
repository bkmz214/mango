// Быстрый режим в настройках: «установлено» = torch и веса MuQ вместе.
//
// Ломалось так: torch ставился, веса не скачивались, а UI показывал «Установлено»
// и обещал 591 трек/мин на CPU-пути. Эти тесты держат разделение трёх состояний.
import test from 'node:test'
import assert from 'node:assert/strict'

import { optionsFor, recommendFor } from './hardware.mjs'

const gpu = { name: 'NVIDIA RTX 5070', vramMb: 12282 }
const base = {
  cpu: 'тестовый', cores: 16, ramGb: 32, gpus: [gpu],
  onnx: true, ffmpeg: true, disk: { freeGb: 200, totalGb: 1000 },
}

function torchOpt(hw) {
  return optionsFor(hw).find((o) => o.id === 'torch')
}

test('torch есть, весов нет: не «установлено», но и не «надо ставить заново»', () => {
  const o = torchOpt({ ...base, torch: true, weights: false })
  assert.equal(o.installed, false, 'без весов быстрый режим не работает')
  assert.equal(o.torchInstalled, true, 'torch уже на диске — pip заново не нужен')
  assert.equal(o.weights, false)
  assert.equal(o.available, true, 'веса можно доскачать')
  assert.match(o.reason, /весов MuQ нет/)
})

test('torch и веса: только тогда «установлено»', () => {
  const o = torchOpt({ ...base, torch: true, weights: true })
  assert.equal(o.installed, true)
  assert.match(o.reason, /Установлено/)
})

test('ничего не стоит: предлагаем поставить', () => {
  const o = torchOpt({ ...base, torch: false, weights: false })
  assert.equal(o.installed, false)
  assert.equal(o.torchInstalled, false)
  assert.equal(o.available, true)
  assert.match(o.reason, /подходит/)
})

test('нет видеокарты — кнопки нет, что бы ни лежало на диске', () => {
  const o = torchOpt({ ...base, gpus: [], torch: true, weights: true })
  assert.equal(o.available, false)
  assert.match(o.reason, /Нужна NVIDIA/)
})

test('рекомендация не обещает GPU-скорость без весов', () => {
  const withWeights = recommendFor({ ...base, torch: true, weights: true })
  assert.equal(withWeights.backend, 'torch')
  const noWeights = recommendFor({ ...base, torch: true, weights: false })
  assert.equal(noWeights.backend, 'onnx', 'без весов остаётся ONNX на CPU')
})
