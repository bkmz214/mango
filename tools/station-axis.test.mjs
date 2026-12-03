import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  calmAxis, heavyAxis, negateAxis, orthogonalAxis, rankedByAxis,
  energyAt, blendAxis, HEAVY_GENRES, CALM_GENRES, MIN_ANCHORS,
} from './energy-axis.mjs';

/**
 * Матрица в том же виде, что отдаёт vector-cache.matrixFor: строки уже
 * центрированы и нормированы. dim=4, чтобы развести направления глазами.
 *
 * Тяжёлые якоря намеренно НЕ ортогональны спокойным: на реальном каталоге
 * косинус между «против спокойного» и «тяжёлым» равен +0.28, и именно эта
 * примесь — причина, по которой «Вечеринка» набирала хардтекк. Ортогональная
 * синтетика этот баг не воспроизводит и проверять на ней нечего.
 */
const HEAVY_VEC = [-0.3, 0.95, 0, 0];

function makeMatrix(rows) {
  const dim = 4;
  const count = rows.length;
  const mat = new Float32Array(count * dim);
  const meta = new Array(count);
  for (let i = 0; i < count; i += 1) {
    const v = rows[i].vec;
    let n = 0;
    for (const x of v) n += x * x;
    n = Math.sqrt(n) || 1;
    for (let k = 0; k < dim; k += 1) mat[i * dim + k] = v[k] / n;
    meta[i] = { id: i + 1, artist: rows[i].artist || 'A' + i, title: 'T' + i, genre: rows[i].genre || '' };
  }
  return { mat, dim, count, meta, centered: true, mean: new Float64Array(dim) };
}

const CALM = (genre) => ({ vec: [1, 0, 0, 0], genre });
const HEAVY = (genre) => ({ vec: HEAVY_VEC, genre });
const NEUTRAL = (genre) => ({ vec: [0, 0, 1, 0], genre });

const dot = (a, b) => {
  let s = 0;
  for (let k = 0; k < a.length; k += 1) s += a[k] * b[k];
  return s;
};

/** Восемь якорей каждого вида — ровно порог MIN_ANCHORS. */
const calmRows = [
  CALM('Ambient'), CALM('New Age'), CALM('Easy Listening'), CALM('Lounge'),
  CALM('Classical'), CALM('Instrumental'), CALM('Piano'), CALM('Downtempo'),
];
const heavyRows = [
  HEAVY('Metal'), HEAVY('Hard Rock'), HEAVY('Hardcore'), HEAVY('Metal'),
  HEAVY('Hard Rock'), HEAVY('Hardcore'), HEAVY('Metal'), HEAVY('Hardcore'),
];
const neutralRows = [NEUTRAL('Pop'), NEUTRAL('Dance'), NEUTRAL('Hip-Hop/Rap'), NEUTRAL('Rock')];

const full = () => makeMatrix([...calmRows, ...heavyRows, ...neutralRows]);

test('heavyAxis: направление строится из тяжёлых жанров', () => {
  const m = full();
  const axis = heavyAxis(m);
  assert.ok(axis, 'ось должна построиться');
  assert.ok(energyAt(m, axis, 8) > 0.99, 'якорь металла должен быть самым тяжёлым');
  // Спокойный якорь лежит с другой стороны: на реальном каталоге косинус -0.28,
  // то есть спокойное не «нулевое» по тяжести, а слегка антитяжёлое.
  assert.ok(energyAt(m, axis, 0) < 0, 'спокойное не должно быть тяжёлым');
});

test('heavyAxis и calmAxis — разные направления, а не одно с минусом', () => {
  const m = full();
  const heavy = heavyAxis(m);
  const calm = calmAxis(m);
  const c = dot(heavy, calm);
  assert.ok(Math.abs(c) < 0.9, `направления не должны совпадать, косинус ${c}`);
  assert.notDeepEqual(Array.from(heavy), Array.from(negateAxis(calm)), 'не точная противоположность');
});

test('heavyAxis: мало якорей — null, а не случайный центроид', () => {
  const few = makeMatrix([HEAVY('Metal'), HEAVY('Metal'), HEAVY('Hardcore'), ...neutralRows]);
  assert.ok(few.count > 0);
  assert.equal(heavyAxis(few), null, `якорей меньше MIN_ANCHORS=${MIN_ANCHORS}`);
});

test('heavyAxis: пустая и битая матрица не падают', () => {
  assert.equal(heavyAxis(null), null);
  assert.equal(heavyAxis({}), null);
  assert.equal(heavyAxis({ mat: null, dim: 0, count: 0, meta: [] }), null);
});

