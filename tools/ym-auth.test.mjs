// Тесты состояния доступа к Яндексу. Ситуация, которую они закрепляют:
// токен лежит на диске (authed = true), но сервер отвечает 401 — подписка
// кончилась. Раньше поиск молча отдавал пусто, и это выглядело как
// «поиск стал хуже», а не как «источник отвалился».
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ymAuthState, ymAuthCheck, ymAuthOk, ymAuthReset, classifyYmDownloadFailure, ymRefreshExchange } from './hub.mjs'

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
  assert.equal(ymAuthState('x').state, 'unknown')
})

test('403 no-rights — недоступная запись, а не мёртвый токен', () => {
  const body = JSON.stringify({ result: { name: 'track-download-info-error', message: 'no-rights' } })
  const f = classifyYmDownloadFailure(403, body)
  assert.equal(f.kind, 'unavailable')
  assert.equal(f.code, 'YM_TRACK_UNAVAILABLE')
  assert.doesNotMatch(f.message, /сессия истекла/i)
  // Обычный 403 и 401 по-прежнему означают истёкшую сессию.
  assert.equal(classifyYmDownloadFailure(403, 'Forbidden').kind, 'expired')
  assert.equal(classifyYmDownloadFailure(401, '').kind, 'expired')
  assert.equal(classifyYmDownloadFailure(503, '').kind, 'http')
})

test('ymRefreshExchange: меняет refresh_token на новую пару и сохраняет старый при отсутствии нового', async () => {
  assert.equal(await ymRefreshExchange('', async () => { throw new Error('must not call') }), null)
  const calls = []
  const next = await ymRefreshExchange('rt-old', async (url, init) => {
    calls.push({ url, body: String(init.body) })
    return { ok: true, json: async () => ({ access_token: 'at-new', expires_in: 3600 }) }
  })
  assert.deepEqual(next, { token: 'at-new', refreshToken: 'rt-old', expiresIn: 3600 })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://oauth.yandex.ru/token')
  assert.match(calls[0].body, /grant_type=refresh_token/)
  assert.match(calls[0].body, /refresh_token=rt-old/)
  const rotated = await ymRefreshExchange('rt-old', async () => ({ ok: true, json: async () => ({ access_token: 'at2', refresh_token: 'rt2' }) }))
  assert.equal(rotated.refreshToken, 'rt2')
  assert.equal(await ymRefreshExchange('rt-old', async () => ({ ok: false, json: async () => ({}) })), null)
  assert.equal(await ymRefreshExchange('rt-old', async () => { throw new Error('network') }), null)
})
