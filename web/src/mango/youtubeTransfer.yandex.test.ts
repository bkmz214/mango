import { expect, it, vi } from 'vitest'

vi.mock('../api', () => ({
  hubCall: vi.fn(async (path: string) => {
    if (path.startsWith('/catalog-search')) return JSON.stringify({ results: [{ id: 'cat:9', artist: 'A', title: 'B', duration: 100 }] })
    throw new Error('unexpected ' + path)
  }),
  hubSearch: vi.fn(async () => [{ id: 'cat:9', artist: 'A', title: 'B', duration: 100 }]),
  searchSongs: vi.fn(async () => []),
}))

it('yandexPreviewToRows переводит ответ Яндекса в Preview с длительностью треков и пропусками', async () => {
  const mod = await import('./youtubeTransfer') as any
  expect(typeof mod.yandexPreviewToRows).toBe('function')
  const preview = mod.yandexPreviewToRows({
    title: 'Мой Яндекс',
    count: 2,
    tracks: [
      { id: '1', artist: 'A', title: 'B', duration: 200, cover: 'https://img/1.jpg' },
      { id: '2', artist: 'C', title: 'D', duration: 180 },
    ],
    missing: [2],
  })
  expect(preview.title).toBe('Мой Яндекс')
  expect(preview.cover).toBe('https://img/1.jpg')
  expect(preview.rows.length).toBe(3)
  expect(preview.rows[0]).toMatchObject({ index: 0, label: 'A — B', duration: 200 })
  expect(preview.rows[1]).toMatchObject({ index: 1, issue: expect.any(String) })
  expect(preview.rows[2]).toMatchObject({ index: 2, label: 'C — D', duration: 180 })
})

it('matchRows использует duration строки Яндекса (а не только таймкоды) для оценки длительности', async () => {
  const mod = await import('./youtubeTransfer') as any
  const picks = await mod.matchRows(
    [{ index: 0, label: 'A — B', duration: 100 }],
    new AbortController().signal,
  )
  expect(picks[0].track?.id).toBe('cat:9')
  // span=100 против duration=100 у трека — расхождения длительности нет.
  expect(picks[0].issue || '').not.toContain('Длительность')
})
