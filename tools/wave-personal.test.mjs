import test from 'node:test'
import assert from 'node:assert/strict'
import {
  pickPersonalTracks, personalSlotPositions, mergePersonalIntoWave,
  orderPersonal, personalNoise, PERSONAL_SHARE,
} from './wave-personal.mjs'
import { isCatalogWaveRow } from './wave-online.mjs'

const item = (kind, artist, title, extra = {}) => ({ personal: true, personalKind: kind, artist, title, id: kind + ':' + artist + ':' + title, ...extra })

test('pickPersonalTracks: по кругу берёт скачанное, лайкнутое и плейлисты, без повторов артиста', () => {
  const groups = {
    downloads: [item('download', 'A', 'D1'), item('download', 'A', 'D2'), item('download', 'B', 'D3')],
    likes: [item('like', 'C', 'L1'), item('like', 'D', 'L2'), item('like', 'E', 'L3')],
    playlists: [item('playlist', 'F', 'P1'), item('playlist', 'G', 'P2'), item('playlist', 'H', 'P3')],
  }
  const picked = pickPersonalTracks(groups, { limit: 24, share: 0.3 })
  assert.equal(picked.length, 7)
  assert.deepEqual(picked.map((x) => x.personalKind), ['download', 'like', 'playlist', 'download', 'like', 'playlist', 'like'])
  assert.equal(new Set(picked.map((x) => x.title)).size, picked.length)
  assert.ok(!picked.some((x) => x.title === 'D2'), 'второй трек того же артиста не дублируется')
})

test('pickPersonalTracks: пустая группа не мешает остальным, taken и avoidArtists соблюдаются', () => {
  const groups = { downloads: [], likes: [item('like', 'A', 'L1'), item('like', 'B', 'L2')], playlists: [item('playlist', 'C', 'P1')] }
  const picked = pickPersonalTracks(groups, { limit: 3, share: 1, taken: new Set(['a|l1']), avoidArtists: new Set(['c']) })
  assert.deepEqual(picked.map((x) => x.title), ['L2'])
  assert.deepEqual(pickPersonalTracks({}, { limit: 24 }), [])
})

test('orderPersonal: соль меняет порядок и повторяется; нулевая соль сохраняет исходный', () => {
  const list = [item('like', 'A', '1'), item('like', 'B', '2'), item('like', 'C', '3'), item('like', 'D', '4')]
  assert.deepEqual(orderPersonal(list, 0).map((x) => x.title), ['1', '2', '3', '4'])
  const a = orderPersonal(list, 7).map((x) => x.title)
  const b = orderPersonal(list, 7).map((x) => x.title)
  const c = orderPersonal(list, 8).map((x) => x.title)
  assert.deepEqual(a, b)
  assert.notDeepEqual(a, ['1', '2', '3', '4'])
  assert.notDeepEqual(a, c)
  assert.equal(personalNoise(7, 'x'), personalNoise(7, 'x'))
})

test('personalSlotPositions: равномерно, первый слот не раньше start', () => {
  assert.deepEqual(personalSlotPositions(24, 7), [3, 6, 9, 12, 15, 18, 21])
  assert.deepEqual(personalSlotPositions(24, 7, { start: 2 }), [2, 5, 8, 11, 14, 17, 20])
  assert.deepEqual(personalSlotPositions(6, 10, { start: 2 }), [2, 3, 4, 5])
  assert.deepEqual(personalSlotPositions(1, 3), [])
  assert.deepEqual(personalSlotPositions(24, 0), [])
})

test('mergePersonalIntoWave: каталог вытесняется первым, онлайн остаётся, позиции равномерные', () => {
  const list = [
    { id: 'ym:1:', source: 'yandex', online: true, artist: 'Online1', title: 'O1' },
    { id: 'cat:1', source: 'catalog', artist: 'Cat1', title: 'C1' },
    { id: 'ym:2:', source: 'yandex', online: true, artist: 'Online2', title: 'O2' },
    { id: 'cat:2', source: 'catalog', artist: 'Cat2', title: 'C2' },
    { id: 'ym:3:', source: 'yandex', online: true, artist: 'Online3', title: 'O3' },
    { id: 'ym:4:', source: 'yandex', online: true, artist: 'Online4', title: 'O4' },
  ]
  const personal = [item('like', 'L1', 'P1'), item('playlist', 'L2', 'P2')]
  const { results, added, positions } = mergePersonalIntoWave(list, personal, { limit: 6, start: 2 })
  assert.equal(added, 2)
  assert.deepEqual(positions, [2, 4])
  assert.ok(results.some((x) => x.title === 'P1') && results.some((x) => x.title === 'P2'))
  assert.ok(!results.some((x) => x.source === 'catalog'), 'два каталожных слота заменены личными')
  assert.equal(results.filter((x) => x.online).length, 4, 'онлайн не потерян')
})

test('mergePersonalIntoWave: при нехватке онлайна личные вытесняют и онлайн, а не только каталог', () => {
  const list = [
    { id: 'ym:1:', source: 'yandex', online: true, artist: 'O1', title: 'O1' },
    { id: 'ym:2:', source: 'yandex', online: true, artist: 'O2', title: 'O2' },
    { id: 'cat:1', source: 'catalog', artist: 'C1', title: 'C1' },
    { id: 'ym:3:', source: 'yandex', online: true, artist: 'O3', title: 'O3' },
  ]
  const personal = [item('download', 'D1', 'D1'), item('like', 'L1', 'L1'), item('playlist', 'P1', 'P1')]
  const { results, added } = mergePersonalIntoWave(list, personal, { limit: 4, start: 1 })
  assert.equal(added, 3)
  assert.equal(results.length, 4)
  assert.equal(results.filter((x) => x.source === 'catalog').length, 0)
  assert.equal(results.filter((x) => x.personal).length, 3)
  assert.equal(results.filter((x) => x.online).length, 1)
})

test('mergePersonalIntoWave: дубли уже стоящих в волне не добавляются, короткая выдача дополняется', () => {
  const list = [
    { id: 'ym:1:', source: 'yandex', online: true, artist: 'A', title: 'One' },
    { id: 'cat:1', source: 'catalog', artist: 'B', title: 'Two' },
  ]
  const personal = [item('like', 'A', 'One'), item('like', 'C', 'Three'), item('playlist', 'D', 'Four')]
  const { results, added } = mergePersonalIntoWave(list, personal, { limit: 4, start: 1 })
  assert.equal(added, 2)
  assert.deepEqual(results.map((x) => x.title), ['One', 'Two', 'Three', 'Four'])
})

test('isCatalogWaveRow: личный каталожный лайк не считается запасным каталогом', () => {
  assert.equal(isCatalogWaveRow({ id: 'cat:2231', source: 'catalog', artist: 'A', title: 'B' }), true)
  assert.equal(isCatalogWaveRow({ id: 'cat:2231', source: 'catalog', artist: 'A', title: 'B', personal: true }), false)
  assert.equal(PERSONAL_SHARE, 0.3)
})
