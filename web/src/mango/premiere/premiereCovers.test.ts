import { describe, expect, it } from 'vitest'
import { pickDeckCovers } from './premiereCovers'

const clusters = [
  { id: 1, cover_url: 'https://img/one.jpg' },
  { id: 2, tag: 'indie', cover_url: 'https://img/two.jpg' },
  { id: 3, cover_url: 'https://img/three.jpg' },
  { id: 4, cover_url: '' },
  { id: 5, cover_url: null },
]

describe('pickDeckCovers', () => {
  it('ставит выбранные жанры, затем обложки песен, затем остальные жанры', () => {
    expect(pickDeckCovers({
      clusters,
      selected: ['indie'],
      picks: [{ cover: 'https://img/pick.jpg' }, { cover: null }],
      limit: 5,
    })).toEqual([
      'https://img/two.jpg',
      'https://img/pick.jpg',
      'https://img/one.jpg',
      'https://img/three.jpg',
    ])
  })

  it('возвращает только уникальные непустые URL и уважает лимит', () => {
    const covers = pickDeckCovers({
      clusters: [
        ...clusters,
        { id: 6, cover_url: ' https://img/one.jpg ' },
        { id: 7, cover_url: '   ' },
      ],
      selected: [2, 'indie'],
      picks: [{ cover: 'https://img/two.jpg' }],
      limit: 2,
    })
    expect(covers).toEqual(['https://img/two.jpg', 'https://img/one.jpg'])
  })

  it('не выдумывает обложки при пустых данных и корректно обрабатывает нулевой лимит', () => {
    expect(pickDeckCovers({ clusters: [], selected: [1], picks: [{ cover: '' }], limit: 5 })).toEqual([])
    expect(pickDeckCovers({ clusters, picks: [{ cover: 'https://img/pick.jpg' }], limit: 0 })).toEqual([])
  })

  it('по умолчанию отдаёт не больше пяти обложек', () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ id: i, cover_url: `https://img/${i}.jpg` }))
    expect(pickDeckCovers({ clusters: many })).toHaveLength(5)
  })
})