test('negateAxis: разворачивает направление и остаётся единичным', () => {
  const m = full();
  const calm = calmAxis(m);
  const loud = negateAxis(calm);
  for (let k = 0; k < m.dim; k += 1) assert.equal(loud[k], -calm[k]);
  let norm = 0;
  for (let k = 0; k < m.dim; k += 1) norm += loud[k] * loud[k];
  assert.ok(Math.abs(Math.sqrt(norm) - 1) < 1e-6, 'длина должна остаться 1');
  assert.equal(negateAxis(null), null);
  assert.equal(negateAxis([]), null);
});

test('orthogonalAxis: убирает составляющую второго направления', () => {
  const m = full();
  const calm = calmAxis(m);
  const heavy = heavyAxis(m);
  const party = orthogonalAxis(negateAxis(calm), heavy);
  assert.ok(party, 'ось должна построиться');
  let norm = 0;
  for (let k = 0; k < m.dim; k += 1) norm += party[k] * party[k];
  assert.ok(Math.abs(dot(party, heavy)) < 1e-5, `примесь тяжёлого должна исчезнуть, осталось ${dot(party, heavy)}`);
  assert.ok(Math.abs(Math.sqrt(norm) - 1) < 1e-6, 'длина должна быть 1');
  // «Энергичное» осталось: ось всё ещё смотрит против спокойного.
  assert.ok(party[0] < -0.5, 'направление не должно развернуться');
});

test('orthogonalAxis: strength увеличивает отрыв танцевального от жёсткого', () => {
  // Ровно тот случай, из-за которого «Вечеринка» играла хардтекк: хардтекк
  // помечен Dance, поэтому ось тяжести его не видит напрямую, и разница
  // набирается только запасом вычитания.
  const rows = [
    ...calmRows, ...heavyRows,
    { vec: [-1, 0.3, 0, 0], genre: 'Dance', artist: 'Hardtekk' },
    { vec: [-1, -0.4, 0, 0], genre: 'Dance', artist: 'EDM' },
    ...neutralRows,
  ];
  const m = makeMatrix(rows);
  const loud = negateAxis(calmAxis(m));
  const heavy = heavyAxis(m);
  const at = (x, i) => {
    const off = i * m.dim;
    let s = 0;
    for (let k = 0; k < m.dim; k += 1) s += x[k] * m.mat[off + k];
    return s;
  };
  const iHard = m.meta.findIndex((r) => r.artist === 'Hardtekk');
  const iEdm = m.meta.findIndex((r) => r.artist === 'EDM');
  const marginOf = (strength) => {
    const axis = orthogonalAxis(loud, heavy, { strength });
    return at(axis, iEdm) - at(axis, iHard);
  };
  const soft = marginOf(1);
  const hard = marginOf(3);
  assert.ok(soft > 0, 'уже при strength 1 танцевальное впереди');
  assert.ok(hard > soft, `запас должен расти: strength 1 → ${soft}, strength 3 → ${hard}`);
});

test('orthogonalAxis: вырожденные входы дают null, а не NaN', () => {
  const m = full();
  const axis = calmAxis(m);
  assert.equal(orthogonalAxis(null, axis), null);
  assert.equal(orthogonalAxis(axis, null), null);
  assert.equal(orthogonalAxis([], axis), null);
  assert.equal(orthogonalAxis(axis, [1, 0]), null, 'разная длина');
  assert.equal(orthogonalAxis(axis, axis), null, 'b совпадает с a — нулевой остаток');
});

test('orthogonalAxis: «энергичный, но тяжёлый» трек не выходит на первое место', () => {
  const rows = [
    ...calmRows, ...heavyRows,
    { vec: [-1, 0.3, 0, 0], genre: 'Dance', artist: 'Hardtekk' },
    { vec: [-1, -0.4, 0, 0], genre: 'Dance', artist: 'EDM' },
    ...neutralRows,
  ];
  const m = makeMatrix(rows);
  const party = orthogonalAxis(negateAxis(calmAxis(m)), heavyAxis(m), { strength: 3 });
  const ranked = rankedByAxis(m, party, { limit: m.count });
  const hardtekkAt = ranked.findIndex((x) => m.meta[x.i].artist === 'Hardtekk');
  const edmAt = ranked.findIndex((x) => m.meta[x.i].artist === 'EDM');
  assert.equal(m.meta[ranked[0].i].artist, 'EDM', 'первым должен идти танцевальный трек');
  assert.ok(edmAt < hardtekkAt, 'EDM выше хардтекка');
});

test('rankedByAxis: по убыванию и с ограничением длины', () => {
  const m = full();
  const heavy = heavyAxis(m);
  const ranked = rankedByAxis(m, heavy, { limit: 5 });
  assert.equal(ranked.length, 5);
  for (let k = 1; k < ranked.length; k += 1) {
    assert.ok(ranked[k - 1].energy >= ranked[k].energy, 'порядок по убыванию');
  }
  const top = Math.max(...Array.from({ length: m.count }, (_, i) => energyAt(m, heavy, i)));
  assert.equal(ranked[0].energy, top);
});

