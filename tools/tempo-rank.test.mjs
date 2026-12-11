import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openCatalog, upsertTrack, setVector } from './catalog.mjs'
import { rankCatalog, TEMPO_BONUS_MAX, TEMPO_FILTER_BPM } from './wave-catalog.mjs'

/**
 * Темп как сигнал станции.
 *
 * Замер, ради которого это существует: «Для тренировки» с целевым темпом 150
 * стала попадать в допуск ±15% у 33 треков из 40 вместо 16, при пересечении
 * с прежней выдачей 57%. То есть темп уточнил порядок, а не заменил вкус.
 *
 * Тесты стерегут ровно то, что легко сломать незаметно:
 *   - добавка не перебивает косинус (иначе станция отдаёт случайное быстрое);
 *   - темп без карты не ломает выдачу;
 *   - сравнение терпит октаву (161 BPM — это «быстро», а не 80.5 «медленно»).
 */

function makeCatalog(n = 60) {
  const dir = mkdtempSync(join(tmpdir(), 'tempo-rank-'))
  const db = openCatalog(join(dir, 'catalog.db'))
  const ids = []
  for (let i = 0; i < n; i += 1) {
    const { id } = upsertTrack(db, {
      deezer_id: 'it:' + i,
      artist: 'Artist ' + (i % 12),
      title: 'Track ' + i,
      preview_url: 'http://p/' + i + '.m4a',
      popularity: i,
    })
    const v = new Float32Array(16)
    // Первая половина — «вкус» (векторы близки), вторая — далеко.
    for (let k = 0; k < 16; k += 1) v[k] = i < n / 2 ? Math.cos((k + 1) * 0.5) : Math.cos((k + 1) * 2.5)
    setVector(db, id, v)
    ids.push(id)
  }
  return { db, dir, ids }
}

const PROFILE = (() => {
  const v = new Float32Array(16)
  for (let k = 0; k < 16; k += 1) v[k] = Math.cos((k + 1) * 0.5)
  return v
})()

test('без карты темпов выдача та же, что и без сигнала', () => {
  const { db, dir } = makeCatalog()
  try {
    const a = rankCatalog(db, { profile: PROFILE, limit: 10, novelty: 0 })
    const b = rankCatalog(db, { profile: PROFILE, limit: 10, novelty: 0, tempoMults: null })
    assert.deepEqual(a.map((r) => r.title), b.map((r) => r.title))
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }) }
})

test('пустая карта темпов не ломает выдачу', () => {
  const { db, dir } = makeCatalog()
  try {
    const empty = new Map()
    empty.target = 150
    const res = rankCatalog(db, { profile: PROFILE, limit: 10, novelty: 0, tempoMults: empty })
    assert.equal(res.length, 10)
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }) }
})

test('близкий темп поднимает трек, далёкий — нет', () => {
  const { db, dir, ids } = makeCatalog()
  try {
    const base = rankCatalog(db, { profile: PROFILE, limit: 60, novelty: 0, perArtist: 99 })
    const withTempo = new Map()
    withTempo.target = 150
    // Всей первой половине («вкусу») ставим ровно целевой темп,
    // второй — заведомо далёкий (90 и 60).
    for (const id of ids.slice(0, 30)) withTempo.set(id, 150)
    for (const id of ids.slice(30)) withTempo.set(id, 90)
    const res = rankCatalog(db, { profile: PROFILE, limit: 60, novelty: 0, perArtist: 99, tempoMults: withTempo })
    // Порядок не должен перевернуться: вкус остаётся главным.
    const topBase = base.slice(0, 5).map((r) => r.title).sort()
    const topNew = res.slice(0, 5).map((r) => r.title).sort()
    assert.deepEqual(topNew, topBase, 'первые пять не должны смениться от добавки за темп')
    // Но добавка должна быть: у близких к цели оценка выше, чем без сигнала.
    const scoreOf = (list, title) => list.find((r) => r.title === title)?.score
    const near = base.find((r) => withTempo.get(r.id) === 150)
    if (near) {
      const before = scoreOf(base, near.title)
      const after = scoreOf(res, near.title)
      assert.ok(after >= before, 'близкий темп не должен опускать трек')
      assert.ok(after - before <= TEMPO_BONUS_MAX + 1e-9, 'добавка не может превышать потолок')
    }
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }) }
})

