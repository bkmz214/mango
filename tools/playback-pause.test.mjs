import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { embedderShouldPause, PLAYBACK_HOLD_MS } from './playback-pause.mjs'

/**
 * Страж «эмбеддер не глушится на всю песню».
 *
 * Замер 2026-12-12: прежнее окно 60 с означало, что при непрерывном
 * прослушивании засев каталога не идёт вообще — человек слушает, векторы
 * стоят. Окно должно закрывать только пик старта трека (резолв + закачка),
 * а не песню целиком.
 */
describe('embedderShouldPause', () => {
  test('воспроизведения не было — пауза не нужна', () => {
    assert.equal(embedderShouldPause(1000, 0), false)
    assert.equal(embedderShouldPause(1000, null), false)
    assert.equal(embedderShouldPause(1000, undefined), false)
  })

  test('только что был клик — пауза, чтобы не мешать старту трека', () => {
    assert.equal(embedderShouldPause(1000, 1000), true)
    assert.equal(embedderShouldPause(1500, 1000), true)
  })

  test('окно короткое: через 5 с эмбеддер снова работает во время музыки', () => {
    assert.equal(embedderShouldPause(1000 + PLAYBACK_HOLD_MS + 1, 1000), false)
  })

  test('окно НЕ растянуто на песню: минута после клика — уже работаем', () => {
    // Ровно эта проверка падала бы на прежнем значении 60000.
    assert.equal(embedderShouldPause(1000 + 60_000, 1000), false)
    assert.ok(PLAYBACK_HOLD_MS <= 10_000, `окно ${PLAYBACK_HOLD_MS} мс — снова глушит эмбеддер на всю песню`)
  })

  test('часы уехали назад — это не повод стоять', () => {
    assert.equal(embedderShouldPause(1000, 5000), false)
  })

  test('мусор на входе не роняет решение', () => {
    assert.equal(embedderShouldPause(NaN, 1000), false)
    assert.equal(embedderShouldPause(2000, 'abc'), false)
  })
})
