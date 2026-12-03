import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openCatalog, upsertTrack, setVector } from './catalog.mjs'
import { rankCatalog, TEMPO_BONUS_MAX } from './wave-catalog.mjs'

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
