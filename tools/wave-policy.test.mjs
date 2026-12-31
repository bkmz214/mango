import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openCatalog, upsertTrack, setVector } from './catalog.mjs'
import { planSlots, policySession, stableClusters, sampleBeta, mulberry32, armKeyFor, armPosterior, updateArm, rewardForEvent, rankPolicyWave } from './wave-policy.mjs'

const DAY = 86400000

test('planSlots: сумма слотов равна limit, есть ядро/сессия/исследование', () => {
  const clusters = [
    { id: 'c1', share: 0.6, vec: [1, 0, 0, 0] },
    { id: 'c2', share: 0.3, vec: [0, 1, 0, 0] },
    { id: 'c3', share: 0.1, vec: [0, 0, 1, 0] },
  ]
  const session = { active: true, weight: 0.4, vec: [0, 1, 0, 0] }
  const plan = planSlots({ limit: 24, clusters, session, novelty: 0.3, salt: 7, now: DAY })
  assert.equal(plan.ordered.length, 24)
  assert.equal(plan.nCore + plan.nSession + plan.nExplore, 24)
  assert.equal(plan.nSession, 3)
  assert.equal(plan.nExplore, 4)
  assert.equal(plan.quotas.reduce((s, q) => s + q.count, 0), plan.nCore)
  assert.ok(plan.quotas.every((q) => q.count >= 1), 'каждому направлению минимум один слот')
  const top = plan.quotas.find((q) => q.id === 'c1')
  assert.ok(top.count <= Math.floor(plan.nCore * 0.55) + 1, 'топ-кластер ограничен по доле')
  // Первые три слота — ядро разных направлений, без «каши» из сессии/эксплора.
  assert.deepEqual(plan.ordered.slice(0, 3).map((s) => s.kind), ['cluster', 'cluster', 'cluster'])
  assert.equal(new Set(plan.ordered.slice(0, 3).map((s) => s.clusterId)).size, 3)
  assert.ok(plan.ordered.some((s) => s.kind === 'session'))
  assert.ok(plan.ordered.some((s) => s.kind === 'explore'))
  // Тот же salt — тот же план; другой salt не обязан совпадать, но структура та же.
  assert.deepEqual(
    plan.ordered.map((s) => s.armKey),
    planSlots({ limit: 24, clusters, session, novelty: 0.3, salt: 7, now: DAY }).ordered.map((s) => s.armKey),
  )
})

test('planSlots: при двух кластерах 90/10 слабый не получает половину только из-за потолка', () => {
  const plan = planSlots({
    limit: 24,
    clusters: [{ id: 'a', share: 0.9, vec: [1, 0] }, { id: 'b', share: 0.1, vec: [0, 1] }],
    novelty: 0.3, salt: 3, now: DAY,
  })
  const a = plan.quotas.find((q) => q.id === 'a').count
  const b = plan.quotas.find((q) => q.id === 'b').count
  assert.ok(a > b, `сильный кластер больше: ${a} vs ${b}`)
  assert.ok(a <= Math.ceil(plan.nCore * 0.55) + 1)
})

test('beta-бандит: приор, обновление, затухание и детерминизм ГПСЧ', () => {
  const rng = mulberry32(42)
  for (let i = 0; i < 50; i += 1) {
    const x = sampleBeta(2.2, 3.4, rng)
    assert.ok(x >= 0 && x <= 1)
  }
  const now = 100 * DAY
  const arms = {}
  const key = armKeyFor({ clusterId: 'c1', bucket: 'core', source: 'catalog' })
  const before = armPosterior(undefined, 0.5, now)
  assert.equal(before.a, 2)
  assert.equal(before.b, 2)
  updateArm(arms, key, 0.5, 1, now)
  assert.equal(arms[key].s, 1)
  assert.equal(arms[key].f, 0)
  // Через две недели старый исход весит вдвое меньше.
  updateArm(arms, key, 0.5, 0, now + 14 * DAY)
  assert.ok(arms[key].s < 0.5001 && arms[key].s > 0.49, 's затух до половины')
  assert.equal(arms[key].f, 1)
  const post = armPosterior(arms[key], 0.5, now + 14 * DAY)
  // Приор силы 4 при среднем 0.5 — это 2/2; после затухания остаётся 0.5 успеха.
  assert.ok(post.a > 2.4 && post.a < 2.6)
  assert.ok(post.b > 2.9 && post.b < 3.1)
})

