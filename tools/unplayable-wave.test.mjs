import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createUnplayableStore } from './unplayable-wave.mjs'

test('неиграбельный трек исключается из волны независимо от разделителя артиста (& или ,), соседние версии остаются', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mango-unplayable-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'unplayable-wave.json')
  const store = createUnplayableStore({ file })
  store.add('Qura & pipenpodol', 'Night Dancer (Mylancore/Hardstyle) [SUPER SLOWED]')

  const list = [
    { id: 'cat:6248', artist: 'Qura, pipenpodol', title: 'Night Dancer (Mylancore/Hardstyle) [SUPER SLOWED]' },
    { id: 'cat:6247', artist: 'Qura & pipenpodol', title: 'Night Dancer (Mylancore/Hardstyle) [SLOWED]' },
    { id: 'cat:100', artist: 'Other Artist', title: 'Another Track' },
  ]
  assert.deepEqual(store.filter(list).map((x) => x.id), ['cat:6247', 'cat:100'])

  // Хранилище переживает перезапуск хаба (читается из того же файла).
  const reloaded = createUnplayableStore({ file })
  assert.deepEqual(reloaded.filter(list).map((x) => x.id), ['cat:6247', 'cat:100'])
})

test('TTL истекает — трек через сутки снова допускается в волну; пустые поля не записываются', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mango-unplayable-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'unplayable-wave.json')
  let clock = 1_000_000
  const store = createUnplayableStore({ file, now: () => clock, ttlMs: 60_000 })
  store.add('A', 'T')
  store.add('', 'NoArtist')
  assert.equal(store.filter([{ artist: '', title: 'NoArtist' }, { artist: 'A', title: 'T' }]).length, 1)
  clock += 60_001
  assert.equal(store.filter([{ artist: 'A', title: 'T' }]).length, 1)
})

test('подтверждённо мёртвый трек выпадает из волны надолго, успешное воспроизведение снимает бан', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mango-unplayable-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'unplayable-wave.json')
  let clock = 1_000_000
  const deadTtlMs = 3 * 24 * 3600 * 1000
  const store = createUnplayableStore({ file, now: () => clock, ttlMs: 60_000, deadTtlMs })
  const track = { artist: 'Spitnoise & Alee', title: 'Our Harmony [Extended Mix]' }
  assert.equal(store.add(track.artist, track.title, { dead: true }), true)
  // Через сутки обычного TTL запись жива: трек не возвращается в волну.
  clock += 24 * 3600 * 1000
  assert.equal(store.filter([track]).length, 0)
  // Снимок на диске читается заново с тем же сроком.
  assert.equal(createUnplayableStore({ file, now: () => clock, deadTtlMs }).filter([track]).length, 0)
  // Ручное воспроизведение прошло — трек снова допустим.
  assert.equal(store.remove(track.artist, track.title), true)
  assert.equal(store.filter([track]).length, 1)
  assert.equal(store.remove(track.artist, track.title), false)
  // По истечении срока тоже возвращается.
  store.add(track.artist, track.title, { dead: true })
  clock += deadTtlMs + 1
  assert.equal(store.filter([track]).length, 1)
})
