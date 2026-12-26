// Пометки «сгенерировано ИИ»: ключи, добавление, снятие.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { aiKey, addAiMark, removeAiMark, isAiMarked, aiKeySet, aiBaseKeyFromKey } from './ai-marks.mjs'

test('ключ не зависит от регистра и лишних пробелов', () => {
  assert.equal(aiKey({ artist: '  DJ   SENSX ', title: 'Zany  -  Slowed' }), aiKey({ artist: 'dj sensx', title: 'zany - slowed' }))
})

test('ключ переживает отсутствие артиста', () => {
  assert.equal(aiKey({ title: 'Без артиста' }), '|без артиста')
  assert.equal(aiKey(undefined), '|')
})

test('пометка добавляется и находится', () => {
  const list = addAiMark([], { artist: 'A', title: 'T' })
  assert.equal(list.length, 1)
  assert.equal(isAiMarked(list, { artist: 'a', title: 't' }), true)
})

test('повторная пометка не дублируется', () => {
  const once = addAiMark([], { artist: 'A', title: 'T' })
  const twice = addAiMark(once, { artist: 'a', title: 't' })
  assert.equal(twice.length, 1)
})

test('трек без названия не помечается', () => {
  assert.deepEqual(addAiMark([], { artist: 'A' }), [])
})

test('снятие пометки убирает только нужный трек', () => {
  const list = addAiMark(addAiMark([], { artist: 'A', title: 'T' }), { artist: 'B', title: 'U' })
  const after = removeAiMark(list, { artist: 'A', title: 'T' })
  assert.equal(after.length, 1)
  assert.equal(isAiMarked(after, { artist: 'A', title: 'T' }), false)
  assert.equal(isAiMarked(after, { artist: 'B', title: 'U' }), true)
})

test('мусор на входе не ломает список', () => {
  assert.deepEqual(addAiMark(null, { title: 'T' }).length, 1)
  assert.deepEqual(removeAiMark(null, { title: 'T' }), [])
  assert.equal(aiKeySet(null).size, 0)
  assert.equal(aiKeySet([null, { title: 'X' }]).size, 1)
})

test('список ограничен 500 записями', () => {
  let list = []
  for (let i = 0; i < 520; i++) list = addAiMark(list, { artist: 'A', title: 'T' + i })
  assert.equal(list.length, 500)
})
test('базовый ключ скрывает версию помеченного ИИ-трека того же артиста', () => {
  const markedKey = aiKey({ artist: 'DJ SENSX', title: 'zany - slowed' })
  const base = aiBaseKeyFromKey(markedKey)
  assert.ok(base)
  assert.equal(base, aiBaseKeyFromKey(aiKey({ artist: 'dj sensx', title: 'Zany' })))
  assert.equal(base, aiBaseKeyFromKey(aiKey({ artist: 'DJ SENSX', title: 'Zany (Slowed)' })))
  assert.equal(base, aiBaseKeyFromKey(aiKey({ artist: 'DJ SENSX', title: 'Zany [Sped Up + Reverb]' })))
  assert.equal(base, aiBaseKeyFromKey(aiKey({ artist: 'DJ SENSX & WiNDeiL', title: 'Zany' })))
  assert.equal(base, aiBaseKeyFromKey(aiKey({ artist: 'DJ SENSX, WiNDeiL', title: 'Zany - Slowed' })))
  // Другой артист с тем же названием по базовому ключу НЕ скрывается (только своей пометкой).
  assert.notEqual(base, aiBaseKeyFromKey(aiKey({ artist: 'Sean Slick', title: 'Zany' })))
  // Обычный ремикс не маскируется под slowed-версию.
  assert.notEqual(base, aiBaseKeyFromKey(aiKey({ artist: 'DJ SENSX', title: 'Zany (Original Mix)' })))
  assert.notEqual(base, aiBaseKeyFromKey(aiKey({ artist: 'DJ SENSX', title: 'Zany (Club Remix)' })))
})

test('для коротких названий базовый ключ не скрывает чужие треки', () => {
  assert.equal(aiBaseKeyFromKey(aiKey({ artist: 'A', title: 'Я' })), '')
  assert.equal(aiBaseKeyFromKey('bad-key'), '')
})
