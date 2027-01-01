import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveNodeExe, nodeJsRuntimeArgs } from './node-runtime.mjs'
import { findScClientId, mapScCollection, getScClientId, scSearchDirect, resetScClientCache, scMatchTrack, scMatchSeed, scArtworkUrl } from './sc-direct.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('resolveNodeExe: в SEA (mango-hub.exe) находит node рядом или в Program Files', () => {
  const exe = resolveNodeExe({
    execPath: 'C:\\App\\mango-hub.exe',
    env: { PATH: '' },
    platform: 'win32',
    exists: p => p === 'C:\\Program Files\\nodejs\\node.exe',
  })
  assert.equal(exe, 'C:\\Program Files\\nodejs\\node.exe')
  assert.deepEqual(nodeJsRuntimeArgs(exe), ['--js-runtimes', 'node:' + exe])
})

test('resolveNodeExe: когда процесс и есть node — использует его; ничего не найдено — пустой массив', () => {
  assert.equal(resolveNodeExe({ execPath: 'C:\\nodejs\\node.exe', exists: () => true }), 'C:\\nodejs\\node.exe')
  assert.deepEqual(nodeJsRuntimeArgs(''), [])
  assert.deepEqual(nodeJsRuntimeArgs(resolveNodeExe({ execPath: 'C:\\App\\mango-hub.exe', env: {}, platform: 'win32', exists: () => false })), [])
})

test('findScClientId: находит 32-символьный client_id в JS-бандле SoundCloud', () => {
  assert.equal(findScClientId('x={client_id:"AbCdEfGhIjKlMnOpQrStUvWxYz012345",rest:1}'), 'AbCdEfGhIjKlMnOpQrStUvWxYz012345')
  assert.equal(findScClientId('no id here'), '')
})

test('scArtworkUrl: SoundCloud large (100×100) меняется на t500x500, чужие ссылки не трогаются', () => {
  assert.equal(scArtworkUrl('https://i1.sndcdn.com/artworks-yo4V5y4rwz9x6nYr-zC0dcQ-large.jpg'),
    'https://i1.sndcdn.com/artworks-yo4V5y4rwz9x6nYr-zC0dcQ-t500x500.jpg')
  assert.equal(scArtworkUrl('https://i2.sndcdn.com/artworks-abc-badge.png?v=2'),
    'https://i2.sndcdn.com/artworks-abc-t500x500.png?v=2')
  assert.equal(scArtworkUrl('https://i1.sndcdn.com/artworks-abc-t500x500.jpg'),
    'https://i1.sndcdn.com/artworks-abc-t500x500.jpg')
  assert.equal(scArtworkUrl('https://i1.sndcdn.com/art.jpg'), 'https://i1.sndcdn.com/art.jpg')
  assert.equal(scArtworkUrl(''), '')
  assert.equal(scArtworkUrl(null), '')
})

test('mapScCollection: обложка трека апгрейдится, аватар загрузчика вместо обложки не подставляется', () => {
  const rows = mapScCollection([
    { id: 1, title: 'С обложкой', duration: 1000, permalink_url: 'https://soundcloud.com/a/1',
      artwork_url: 'https://i1.sndcdn.com/artworks-AAA-large.jpg', user: { username: 'A', avatar_url: 'https://i1.sndcdn.com/avatars-A-large.jpg' } },
    { id: 2, title: 'Без обложки', duration: 1000, permalink_url: 'https://soundcloud.com/a/2',
      artwork_url: null, user: { username: 'A', avatar_url: 'https://i1.sndcdn.com/avatars-A-large.jpg' } },
  ])
  assert.equal(rows.length, 2)
  assert.equal(rows[0].cover, 'https://i1.sndcdn.com/artworks-AAA-t500x500.jpg')
  assert.equal(rows[1].cover, '', 'при null artwork_url не должен подставляться аватар')
})