test('октава не мешает: 161 BPM считается близким к 150', () => {
  const { db, dir, ids } = makeCatalog()
  try {
    const exact = new Map()
    exact.target = 150
    const octave = new Map()
    octave.target = 150
    for (const id of ids.slice(0, 30)) { exact.set(id, 150); octave.set(id, 161) }
    for (const id of ids.slice(30)) { exact.set(id, 60); octave.set(id, 60) }
    const a = rankCatalog(db, { profile: PROFILE, limit: 20, novelty: 0, perArtist: 99, tempoMults: exact })
    const b = rankCatalog(db, { profile: PROFILE, limit: 20, novelty: 0, perArtist: 99, tempoMults: octave })
    // 161 против цели 150 — 7% ошибки, добавка почти такая же.
    const scoreA = a[0].score
    const scoreB = b[0].score
    assert.ok(Math.abs(scoreA - scoreB) < TEMPO_BONUS_MAX, 'октавная ошибка не должна менять выдачу вдребезги')
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }) }
})

test('потолок добавки невелик: сигнал уточняет, а не решает', () => {
  // Потолок задан явно, чтобы его случайно не подняли: при 0.2 станция
  // «Для тренировки» уже теряет вкус (замер: пересечение падало).
  assert.ok(TEMPO_BONUS_MAX <= 0.15, 'потолок выше 0.15 перебивает вкус')
  assert.ok(TEMPO_BONUS_MAX >= 0.05, 'потолок ниже 0.05 не сдвигает ничего')
})

// --- фильтр темпа: медленное в станцию-занятие не попадает ---
//
// Замер 2026-12-06, из-за которого это появилось: в «Для тренировки» (цель 150)
// 7 треков из 18 были на 88-123 bpm. Бонус при таком удалении даёт +0.015,
// то есть медленный трек проходит чистым вкусом. TEMPO_BONUS_MAX при этом
// остаётся 0.15 — фильтр это отдельный механизм, как жанры и эры.

test('tempoRange: медленные треки не попадают в выдачу', () => {
  const { db, dir, ids } = makeCatalog()
  try {
    const tempo = new Map()
    tempo.target = 150
    // Первая половина — ровно цель, вторая — 90 bpm (медленно вдвое).
    for (const id of ids.slice(0, 30)) tempo.set(id, 150)
    for (const id of ids.slice(30)) tempo.set(id, 90)
    const res = rankCatalog(db, { profile: PROFILE, limit: 60, novelty: 0, perArtist: 99, tempoMults: tempo, tempoRange: 35 })
    // Все, кто остался, должны быть близки к цели.
    for (const r of res) {
      const bpm = tempo.get(r.id)
      if (bpm > 0) {
        const d = Math.min(Math.abs(bpm * 0.5 - 150), Math.abs(bpm - 150), Math.abs(bpm * 2 - 150))
        assert.ok(d <= 35, `трек на ${bpm} bpm попал в выдачу при допуске 35`)
      }
    }
    assert.ok(res.length > 0, 'фильтр не должен опустошать выдачу целиком')
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }) }
})

test('tempoRange: без диапазона фильтр не работает', () => {
  const { db, dir, ids } = makeCatalog()
  try {
    const tempo = new Map()
    tempo.target = 150
    for (const id of ids.slice(0, 30)) tempo.set(id, 150)
    for (const id of ids.slice(30)) tempo.set(id, 90)
    const noFilter = rankCatalog(db, { profile: PROFILE, limit: 60, novelty: 0, perArtist: 99, tempoMults: tempo })
    const withFilter = rankCatalog(db, { profile: PROFILE, limit: 60, novelty: 0, perArtist: 99, tempoMults: tempo, tempoRange: 35 })
    assert.ok(withFilter.length <= noFilter.length, 'фильтр может только уменьшать выдачу')
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }) }
})

test('tempoRange: трек без замера темпа не отбрасывается', () => {
  const { db, dir, ids } = makeCatalog()
  try {
    const tempo = new Map()
    tempo.target = 150
    // Только у части треков есть темп — остальные «неизвестны».
    for (const id of ids.slice(0, 5)) tempo.set(id, 150)
    const res = rankCatalog(db, { profile: PROFILE, limit: 20, novelty: 0, perArtist: 99, tempoMults: tempo, tempoRange: 35 })
    // Неизвестность — не повод молчать: треки без темпа проходят.
    const unknown = res.filter((r) => !tempo.has(r.id))
    assert.ok(unknown.length > 0, 'треки без замера темпа должны проходить фильтр')
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }) }
})

test('tempoRange: октава учитывается — 74 bpm это и 148', () => {
  const { db, dir, ids } = makeCatalog()
  try {
    const tempo = new Map()
    tempo.target = 150
    // 74 bpm вдвое медленнее цели, но 74*2 = 148 — почти точно.
    for (const id of ids) tempo.set(id, 74)
    const res = rankCatalog(db, { profile: PROFILE, limit: 10, novelty: 0, perArtist: 99, tempoMults: tempo, tempoRange: 10 })
    // Без октавной поправки всё бы отфильтровалось и выдача опустела.
    assert.ok(res.length > 0, 'октавная поправка должна сохранить 74 bpm при цели 150')
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }) }
})