test('rewardForEvent: лайк/дослушивание — 1, ранний скип — 0, поздний — нейтрален', () => {
  assert.equal(rewardForEvent({ type: 'like' }), 1)
  assert.equal(rewardForEvent({ type: 'finish', pos: 90, dur: 100 }), 1)
  assert.equal(rewardForEvent({ type: 'skip', pos: 2, dur: 200 }), 0)
  assert.equal(rewardForEvent({ type: 'skip', pos: 60, dur: 200 }), 0.25)
  assert.equal(rewardForEvent({ type: 'skip', pos: 150, dur: 200 }), null)
  assert.equal(rewardForEvent({ type: 'skip', pos: 2, dur: 200, technical: true }), null)
  assert.equal(rewardForEvent({ type: 'like', preview: true }), null)
  assert.equal(rewardForEvent({ type: 'start', pos: 0 }), null)
})

test('policySession: лайк-скип не штрафуется, частичное прослушивание — слабое принятие', () => {
  const v = (x) => [x, 0, 0, 0]
  const now = 10 * DAY
  const row = (over) => ({ ts: now - 1000, track: 'a|t', vec: v(1), artist: 'A', title: 'T', type: 'start', weight: 0, pos: 0, dur: 200, ...over })
  const rows = [
    // Лайк и последующий skip того же трека: skip должен игнорироваться.
    row({ track: 'a|liked', artist: 'A', title: 'Liked', type: 'like', weight: 2, ts: now - 60000 }),
    row({ track: 'a|liked', artist: 'A', title: 'Liked', type: 'skip', weight: -0.05, pos: 6, dur: 200, quickSkip: false, ts: now - 55000 }),
    // Ранний скип — отказ.
    row({ track: 'b|quick', artist: 'B', title: 'Quick', type: 'skip', weight: -0.05, pos: 2, dur: 200, quickSkip: true, ts: now - 30000 }),
    // 25 секунд из 200 — слабое принятие (12+ с).
    row({ track: 'c|partial', artist: 'C', title: 'Partial', type: 'skip', weight: -0.05, pos: 25, dur: 200, quickSkip: false, ts: now - 20000 }),
    row({ track: 'd|finish', artist: 'D', title: 'Finish', type: 'finish', weight: 0.9, pos: 180, dur: 200, ts: now - 10000 }),
  ]
  const s = policySession(rows, { now, likedKeys: new Set(['a|liked']) })
  assert.equal(s.active, true)
  assert.equal(s.strong, 2, 'лайк и дослушивание')
  assert.equal(s.weak, 1, 'частичное прослушивание')
  assert.equal(s.quickSkips, 1, 'скип после лайка не считается')
  assert.equal(s.rejected, 1)
  assert.ok(s.vec && s.vec.length === 4)
  assert.ok(s.avoidVec && s.avoidVec.length === 4, 'быстрый скип даёт avoidVec')
  assert.ok(s.weight > 0.2)
})

test('policySession: только быстрые скипы — сессия не активна, но avoidVec собран', () => {
  const now = 10 * DAY
  const rows = [
    { ts: now - 3000, track: 'b|one', vec: [1, 0, 0, 0], artist: 'B', title: 'One', type: 'skip', weight: -0.05, pos: 1, dur: 200, quickSkip: true },
    { ts: now - 2000, track: 'c|two', vec: [0, 1, 0, 0], artist: 'C', title: 'Two', type: 'skip', weight: -0.05, pos: 3, dur: 200, quickSkip: true },
    { ts: now - 1000, track: 'd|three', vec: [0, 0, 1, 0], artist: 'D', title: 'Three', type: 'start', weight: 0, pos: 0, dur: 200 },
  ]
  const s = policySession(rows, { now })
  assert.equal(s.active, false)
  assert.equal(s.quickSkips, 2)
  assert.ok(s.avoidVec)
  assert.ok(s.vec == null)
})

