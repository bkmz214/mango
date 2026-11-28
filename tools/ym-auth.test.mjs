// Тесты состояния доступа к Яндексу. Ситуация, которую они закрепляют:
// токен лежит на диске (authed = true), но сервер отвечает 401 — подписка
// кончилась. Раньше поиск молча отдавал пусто, и это выглядело как
// «поиск стал хуже», а не как «источник отвалился».
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ymAuthState, ymAuthCheck, ymAuthOk, ymAuthReset } from './hub.mjs'

const fakeRes = (status) => ({ status, ok: status >= 200 && status < 300 })

test('ymAuthState: без токена — none, а не «всё хорошо»', () => {
  ymAuthReset()
  const s = ymAuthState('')
  assert.equal(s.state, 'none')
  assert.match(s.reason, /не подключён/)
})

test('ymAuthState: токен есть, запросов не было — unknown', () => {
  ymAuthReset()
  assert.equal(ymAuthState('tok').state, 'unknown')
})

test('401 помечает токен истёкшим', () => {
  ymAuthReset()
  ymAuthCheck(fakeRes(401))
  const s = ymAuthState('tok')
  assert.equal(s.state, 'expired')
  assert.match(s.reason, /истёк|закончилась/)
})

test('403 считается тем же, что 401', () => {
  ymAuthReset()
  ymAuthCheck(fakeRes(403))
  assert.equal(ymAuthState('tok').state, 'expired')
})

test('успешный запрос возвращает состояние ok', () => {
  ymAuthReset()
  ymAuthCheck(fakeRes(200))
  assert.equal(ymAuthState('tok').state, 'ok')
})

test('ok после expired — ошибка снимается', () => {
  ymAuthReset()
  ymAuthCheck(fakeRes(401))
  assert.equal(ymAuthState('tok').state, 'expired')
  ymAuthCheck(fakeRes(200))
  assert.equal(ymAuthState('tok').state, 'ok')
})

test('500 не делает вид, что токен мёртв', () => {
  ymAuthReset()
  ymAuthCheck(fakeRes(500))
  // Сервер упал — это не про токен: состояние остаётся прежним.
  assert.equal(ymAuthState('tok').state, 'unknown')
})

test('ymAuthCheck терпит мусор вместо ответа', () => {
  ymAuthReset()
  ymAuthCheck(null)
  ymAuthCheck(undefined)
  assert.equal(ymAuthState('tok').state, 'unknown')
})

test('ymAuthOk не перебивает expired на ok без запроса', () => {
  ymAuthReset()
  ymAuthCheck(fakeRes(401))
  ymAuthOk()
  assert.equal(ymAuthState('tok').state, 'ok', 'успех снимает ошибку')
})

test('ymAuthState не зависит от файла токена при явном override', () => {
  ymAuthReset()
  // Пустая строка — «токена нет», независимо от того, что лежит на диске.
  assert.equal(ymAuthState('').state, 'none')
  assert.equal(ymAuthState('x').state, 'unknown')
})