test('tempoRange: пустая карта темпа не ломает выдачу', () => {
  const { db, dir } = makeCatalog()
  try {
    const empty = new Map()
    empty.target = 150
    const res = rankCatalog(db, { profile: PROFILE, limit: 10, novelty: 0, tempoMults: empty, tempoRange: 35 })
    assert.equal(res.length, 10, 'без данных о темпе фильтр не должен ничего отбрасывать')
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }) }
})

test('TEMPO_FILTER_BPM: разумный диапазон', () => {
  // Меньше 10 — станция начнёт пустеть: темп меряется с ошибкой.
  // Больше 60 — фильтр перестаёт отличать тренировку от сна.
  assert.ok(TEMPO_FILTER_BPM >= 10, 'слишком узкий допуск: станция опустеет')
  assert.ok(TEMPO_FILTER_BPM <= 60, 'слишком широкий допуск: фильтр бесполезен')
})

test('TEMPO_BONUS_MAX не тронут фильтром', () => {
  // CONSTRAINTS: выше 0.15 станция теряет вкус. Фильтр добавлен отдельно
  // именно для того, чтобы этот потолок не пришлось поднимать.
  assert.equal(TEMPO_BONUS_MAX, 0.15)
})

// --- абсолютная нижняя граница: спокойное в станцию «быстрее» не попадает ---
//
// Замер 2026-12-11: при цели 150 и допуске 35 октавное свёртывание пускало
// спокойные 60 BPM как «120 при удвоении» (|120 − 150| = 30 ≤ 35). В «Для
// тренировки» так приходило 20 % выдачи, p10 темпа 84 BPM. Свёртка при этом
// нужна: 161 BPM быстрого хардкора иначе выглядел бы медленным. Поэтому
// граница не отменяет свёртку, а стоит ПЕРЕД ней.

test('tempoMinBpm: спокойные 60 BPM не проходят в станцию с целью 150', () => {
  const { db, dir, ids } = makeCatalog()
  try {
    const tempo = new Map()
    tempo.target = 150
    // Половина — ровно цель, половина — 60 BPM: формально 120 при удвоении,
    // фактически спокойный трек.
    for (const id of ids.slice(0, 30)) tempo.set(id, 150)
    for (const id of ids.slice(30)) tempo.set(id, 60)
    const res = rankCatalog(db, {
      profile: PROFILE, limit: 60, novelty: 0, perArtist: 99,
      tempoMults: tempo, tempoRange: 35, tempoMinBpm: 110,
    })
    assert.ok(res.length > 0, 'граница не должна опустошать выдачу')
    for (const r of res) {
      const bpm = tempo.get(r.id)
      if (bpm > 0) assert.ok(bpm >= 110, `трек на ${bpm} BPM прошёл нижнюю границу 110`)
    }
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }) }
})

test('tempoMinBpm: без границы свёртка по-прежнему пропускает 60 BPM (старое поведение)', () => {
  // Тест фиксирует именно то, что было дырой: без tempoMinBpm 60 BPM
  // проходит. Если однажды свёртку уберут целиком, этот тест упадёт и
  // заставит переписать комментарий в wave-catalog.mjs, а не молча разойтись.
  const { db, dir, ids } = makeCatalog()
  try {
    const tempo = new Map()
    tempo.target = 150
    for (const id of ids.slice(0, 30)) tempo.set(id, 150)
    for (const id of ids.slice(30)) tempo.set(id, 60)
    const res = rankCatalog(db, { profile: PROFILE, limit: 60, novelty: 0, perArtist: 99, tempoMults: tempo, tempoRange: 35 })
    const passed = res.filter((r) => tempo.get(r.id) === 60)
    assert.ok(passed.length > 0, 'без границы 60 BPM обязан проходить — иначе свёртку уже убрали')
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }) }
})

test('tempoMinBpm: граница не трогает треки без замера темпа', () => {
  const { db, dir, ids } = makeCatalog()
  try {
    const tempo = new Map()
    tempo.target = 150
    for (const id of ids.slice(0, 10)) tempo.set(id, 150)
    // Остальным темпа не задаём вовсе: неизвестность — не повод молчать.
    const res = rankCatalog(db, {
      profile: PROFILE, limit: 40, novelty: 0, perArtist: 99,
      tempoMults: tempo, tempoRange: 35, tempoMinBpm: 110,
    })
    assert.ok(res.length > 10, 'треки без темпа должны остаться в выдаче')
  } finally { db.close?.(); rmSync(dir, { recursive: true, force: true }) }
})
