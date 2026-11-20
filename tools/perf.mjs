// Метрики хаба: кольцевой буфер длительностей + перцентили. Чистая логика, без I/O — на ней тесты.
// Смысл: видеть p50/p95 волны и попадания кэшей, а не догадываться, «тормозит или кажется».

export function percentile(values, p) {
  if (!values || !values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx] * 10) / 10;
}

export function makeTimings(cap = 300) {
  const buckets = new Map(); // name -> { values: [], n, slowest }
  const hit = (name) => {
    let b = buckets.get(name);
    if (!b) {
      b = { values: [], n: 0, slowest: 0, total: 0 };
      buckets.set(name, b);
    }
    return b;
  };

  return {
    record(name, ms) {
      const b = hit(name);
      const v = Number(ms) || 0;
      b.values.push(v);
      if (b.values.length > cap) b.values.shift();
      b.n += 1;
      b.total += v;
      if (v > b.slowest) b.slowest = Math.round(v * 10) / 10;
    },
    stats(name) {
      const b = buckets.get(name);
      if (!b || !b.n) return { n: 0, p50: 0, p95: 0, avg: 0, slowest: 0 };
      return {
        n: b.n,
        p50: percentile(b.values, 50),
        p95: percentile(b.values, 95),
        avg: Math.round((b.total / b.n) * 10) / 10,
        slowest: b.slowest,
      };
    },
    snapshot() {
      const out = {};
      for (const name of buckets.keys()) out[name] = this.stats(name);
      return out;
    },
  };
}

/** Сколько занимает каталог векторов в памяти при 512 float32 на трек. */
export function matrixBytes(vectors, dim = 512) {
  return Number(vectors || 0) * dim * 4;
}

export function humanBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n > 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} ГБ`;
  if (n > 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1)} МБ`;
  return `${Math.round(n / 1024)} КБ`;
}
