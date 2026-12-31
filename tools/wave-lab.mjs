/**
 * Лаборатория волны: алхимия (сложить/вычесть звучание) и путь между треками.
 *
 * Только математика над готовыми векторами эмбеддера — без I/O, чтобы
 * проверяться тестом и не тянуть модель. Векторы сырые (как их отдаёт
 * resolveSeedVector); центрирование делает ранжировщик, как для обычного сида.
 */

function norm(v) {
  let s = 0
  for (let i = 0; i < v.length; i++) s += v[i] * v[i]
  return Math.sqrt(s)
}

function unit(v) {
  const n = norm(v)
  if (!(n > 1e-9)) return null
  return v.map((x) => x / n)
}

const sameDim = (list) => {
  const ok = (Array.isArray(list) ? list : []).filter((v) => v && v.length > 0 && v.every(Number.isFinite))
  if (!ok.length) return []
  const dim = ok[0].length
  return ok.filter((v) => v.length === dim)
}

/**
 * Вектор «вкуса из треков»: среднее плюсов минус доля минусов.
 * Каждый трек сначала нормируется, иначе длинный громкий трек перебивал бы
 * остальные. Если минусы погасили вектор в ноль — честно возвращаем плюсы.
 */
export function alchemyVector(plus = [], minus = [], { negativeWeight = 0.6 } = {}) {
  const pos = sameDim(plus).map(unit).filter(Boolean)
  const neg = sameDim(minus).filter((v) => v.length === pos[0]?.length).map(unit).filter(Boolean)
  if (!pos.length) return null
  const dim = pos[0].length
  const acc = new Array(dim).fill(0)
  for (const v of pos) for (let i = 0; i < dim; i++) acc[i] += v[i] / pos.length
  const posVec = acc.slice()
  const w = Math.max(0, Math.min(1, Number(negativeWeight) || 0))
  if (neg.length && w > 0) {
    for (const v of neg) for (let i = 0; i < dim; i++) acc[i] -= (w * v[i]) / neg.length
  }
  const out = unit(acc)
  if (out) return out
  return unit(posVec)
}

/** Сферическая интерполяция двух векторов одной длины; t в [0,1]. */
export function slerpVec(a, b, t) {
  if (!Array.isArray(a) || !Array.isArray(b) || !a.length || a.length !== b.length) return null
  if (!a.every(Number.isFinite) || !b.every(Number.isFinite)) return null
  const ua = unit(a)
  const ub = unit(b)
  if (!ua || !ub) return null
  const k = Math.max(0, Math.min(1, Number(t) || 0))
  let dot = 0
  for (let i = 0; i < ua.length; i++) dot += ua[i] * ub[i]
  dot = Math.max(-1, Math.min(1, dot))
  if (dot > 0.9995 || dot < -0.9995) {
    // Почти совпали (или противоположны — тогда середина не определена):
    // линейная смесь с нормировкой, без деления на zero sin(theta).
    const acc = ua.map((x, i) => x * (1 - k) + ub[i] * k)
    return unit(acc) || ua
  }
  const theta = Math.acos(dot)
  const sinT = Math.sin(theta)
  const wa = Math.sin((1 - k) * theta) / sinT
  const wb = Math.sin(k * theta) / sinT
  return ua.map((x, i) => x * wa + ub[i] * wb)
}

/** Промежуточные точки пути A→B без самих концов. */
export function pathWaypoints(a, b, steps = 6) {
  const n = Math.max(0, Math.min(24, Math.floor(Number(steps) || 0)))
  const out = []
  for (let i = 1; i <= n; i++) {
    const v = slerpVec(a, b, i / (n + 1))
    if (v) out.push(v)
  }
  return out
}
