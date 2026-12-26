import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveDownloadRequest, downloadYmWithFallback } from './download-request.mjs'

function harness() {
  const calls = []
  const deps = {
    deezerTrack: async id => {
      calls.push(id)
      return { id: String(id), title: 'Deezer Song', artist: 'DzArtist', album: 'DzAlbum', source: 'deezer' }
    },
  }
  return { calls, deps }
}

test('Яндекс ID в любом написании (ym:, cat:ym:, голые цифры ymId) идут в ymDownload, минуя Deezer', async () => {
  for (const body of [
    { id: 'ym:158143476', title: 'T', artist: 'A' },
    { id: 'cat:ym:158143476', title: 'T', artist: 'A' },
    { id: 'cat:158143476', ymId: '158143476', title: 'T', artist: 'A', source: 'yandex' },
  ]) {
    const { calls, deps } = harness()
    const r = await resolveDownloadRequest(body, deps)
    assert.equal(r.kind, 'ym')
    assert.equal(r.meta.id, 'ym:158143476')
    assert.equal(r.meta.ymImportId, 'ym:158143476')
    assert.equal(r.meta.title, 'T')
    assert.deepEqual(calls, [])
  }
})

test('YouTube, SoundCloud и прочие онлайн-источники не падают в deezerTrack', async () => {
  for (const body of [
    { id: 'yt:Ab12_Cd-345', title: 'T', artist: 'A' },
    { id: 'cat:yt:Ab12_Cd-345', title: 'T', artist: 'A' },
    { id: 'sc:https://soundcloud.com/a/b', url: 'https://soundcloud.com/a/b', title: 'T', artist: 'A' },
    { key: 'mx:99', id: 'mx:99', title: 'T', artist: 'A' },
  ]) {
    const { calls, deps } = harness()
    const r = await resolveDownloadRequest(body, deps)
    assert.equal(r.kind, 'yt')
    assert.deepEqual(calls, [])
    assert.equal(r.meta.title, 'T')
  }
  const sc = await resolveDownloadRequest({ id: 'sc:https://soundcloud.com/a/b', url: 'https://soundcloud.com/a/b', title: 'T' }, harness().deps)
  assert.equal(sc.meta.url, 'https://soundcloud.com/a/b')
})

test('Deezer-идентификаторы (dz:, числовой каталожный ID) разрешаются через deezerTrack с префиксом dz: в id', async () => {
  for (const id of ['dz:777', 'cat:dz:777', 'cat:777', '777']) {
    const { calls, deps } = harness()
    const r = await resolveDownloadRequest({ id, title: 'ignored', artist: 'ignored' }, deps)
    assert.equal(r.kind, 'yt')
    assert.deepEqual(calls, ['777'])
    assert.equal(r.meta.id, 'dz:777')
    assert.equal(r.meta.title, 'Deezer Song')
    assert.equal(r.meta.url, undefined)
  }
})

test('пустой или битый id без источника и метаданных — понятная ошибка, а не TypeError', async () => {
  const { calls, deps } = harness()
  await assert.rejects(resolveDownloadRequest({}, deps), /источник|скачивания|id/i)
  assert.deepEqual(calls, [])
})

test('снятый с Яндекса трек (YM_TRACK_UNAVAILABLE) автоматически качается с YouTube с сохранением ymImportId, ошибки токена — нет', async () => {
  const ymMeta = { id: 'ym:158143476', ymImportId: 'ym:158143476', title: 'Не виновен', artist: 'ICEGERGERT', url: 'https://ym.example/stale' }

  // 1) Обычный успех Яндекса — YouTube не вызывается.
  let ytCalls = 0
  const ok = await downloadYmWithFallback(ymMeta, {
    ymDownload: async (m) => 'C:\\music\\' + m.artist + '.mp3',
    ytDownload: async () => { ytCalls++; return 'yt.mp3' },
  })
  assert.equal(ok.includes('ICEGERGERT.mp3'), true)
  assert.equal(ytCalls, 0)

  // 2) Недоступно на Яндексе — скачиваем через YouTube (url Яндекса сброшен, суффикс ym сохранён).
  const ytArgs = []
  const logs = []
  const viaYt = await downloadYmWithFallback(ymMeta, {
    ymDownload: async () => { throw Object.assign(new Error('яндекс: эта запись недоступна'), { code: 'YM_TRACK_UNAVAILABLE', kind: 'unavailable' }) },
    ytDownload: async (m) => { ytArgs.push(m); return 'C:\\music\\from-yt.mp3' },
    onLog: (s) => logs.push(s),
  }, () => {})
  assert.equal(viaYt, 'C:\\music\\from-yt.mp3')
  assert.equal(ytArgs.length, 1)
  assert.equal(ytArgs[0].url, undefined)
  assert.equal(ytArgs[0].ymImportId, 'ym:158143476')
  assert.equal(ytArgs[0].title, 'Не виновен')
  assert.ok(logs.some(l => l.includes('YouTube')))

  // 3) Истёкший токен Яндекса — не маскируем под YouTube.
  await assert.rejects(downloadYmWithFallback(ymMeta, {
    ymDownload: async () => { throw Object.assign(new Error('сессия истекла'), { code: 'YM_TOKEN_EXPIRED', kind: 'expired' }) },
    ytDownload: async () => { ytCalls++; return 'yt.mp3' },
  }), /сессия истекла/)
  assert.equal(ytCalls, 0)

  // 4) Сбой самого фолбэка на YouTube не проглатывается.
  await assert.rejects(downloadYmWithFallback(ymMeta, {
    ymDownload: async () => { throw Object.assign(new Error('недоступно'), { kind: 'unavailable' }) },
    ytDownload: async () => { throw new Error('не нашёл подходящий ролик') },
  }), /не нашёл подходящий ролик/)
})

