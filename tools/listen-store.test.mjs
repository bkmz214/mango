import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createListenStore, buildListenEvent } from './listen-store.mjs'
import { eventWeight, skipPenalties } from './rank.mjs'

/**
 * Молчаливая потеря истории — не гипотеза: битый listen.json читался как
 * «событий нет», запись глотала ошибку диска, и /listen отвечал ok:true.
 * Снаружи это выглядело как успешный лайк, которого профиль не получал.
 * Тесты ниже стерегут ровно это.
 */

function sandbox(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'listen-store-'))
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* занято */ } })
  return dir
}

test('нет файла — пустой журнал, без исключения', (t) => {
  const dir = sandbox(t)
  const st = createListenStore(join(dir, 'listen.json'), { log: () => {} })
  assert.deepEqual(st.read(), { v: 2, events: [] })
})

test('запись и чтение возвращают те же события', (t) => {
  const dir = sandbox(t)
  const st = createListenStore(join(dir, 'listen.json'), { log: () => {} })
  const events = [{ ts: 1, type: 'start', key: 'a|b' }, { ts: 2, type: 'like', key: 'c|d' }]
  assert.equal(st.write({ v: 2, events }), 2)
  assert.deepEqual(st.read().events, events)
})

test('кольцевой буфер режет по max, а не растёт', (t) => {
  const dir = sandbox(t)
  const st = createListenStore(join(dir, 'listen.json'), { max: 3, log: () => {} })
  const events = Array.from({ length: 5 }, (_, i) => ({ ts: i, type: 'start', key: 'k' + i }))
  assert.equal(st.write({ v: 2, events }), 3)
  assert.deepEqual(st.read().events.map((e) => e.key), ['k2', 'k3', 'k4'])
})

test('сбой записи возвращает null, а не молчаливое «всё хорошо»', (t) => {
  const dir = sandbox(t)
  const blocker = join(dir, 'blocked')
  fs.writeFileSync(blocker, 'не папка')
  const errs = []
  const st = createListenStore(join(blocker, 'listen.json'), { log: (...a) => errs.push(a.join(' ')) })
  assert.equal(st.write({ v: 2, events: [{ ts: 1, type: 'like', key: 'a|b' }] }), null)
  assert.equal(errs.length, 1)
  assert.match(errs[0], /listen write/)
})

test('битый файл: журнал пуст, но файл уведён в сторону, а не потерян', (t) => {
  const dir = sandbox(t)
  const file = join(dir, 'listen.json')
  fs.writeFileSync(file, '{"v":2,"events":[{"ts":1')
  const errs = []
  const st = createListenStore(file, { log: (...a) => errs.push(a.join(' ')) })
  assert.deepEqual(st.read().events, [])
  assert.equal(errs.length, 1)
  assert.match(errs[0], /listen read/)
  assert.equal(fs.existsSync(file), false)
  const aside = fs.readdirSync(dir).filter((n) => n.startsWith('listen.json.corrupt-'))
  assert.equal(aside.length, 1, 'битый файл должен остаться на диске')
  assert.match(fs.readFileSync(join(dir, aside[0]), 'utf8'), /\{"v":2,"events":\[\{"ts":1/)
})

test('голый массив (формат до v2) не превращается в пустоту', (t) => {
  const dir = sandbox(t)
  const file = join(dir, 'listen.json')
  const legacy = [{ ts: 7, type: 'finish', key: 'x|y' }]
  fs.writeFileSync(file, JSON.stringify(legacy))
  const st = createListenStore(file, { log: () => {} })
  assert.deepEqual(st.read().events, legacy)
})

test('после записи не остаётся .tmp', (t) => {
  const dir = sandbox(t)
  const st = createListenStore(join(dir, 'listen.json'), { log: () => {} })
  st.write({ v: 2, events: [{ ts: 1, type: 'start', key: 'a|b' }] })
  assert.deepEqual(fs.readdirSync(dir), ['listen.json'])
})

test('событие журнала сохраняет technical: true, а вкусовые функции его игнорируют', (t) => {
  const dir = sandbox(t)
  const stationIdOf = (v) => (typeof v === 'string' ? v : '')
  const tech = buildListenEvent({ type: 'skip', artist: 'Band', title: 'Tech', pos: 12, dur: 200, technical: true, station: 'yt:abc' }, { stationIdOf })
  const plain = buildListenEvent({ type: 'skip', artist: 'Band', title: 'Tech', pos: 8, dur: 200 }, { stationIdOf })
  assert.equal(tech.technical, true)
  assert.equal(plain.technical, undefined)
  assert.equal(tech.ratio, 0.06)
  assert.equal(tech.station, 'yt:abc')
  const st = createListenStore(join(dir, 'listen.json'), { log: () => {} })
  st.write({ v: 2, events: [tech, plain] })
  const saved = st.read().events
  assert.equal(saved[0].technical, true)
  assert.equal(eventWeight(saved[0]), 0)
  assert.notEqual(eventWeight(saved[1]), 0)
  const now = Date.now()
  assert.equal(skipPenalties([saved[0]], now).size, 0)
  assert.deepEqual(skipPenalties(saved, now), skipPenalties([saved[1]], now))
})
