import test from 'node:test'
import assert from 'node:assert/strict'
import fs, { mkdtempSync, rmSync, readdirSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { transferSuffix } from './ym-transfer.mjs'
import { publishTagged } from './import-art.mjs'

// Только ymDownloadInner из hub.mjs: без запуска сервера, ffmpeg и сети.
const source = readFileSync(new URL('./hub.mjs', import.meta.url), 'utf8')
const fn = source.match(/^async function ymDownloadInner\([^]*?^}/m)[0]

function harness({ dlStatus = 200, dlBody = null } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'ym-dl-'))
  const STAGING = path.join(root, 'staging')
  const LIBRARY = path.join(root, 'library')
  const calls = { urls: [], tags: [], covers: [] }
  const fetchMock = async (url) => {
    calls.urls.push(String(url))
    if (String(url).endsWith('/download-info')) {
      return {
        ok: dlStatus >= 200 && dlStatus < 300,
        status: dlStatus,
        text: async () => (dlBody ? JSON.stringify(dlBody) : ''),
        json: async () => ({ result: [{ codec: 'mp3', bitrate: 192, downloadInfoUrl: 'https://dl.example/xml' }] }),
      }
    }
    if (String(url) === 'https://dl.example/xml') {
      return { ok: true, status: 200, text: async () => '<host>h.example</host><s>sec</s><ts>123</ts><path>/track</path>' }
    }
    return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer }
  }
  const download = vm.runInNewContext(`(${fn})`, {
    ymToken: () => 'tok',
    ymTryRefresh: async () => '',
    ymAuthCheck: () => {},
    ymAuthOk: () => {},
    classifyYmDownloadFailure: (status) => ({ kind: status === 401 ? 'expired' : 'unavailable', code: 'YM_' + status, message: 'Яндекс: ошибка ' + status }),
    YM_API: 'https://api.music.yandex.ru',
    fetch: fetchMock,
    AbortSignal, encodeURIComponent,
    fs, path, Buffer, process, Date, Math, RegExp,
    STAGING, LIBRARY, FF: 'ffmpeg',
    cleanArtist: x => String(x || '').replace(/\s*-\s*Topic$/i, '').trim(),
    safe: x => String(x || '').replace(/[\\/:*?"<>|]/g, '_').slice(0, 120).trim(),
    transferSuffix,
    checkDownloaded: async () => ({ ok: true }),
    probeDuration: async () => 180,
    verifyBySound: async () => ({}),
    badStamp: () => 1,
    run: async (_, args) => {
      calls.tags.push(args)
      fs.writeFileSync(args[args.length - 1], 'mp3')
    },
    fetchCover: async cover => { calls.covers.push(cover); return null },
    embedCover: async () => {},
    publishTagged,
  })
  return { calls, download, root, LIBRARY, cleanup: () => rmSync(root, { recursive: true, force: true }) }
}

test('ymDownload запрашивает чистый ID трека и сохраняет файл с суффиксом [ym-ID], который находит sameRecording/hasYmRecording', async () => {
  for (const id of ['ym:158143476', '158143476']) {
    const h = harness()
    try {
      const meta = { id, title: 'Песня', artist: 'Артист', album: 'Альбом', duration: 180, cover: 'c.jpg' }
      const out = await h.download(meta)
      assert.ok(h.calls.urls.includes('https://api.music.yandex.ru/tracks/158143476/download-info'), h.calls.urls.join(','))
      assert.ok(out.endsWith(' [ym-158143476].mp3'), 'ожидался суффикс [ym-158143476], получено: ' + out)
      assert.ok(existsSync(out), 'итоговый файл не создан в LIBRARY')
      assert.ok(out.startsWith(h.LIBRARY), 'файл должен лежать в LIBRARY')
      const expectedName = `Артист - Песня${transferSuffix({ id: 'ym:158143476' })}.mp3`
      assert.equal(path.basename(out), expectedName)
      assert.ok(h.calls.tags[0].includes('album=Альбом'), 'тег album должен браться из meta.album: ' + h.calls.tags[0].join(' '))
      assert.deepEqual(h.calls.covers, ['c.jpg'])
      // После записи staging не должен оставлять мусорные mp3 в LIBRARY.
      assert.deepEqual(readdirSync(h.LIBRARY), [expectedName])
    } finally { h.cleanup() }
  }
})

test('отказ download-info (403/404) или пустой host не даёт TypeError, а сообщает причину', async () => {
  const denied = harness({ dlStatus: 404, dlBody: { error: 'not-found' } })
  try {
    await assert.rejects(denied.download({ id: 'ym:55', title: 'T', artist: 'A' }), /404|недоступ|Яндекс/i)
  } finally { denied.cleanup() }
})