test('stableClusters: id сохраняются между запросами при небольшом сдвиге и не путаются', () => {
  const state = { clusters: [], nextClusterId: 1 }
  const first = stableClusters([
    { share: 0.7, evidence: 10, vec: [1, 0, 0] },
    { share: 0.3, evidence: 4, vec: [0, 1, 0] },
  ], state, DAY)
  assert.deepEqual(first.map((c) => c.id), ['c1', 'c2'])
  // Второй запрос: направления поменялись местами по весу, чуть сдвинулись.
  const second = stableClusters([
    { share: 0.4, evidence: 5, vec: [0.01, 1, 0] },
    { share: 0.6, evidence: 11, vec: [1, 0.01, 0] },
  ], state, 2 * DAY)
  assert.deepEqual(second.map((c) => c.id), ['c1', 'c2'])
  assert.ok(!second.some((c) => c.isNew))
  // Третье направление — новый id.
  const third = stableClusters([
    { share: 0.5, evidence: 10, vec: [1, 0, 0] },
    { share: 0.3, evidence: 5, vec: [0, 0, 1] },
    { share: 0.2, evidence: 3, vec: [0, 1, 0] },
  ], state, 3 * DAY)
  assert.equal(third.find((c) => c.vec[2] === 1).id, 'c3')
  assert.equal(third.find((c) => c.vec[0] === 1).id, 'c1')
})

test('rankPolicyWave: квоты, разные кластеры в голове, арм у каждого слота, без дублей', () => {
  const db = openCatalog(':memory:')
  try {
    // Симметричное облако вокруг нуля: центрирование не меняет направления.
    const add = (artist, title, vec) => {
      const { id } = upsertTrack(db, { artist, title, preview_url: `http://e/${encodeURIComponent(title)}.mp3` })
      setVector(db, id, vec, 'test')
      return id
    }
    for (let a = 0; a < 3; a += 1) {
      for (let t = 0; t < 2; t += 1) add(`Alpha ${a}`, `A${a}-${t}`, [1, 0, 0, 0])
      for (let t = 0; t < 2; t += 1) add(`Beta ${a}`, `B${a}-${t}`, [-1, 0, 0, 0])
    }
    const state = { arms: {}, clusters: [], nextClusterId: 1 }
    const clusters = [
      { vec: [1, 0, 0, 0], share: 0.6, evidence: 8, topArtists: ['Alpha 0'] },
      { vec: [-1, 0, 0, 0], share: 0.4, evidence: 5, topArtists: ['Beta 0'] },
    ]
    const res = rankPolicyWave({
      db, clusters, state, limit: 10, novelty: 0.3, salt: 11, now: 10 * DAY,
      baseOptions: { excludeIds: new Set(), perArtist: 2, artistTuning: new Map() },
    })
    assert.equal(res.rows.length, 10)
    assert.equal(new Set(res.rows.map((r) => r.id)).size, 10, 'без дублей')
    assert.equal(new Set(res.rows.map((r) => r.arm.clusterId)).size, 2, 'оба направления попали в выдачу')
    assert.ok(res.rows.every((r) => r.arm && r.arm.armKey && ['core', 'explore'].includes(r.arm.bucket)))
    assert.ok(res.rows.filter((r) => r.arm.bucket === 'explore').length >= 1, 'есть слоты исследования')
    assert.ok(res.rows.every((r) => typeof r.reason === 'string' && r.reason.length), 'у слота есть понятная причина')
    assert.equal(res.rows.find((r) => r.arm.bucket === 'explore').why?.mode, 'explore')
    assert.equal(res.rows.find((r) => r.arm.bucket === 'core').why?.mode, 'core')
    const perArtist = new Map()
    for (const r of res.rows) perArtist.set(r.artist, (perArtist.get(r.artist) || 0) + 1)
    assert.ok([...perArtist.values()].every((n) => n <= 2), 'не больше 2 треков на артиста')
    assert.equal(res.summary.v, 2)
    assert.ok(res.summary.clusters.every((c) => /^c\d+$/.test(c.id)))
    assert.ok(state.clusters.length === 2, 'кластеры сохранены в состоянии для бандита')
    // Тот же salt — те же id и то же назначение рук.
    const again = rankPolicyWave({
      db, clusters, state, limit: 10, novelty: 0.3, salt: 11, now: 10 * DAY,
      baseOptions: { excludeIds: new Set(), perArtist: 2, artistTuning: new Map() },
    })
    assert.deepEqual(again.rows.map((r) => [r.id, r.arm.armKey]), res.rows.map((r) => [r.id, r.arm.armKey]))
  } finally { db.close() }
})