test('scSearchDirect: прямой поиск через api-v2 без Python, с кэшем client_id и повтором при 401', async () => {
  resetScClientCache()
  const cid1 = 'A'.repeat(32)
  const cid2 = 'B'.repeat(32)
  const urls = []
  const fetchImpl = async (u) => {
    urls.push(String(u))
    if (String(u).startsWith('https://soundcloud.com/')) return { ok: true, status: 200, text: async () => '<script src="https://a-v2.sndcdn.com/assets/0-a.js"></script><script src="https://a-v2.sndcdn.com/assets/1-b.js"></script>' }
    if (String(u).includes('sndcdn.com/assets/1-b.js')) return { ok: true, status: 200, text: async () => `client_id:"${cid2}"` }
    if (String(u).includes('sndcdn.com/assets/0-a.js')) return { ok: true, status: 200, text: async () => `client_id:"${cid1}"` }
    if (String(u).includes('api-v2.soundcloud.com/search/tracks')) {
      return { ok: true, status: 200, json: async () => ({ collection: [{ id: 42, title: 'Qura - Night Dancer', duration: 197000, permalink_url: 'https://soundcloud.com/qura/night-dancer', artwork_url: 'https://i1.sndcdn.com/art.jpg', user: { username: 'Qura' } }] }) }
    }
    throw new Error('unexpected ' + u)
  }
  const splitScTitle = (t, u) => {
    const m = /^([^-]+) - (.+)$/.exec(t)
    return m ? { artist: m[1].trim(), title: m[2].trim() } : { artist: u, title: t }
  }
  const rows = await scSearchDirect('Qura Night Dancer', { limit: 6, fetchImpl, splitScTitle })
  assert.equal(rows.length, 1)
  assert.deepEqual({ id: rows[0].id, artist: rows[0].artist, title: rows[0].title, duration: rows[0].duration, source: rows[0].source },
    { id: 'sc:42', artist: 'Qura', title: 'Night Dancer', duration: 197, source: 'soundcloud' })
  assert.equal(urls.filter(u => u.startsWith('https://soundcloud.com/')).length, 1)
  // второй поиск берёт client_id из кэша, не перечитывая HTML
  await scSearchDirect('Qura Night Dancer', { limit: 6, fetchImpl, splitScTitle })
  assert.equal(urls.filter(u => u.startsWith('https://soundcloud.com/')).length, 1)
})

test('scSearchDirect: сбой сети бросает ошибку, чтобы вызывающий мог упасть на старый путь', async () => {
  resetScClientCache()
  await assert.rejects(() => scSearchDirect('x', { fetchImpl: async () => { throw new Error('network down') } }), /network down/)
})

test('scMatchTrack: слова из скобок (жанры) не блокируют совпадение, но версии и 30-с сниппеты отсекаются', () => {
  const items = [
    { url: 'https://sc/short', artist: 'Qura', title: 'Night Dancer', duration: 30 },
    { url: 'https://sc/slow', artist: 'Qura', title: 'Night Dancer (Slowed)', duration: 210 },
    { url: 'https://sc/good', artist: 'Qura', title: 'Qura & pipenpodol - Night Dancer', duration: 197 },
    { url: 'https://sc/other', artist: 'Random', title: 'Night Dancer', duration: 190 },
  ]
  const best = scMatchTrack(items, 'Qura & pipenpodol', 'Night Dancer (Mylancore/Hardstyle)')
  assert.equal(best?.url, 'https://sc/good')
})

test('findScClientId: понимает также client_id=\"...\" и JSON \"client_id\":\"...\"', () => {
  const id = 'Z'.repeat(32)
  assert.equal(findScClientId(`x.client_id="${id}"`), id)
  assert.equal(findScClientId(`{"client_id":"${id}"}`), id)
})

