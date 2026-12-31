import test from 'node:test'
import assert from 'node:assert/strict'
import { alchemyVector, slerpVec, pathWaypoints } from './wave-lab.mjs'

const approx = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, a + ' != ' + b)

test('алхимия: плюсы складываются, минусы вычитаются и результат единичной длины', () => {
  const v = alchemyVector([[1, 0], [1, 0]], [[0, 1]], { negativeWeight: 0.6 })
  // [1,0] - 0.6*[0,1] = [1,-0.6], затем нормировка; важно направление и длина.
  approx(v[1] / v[0], -0.6)
  approx(Math.hypot(v[0], v[1]), 1)
})

test('алхимия: без плюсов не собирается, минусы без плюсов игнорируются', () => {
  assert.equal(alchemyVector([], [[1, 0]]), null)
  const v = alchemyVector([[0, 1]], [])
  approx(v[0], 0)
  approx(v[1], 1)
})

test('алхимия: полное взаимное гашение откатывается к среднему плюсов', () => {
  const v = alchemyVector([[1, 0]], [[1, 0]], { negativeWeight: 1 })
  approx(v[0], 1)
  approx(v[1], 0)
})

test('slerp: концы совпадают с входными векторами, середина — между ними', () => {
  const a = [1, 0]
  const b = [0, 1]
  assert.deepEqual(slerpVec(a, b, 0).map((x) => Math.round(x * 1e6) / 1e6), [1, 0])
  assert.deepEqual(slerpVec(a, b, 1).map((x) => Math.round(x * 1e6) / 1e6), [0, 1])
  const mid = slerpVec(a, b, 0.5)
  approx(mid[0], Math.SQRT1_2, 1e-5)
  approx(mid[1], Math.SQRT1_2, 1e-5)
})

test('slerp: противоположные и вырожденные векторы не дают NaN', () => {
  const v = slerpVec([1, 0], [-1, 0], 0.5)
  assert.equal(v.length, 2)
  assert.ok(v.every(Number.isFinite))
  assert.equal(slerpVec([1, 0], [1, 0, 0], 0.5), null)
  assert.equal(slerpVec(null, [1], 0.5), null)
})

test('путь: промежуточные точки идут по шагам без концов', () => {
  const pts = pathWaypoints([1, 0], [0, 1], 3)
  assert.equal(pts.length, 3)
  assert.ok(pts[0][0] > pts[1][0] && pts[1][0] > pts[2][0])
  assert.ok(pts[0][1] < pts[1][1] && pts[1][1] < pts[2][1])
  assert.equal(pathWaypoints([1, 0], [0, 1], 0).length, 0)
})
