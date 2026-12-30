import test from 'node:test'
import assert from 'node:assert/strict'
import { onboardingWeightedEvents, onboardingWeightScale } from './onboarding-weight.mjs'

const DAY = 86400000

test('onboardingWeightedEvents: без онбординга история не меняется', () => {
  const events = [{ type: 'like', ts: 1 }]
  assert.equal(onboardingWeightedEvents(events, 0), events)
  assert.equal(onboardingWeightedEvents(events, 0)[0].weightScale, undefined)
})

test('onboardingWeightedEvents: первую неделю старая история молчит, свежая остаётся полной', () => {
  const now = 100 * DAY
  const ts = now - 2 * DAY
  const old = { type: 'like', ts: ts - 1 }
  const fresh = { type: 'skip', ts: ts + 1 }
  const out = onboardingWeightedEvents([old, fresh], ts, now)
  assert.equal(out[0].weightScale, 0)
  assert.equal(out[1].weightScale, undefined)
  assert.equal(old.weightScale, undefined, 'исходные события не мутируются')
})

test('onboardingWeightedEvents: через месяц старый вкус возвращается плавно', () => {
  const now = 100 * DAY
  const ts = now - 30 * DAY
  const scale = onboardingWeightScale(ts, now)
  assert.ok(Math.abs(scale - (1 - Math.exp(-23 / 14))) < 1e-9)
  const out = onboardingWeightedEvents([{ type: 'like', ts: ts - 1 }, { type: 'like', ts: ts }], ts, now)
  assert.equal(out[0].weightScale, scale)
  assert.equal(out[1].weightScale, undefined)
  assert.equal(onboardingWeightScale(0, now), 1)
  assert.equal(onboardingWeightScale(ts, ts + 7 * DAY), 0)
})