test('getScClientId: fallback на главную и дисковый кэш, если discover отдал страницу без бандлов', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-cid-test-'))
  const cacheFile = path.join(dir, 'cid.json')
  try {
    resetScClientCache({ cacheFile })
    const cid = 'C'.repeat(32)
    const okFetch = async (u) => {
      const s = String(u)
      if (s === 'https://soundcloud.com/discover') return { ok: true, status: 200, text: async () => '<html>no scripts</html>' }
      if (s === 'https://soundcloud.com/') return { ok: true, status: 200, text: async () => '<script src="https://a.sndcdn.com/assets/app.js"></script>' }
      if (s.endsWith('/app.js')) return { ok: true, status: 200, text: async () => `client_id:"${cid}"` }
      throw new Error('unexpected ' + s)
    }
    assert.equal(await getScClientId({ fetchImpl: okFetch, cacheFile }), cid)
    // Новый процесс (память пустая), живые страницы недоступны — берём последний рабочий с диска.
    resetScClientCache({ cacheFile, keepDisk: true })
    assert.equal(await getScClientId({ fetchImpl: async () => { throw new Error('offline') }, cacheFile }), cid)
    resetScClientCache({ cacheFile })
    assert.ok(!fs.existsSync(cacheFile))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('scMatchTrack: отсекает policy=SNIP и понимает «Трек - Артист» (перевёрнутый splitScTitle)', () => {
  const snip = [{ url: 'https://sc/snip', artist: 'Qura', title: 'Night Dancer', duration: 180, policy: 'SNIP' }]
  assert.equal(scMatchTrack(snip, 'Qura', 'Night Dancer'), null)
  const flipped = [
    { url: 'https://sc/flip-slow', artist: 'Night Dancer (Slowed)', title: 'Imase', duration: 242 },
    { url: 'https://sc/flip-ok', artist: 'Night Dancer', title: 'Imase', duration: 222 },
  ]
  assert.equal(scMatchTrack(flipped, 'imase', 'Night Dancer')?.url, 'https://sc/flip-ok')
  const speedUp = [
    { url: 'https://sc/tiktok', artist: 'imase', title: 'night dancer (speed up/ Tiktok version)', duration: 65 },
    { url: 'https://sc/orig', artist: 'Night Dancer', title: 'Imase', duration: 222 },
  ]
  assert.equal(scMatchTrack(speedUp, 'imase', 'Night Dancer')?.url, 'https://sc/orig')
})

test('scMatchSeed: slowed-вариант того же артиста годится для вектора сида, чужой — нет', () => {
  const items = [
    { url: 'https://sc/other', artist: 'Random', title: 'CURE FOR ME HARDTEKK (SLOWED)', duration: 240 },
    { url: 'https://sc/cover', artist: 'Baidani', uploader: 'MEZZIA, Mohamed Al', title: 'CURE FOR ME HARDTEKK (Cover)', duration: 200 },
    { url: 'https://sc/ok', artist: 'Baidani', uploader: 'MEZZIA, Mohamed Al', title: 'CURE FOR ME HARDTEKK (SLOWED)', duration: 242 },
  ]
  const best = scMatchSeed(items, 'MEZZIA, Mohamed Al-Baidani', 'CURE FOR ME HARDTEKK')
  assert.equal(best?.url, 'https://sc/ok')
  // Строгий подбор доставки этот slowed-вариант по-прежнему не берёт.
  assert.equal(scMatchTrack(items, 'MEZZIA, Mohamed Al-Baidani', 'CURE FOR ME HARDTEKK'), null)
})

test('scMatchSeed: апострофы и суффикс в скобках не мешают, точное совпадение лучше варианта', () => {
  const items = [
    { url: 'https://sc/slow', artist: '1NZZiDENT', title: 'i dont know (hoodtrap) (slowed)', duration: 110 },
    { url: 'https://sc/ok', artist: '1NZZiDENT', title: 'i dont know(hoodtrap)', duration: 92 },
  ]
  const best = scMatchSeed(items, '1NZZiDENT', "i don't know (hoodtrap 2)")
  assert.equal(best?.url, 'https://sc/ok')
})

test('scMatchSeed: remix/cover/live постороннего артиста и сниппеты отклоняются', () => {
  const risky = [
    { url: 'https://sc/remix', artist: 'MEZZIA', title: 'CURE FOR ME HARDTEKK (Remix)', duration: 200 },
    { url: 'https://sc/live', artist: 'MEZZIA', title: 'CURE FOR ME HARDTEKK Live', duration: 200 },
  ]
  assert.equal(scMatchSeed(risky, 'MEZZIA', 'CURE FOR ME HARDTEKK'), null)
  const short = [{ url: 'https://sc/snip', artist: 'MEZZIA', title: 'CURE FOR ME HARDTEKK', duration: 20 }]
  assert.equal(scMatchSeed(short, 'MEZZIA', 'CURE FOR ME HARDTEKK'), null)
  const snip = [{ url: 'https://sc/snip', artist: 'MEZZIA', title: 'CURE FOR ME HARDTEKK', duration: 200, policy: 'SNIP' }]
  assert.equal(scMatchSeed(snip, 'MEZZIA', 'CURE FOR ME HARDTEKK'), null)
})

test('scMatchSeed: все заявленные артисты должны быть в кредитах', () => {
  const items = [{ url: 'https://sc/one', artist: 'MEZZIA', title: 'CURE FOR ME HARDTEKK (SLOWED)', duration: 242 }]
  assert.equal(scMatchSeed(items, 'MEZZIA, Mohamed Al-Baidani', 'CURE FOR ME HARDTEKK'), null)
})
