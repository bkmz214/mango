import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ytChainBudget, ytDirectBudget, ytExtractDeadline } from './yt-budget.mjs'

test('фоновый прогрев получает запас бюджета на очередь из 2–3 треков, воспроизведение — прежний быстрый бюджет', () => {
  const env = { YT_AUDIO_BUDGET: '26000', YT_DIRECT_BUDGET: '14000' }
  assert.equal(ytChainBudget(1, env), 26000)
  assert.equal(ytDirectBudget(1, env), 14000)
  assert.ok(ytChainBudget(5, env) >= 45000)
  assert.ok(ytDirectBudget(5, env) >= 45000)
  const now = 1_000_000
  assert.equal(ytExtractDeadline(1, now, now + 14000, env), now + 14000)
  assert.ok(ytExtractDeadline(5, now, now + 2000, env) >= now + 45000)
})

test('ytDownload в hub-server.mjs использует бюджеты прогрева из yt-budget', () => {
  const src = readFileSync(new URL('./hub-server.mjs', import.meta.url), 'utf8')
  const start = src.indexOf('function ytDownload(')
  const body = src.slice(start, src.indexOf('\n}\n', start))
  assert.ok(body.includes('ytChainBudget('), 'chainUntil должен зависеть от приоритета')
  assert.ok(body.includes('ytDirectBudget('), 'expires должен зависеть от приоритета')
  assert.ok(body.includes('ytExtractDeadline('), 'ytExtractUrl для прогрева не должен сгорать по остатку expires')
})
