import test from 'node:test'
import assert from 'node:assert/strict'
import { rankCatalog, deezerMetadata } from './catalog-search.mjs'

const title = 'Рюмка водки на столе'
const song = { title, artist: 'Григорий Лепс', source: 'deezer', popularity: 819230, artistPhoto: 'https://example.org/a.jpg' }

test('Deezer: сырой rank и фото артиста, отсутствующие поля не подменяем нулём', () => {
  assert.deepEqual(deezerMetadata({ rank: 0, artist: { picture_medium: song.artistPhoto } }), { popularity: 0, artistPhoto: song.artistPhoto })
  assert.deepEqual(deezerMetadata({ rank: 819230 }), { popularity: 819230 })
  assert.deepEqual(deezerMetadata({}), {})
})

test('популярность до отсечения; дубль Яндекса сохраняет метаданные в любом порядке', () => {
  const ym = { source: 'yandex', artist: song.artist, title, id: 'ym:12' }
  const rows = Array.from({ length: 90 }, (_, i) => ({ title, artist: `Другой ${i}`, source: 'yandex' }))
  for (const pair of [[ym, song], [song, ym]]) {
    const [top] = rankCatalog(title, [...rows, ...pair, { ...song, popularity: 2 }], 1)
    assert.equal(top.id, ym.id)
    assert.equal(top.popularity, song.popularity)
    assert.equal(top.artistPhoto, song.artistPhoto)
  }
})

test('артист до или после названия перевешивает популярное частичное совпадение', () => {
  const rows = [{ ...song, artist: 'Другой', popularity: 999999 }, { ...song, title: 'Водопад', popularity: 999999 }, song]
  for (const q of ['лепс рюмка водки', 'рюмка водки лепс', 'Григорий Лепс рюмка']) {
    const [top] = rankCatalog(q, rows, 1)
    assert.equal(top.artist, song.artist)
    assert.equal(top.title, title)
  }
})

test('нерелевантный шум источника без слов запроса отсекается, стоп-слова не мешают', () => {
  const noise = { title: 'Совсем другая песня', artist: 'Чужой певец', source: 'itunes', popularity: 999999 }
  const real = { title: 'Рюмка водки на столе', artist: 'Григорий Лепс', source: 'itunes', popularity: 10 }
  const out = rankCatalog('Григорий Лепс Рюмка водки', [noise, real], 20)
  assert.deepEqual(out.map(x => x.title), ['Рюмка водки на столе'])
  const withStop = rankCatalog('the Рюмка водки', [{ ...real, title: 'The рюмка водки' }, noise], 20)
  assert.equal(withStop.length, 1)
})


test('без rank сохраняется исходная последовательность равноценных треков артиста', () => {
  const rows = ['Песня два', 'Песня один', 'Песня три'].map(title => ({ title, artist: 'Григорий Лепс', source: 'itunes' }))
  assert.deepEqual(rankCatalog('Лепс', rows, 2).map(x => x.title), ['Песня два', 'Песня один'])
})
