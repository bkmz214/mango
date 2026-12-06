// Тест на решение «файл кэша устарел».
//
// Баг 2026-12-06: скрипт дозаполнения громкости перезаписал паспорта кэша
// без полей id и v. Проверка `stamp.v !== RESOLVE_VERSION` при undefined
// давала true, хаб счёл устаревшими 82 файла из 117, снёс их и начал качать
// заново — приложение минуту молчало, владелец ждал звука.
//
// Правило: отсутствие версии — это «паспорт писал не тот код», а не «чужой
// ролик». Сверять версию можно только когда она записана.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { RESOLVE_VERSION } from './yt-resolve.mjs'

/** Копия правила из hub-server.mjs: держим её здесь как контракт. */
function isStale(stamp, want) {
  if (!stamp) return true
  const versionKnown = stamp.v !== undefined && stamp.v !== null
  return (versionKnown && stamp.v !== RESOLVE_VERSION)
    || Boolean(want && want.id && stamp.id && stamp.id !== want.id)
}

test('паспорт с текущей версией — не устарел', () => {
  assert.equal(isStale({ id: 'abc', v: RESOLVE_VERSION }), false)
})

test('паспорт без версии (мой скрипт дозаполнения) — НЕ устарел', () => {
  // Именно этот случай снёс 82 файла: {lufs, tp} без id и v.
  assert.equal(isStale({ lufs: -5.3, tp: 2.8 }), false)
})

test('паспорт без версии, но с замером громкости — не устарел', () => {
  assert.equal(isStale({ lufs: -9.1, tp: 1.2, at: 123 }), false)
})

test('паспорт со старой версией — устарел, перекачиваем', () => {
  // Правила выбора ролика менялись: файл мог быть скачан по неверному видео.
  assert.equal(isStale({ id: 'abc', v: RESOLVE_VERSION - 1 }), true)
})

test('нет паспорта — устарел', () => {
  assert.equal(isStale(null), true)
  assert.equal(isStale(undefined), true)
})

test('чужой ролик в паспорте — устарел', () => {
  assert.equal(isStale({ id: 'old', v: RESOLVE_VERSION }, { id: 'new' }), true)
})

test('тот же ролик — не устарел', () => {
  assert.equal(isStale({ id: 'same', v: RESOLVE_VERSION }, { id: 'same' }), false)
})

test('нет id в паспорте — не повод удалять', () => {
  // Отсутствие id значит «паспорт писал не тот код», а не «скачан не тот ролик».
  assert.equal(isStale({ v: RESOLVE_VERSION }, { id: 'new' }), false)
})

test('нет id в ожидании — не повод удалять', () => {
  assert.equal(isStale({ id: 'abc', v: RESOLVE_VERSION }, {}), false)
  assert.equal(isStale({ id: 'abc', v: RESOLVE_VERSION }, null), false)
})

test('версия null считается отсутствующей', () => {
  assert.equal(isStale({ id: 'abc', v: null }), false)
})

test('RESOLVE_VERSION — число, а не строка', () => {
  // Сравнение '4' !== 4 снесло бы весь кэш при смене типа.
  assert.equal(typeof RESOLVE_VERSION, 'number')
})