test('rankedByAxis: без оси или матрицы — пустой список', () => {
  assert.deepEqual(rankedByAxis(null, null), []);
  assert.deepEqual(rankedByAxis(full(), null), []);
});

test('HEAVY_GENRES не пересекается с CALM_GENRES', () => {
  // Пересечение развернуло бы обе оси: трек-якорь тянул бы и «тихо», и «жёстко».
  for (const g of HEAVY_GENRES) {
    assert.ok(!CALM_GENRES.includes(g), `${g} не может быть якорем обоих направлений`);
  }
});

test('HEAVY_GENRES не содержит жанров, которые в каталоге врут', () => {
  // Rock и Alternative — это Blur, Foals, The Kooks, Kino, Mumiy Troll: с ними
  // «Тяжёлое» выдавало их вместо тяжёлого. Список короткий намеренно.
  for (const bad of ['rock', 'alternative', 'pop', 'dance', 'electronic']) {
    assert.ok(!HEAVY_GENRES.includes(bad), `${bad} не должен быть якорем тяжёлого`);
  }
  assert.ok(HEAVY_GENRES.includes('hardcore'), 'хардкор в этом каталоге — электронный хардстайл');
  assert.ok(HEAVY_GENRES.includes('metal'), 'раммштайн должен попадать в тяжёлое');
});

test('blendAxis: без событий станции ось не меняется вообще', () => {
  // Гарантия отсутствия регресса: у всех станций сейчас own=0, и правка
  // обязана быть неотличима от прежнего поведения.
  const axis = new Float32Array([0.6, 0.8, 0, 0]);
  const prof = new Float32Array([0.8, 0.6, 0, 0]);
  assert.equal(blendAxis(axis, prof, { evidence: 0 }), axis, 'тот же объект, не копия');
  assert.equal(blendAxis(axis, prof, {}), axis);
  assert.equal(blendAxis(axis, prof), axis);
});

test('blendAxis: события сдвигают ось в сторону профиля', () => {
  const axis = new Float32Array([1, 0, 0, 0]);
  const prof = new Float32Array([0, 1, 0, 0]);
  const before = dot(axis, prof);
  const after = dot(blendAxis(axis, prof, { evidence: 20 }), prof);
  assert.ok(after > before, `близость к профилю должна вырасти: ${before} → ${after}`);
});

test('blendAxis: вес памяти ограничен потолком', () => {
  const axis = new Float32Array([1, 0, 0, 0]);
  const prof = new Float32Array([0, 1, 0, 0]);
  const at30 = blendAxis(axis, prof, { evidence: 30 });
  const at300 = blendAxis(axis, prof, { evidence: 300 });
  // 300 событий не должны дать больше сдвига, чем потолок maxShare.
  assert.ok(Math.abs(dot(at30, prof) - dot(at300, prof)) < 1e-6, 'потолок достигнут уже к 30');
  const ceiling = blendAxis(axis, prof, { evidence: 999, maxShare: 0.2 });
  assert.ok(dot(ceiling, prof) < dot(at300, prof), 'меньший maxShare — меньший сдвиг');
});

test('blendAxis: ось не разворачивается даже при сильном профиле', () => {
  const axis = new Float32Array([1, 0, 0, 0]);
  // Профиль ровно напротив: максимально враждебный случай.
  const prof = new Float32Array([-1, 0, 0, 0]);
  const out = blendAxis(axis, prof, { evidence: 999, maxShare: 0.4 });
  assert.ok(out[0] > 0, 'направление оси должно сохраниться при maxShare < 0.5');
});

test('blendAxis: результат остаётся единичным вектором', () => {
  const axis = new Float32Array([0.6, 0.8, 0, 0]);
  const prof = new Float32Array([0, 0, 0.6, 0.8]);
  const out = blendAxis(axis, prof, { evidence: 15 });
  let norm = 0;
  for (const v of out) norm += v * v;
  assert.ok(Math.abs(Math.sqrt(norm) - 1) < 1e-6);
});

test('blendAxis: вырожденные входы не дают NaN', () => {
  const axis = new Float32Array([1, 0, 0, 0]);
  assert.equal(blendAxis(null, axis), null);
  assert.equal(blendAxis([], axis), null);
  // Профиль не той длины — возвращаем ось как есть, а не мусор.
  assert.equal(blendAxis(axis, new Float32Array([1, 0])), axis);
  assert.equal(blendAxis(axis, null), axis);
  // Отрицательный evidence не должен ничего ломать.
  assert.equal(blendAxis(axis, new Float32Array([0, 1, 0, 0]), { evidence: -5 }), axis);
});