test('stableClusters: сырые доли нормализуются в сумму 1, topArtists сохраняются', () => {
  const state = { clusters: [], nextClusterId: 1 }
  const out = stableClusters([
    { share: 78.3, vec: [1, 0, 0, 0], evidence: 10, topArtists: ['UdieNnx'] },
    { share: 31.1, vec: [0, 1, 0, 0], evidence: 5, topArtists: ['Astxr'] },
    { share: 25.1, vec: [0, 0, 1, 0], evidence: 4, topArtists: ['MUPP'] },
    { share: 23.4, vec: [0, 0, 0, 1], evidence: 3, topArtists: ['NCTS'] },
  ], state, DAY)
  const sum = out.reduce((s, c) => s + c.share, 0)
  assert.ok(Math.abs(sum - 1) < 1e-9, 'сумма долей = 1, а не 158: ' + sum)
  assert.ok(Math.abs(out[0].share - 78.3 / 157.9) < 1e-4)
  assert.deepEqual(out.map((c) => c.topArtists[0]), ['UdieNnx', 'Astxr', 'MUPP', 'NCTS'])
  assert.equal(state.clusters.reduce((s, c) => s + c.share, 0), 1, 'состояние хранит уже нормализованные доли')
})

test('policySession: один лайк остаётся активной сессией даже при пяти быстрых скипах', () => {
  const now = 10 * DAY
  const rows = [
    { ts: now - 50000, track: 'ok|one', vec: [1, 0, 0, 0], artist: 'OK', title: 'One', type: 'like', weight: 2 },
  ]
  for (let i = 1; i <= 5; i += 1) {
    rows.push({ ts: now - 40000 + i * 1000, track: `no|${i}`, vec: [1, 0.2, 0, 0], artist: 'No', title: 'Skip ' + i, type: 'skip', weight: -0.05, pos: 2, dur: 200, quickSkip: true })
  }
  const s = policySession(rows, { now })
  assert.equal(s.strong, 1)
  assert.equal(s.rejected, 5)
  assert.ok(s.active, 'лайк не должен выключаться из-за серии скипов')
  assert.ok(s.weight > 0 && s.vec)
  assert.ok(s.steered, 'скипы мягко корректируют сессию')
})

test('planSlots: при 4 направлениях потолок топ-кластера — 45% ядра', () => {
  const clusters = [
    { id: 'c1', share: 0.48, vec: [1, 0, 0, 0] },
    { id: 'c2', share: 0.20, vec: [0, 1, 0, 0] },
    { id: 'c3', share: 0.17, vec: [0, 0, 1, 0] },
    { id: 'c4', share: 0.15, vec: [0, 0, 0, 1] },
  ]
  const plan = planSlots({ limit: 24, clusters, novelty: 0.3, salt: 5, now: DAY })
  const top = plan.quotas.find((q) => q.id === 'c1').count
  assert.ok(top <= Math.floor(plan.nCore * 0.45), `топ ${top} из ${plan.nCore}`)
  assert.equal(plan.quotas.reduce((s, q) => s + q.count, 0), plan.nCore)
})
