import { describe, expect, it } from 'vitest'
import { isOfficialYoutube, rankSearch, songsOnly } from './smartSearch'

const yt = (artist: string, title: string, id = 'yt:1') => ({ id, artist, title, source: 'youtube', duration: 180 })

describe('songsOnly: официальный YouTube без суффикса Topic', () => {
  it('оставляет официальный ролик артиста на его канале', () => {
    const face = yt('Face Music', 'FACE – Лиза (prod. by NVSTY BEAST)', 'yt:XBayAWPvqPc')
    expect(isOfficialYoutube(face)).toBe(true)
    expect(songsOnly([face])).toHaveLength(1)
  })

  it('отсекает lyric/slowed-ролики чужих каналов и оставляет Topic', () => {
    const rows = [
      yt('reserviwe', 'FACE - ЛИЗА (текст песни)', 'yt:b1'),
      yt('Anateru', 'FACE – Лиза (slowed + reverb)', 'yt:b2'),
      yt('DJ - Topic', 'FACE – Лиза', 'yt:b3'),
    ]
    expect(songsOnly(rows).map(r => r.id)).toEqual(['yt:b3'])
  })

  it('не трогает обычные результаты каталога', () => {
    expect(songsOnly([{ id: 'ym:1', artist: 'Another', title: 'FACE', source: 'yandex' }])).toHaveLength(1)
  })

  it('официальный ролик Face Music оказывается первым по запросу «face лиза»', () => {
    const rows = [
      yt('Face Music', 'FACE – Лиза (prod. by NVSTY BEAST)', 'yt:XBayAWPvqPc'),
      yt('reserviwe', 'FACE - ЛИЗА (текст песни)', 'yt:b1'),
      { id: 'a', artist: 'Milan Stankovic', title: 'Face', source: 'deezer' },
      { id: 'b', artist: 'антон не даня', title: 'лиза', source: 'deezer' },
    ] as any
    expect(rankSearch('face лиза', rows)[0].id).toBe('yt:XBayAWPvqPc')
  })

  it.each(['FACE ЛИЗА', 'Лиза Face', 'Face, Лиза!', 'FACE  Лиза'])('порядок не зависит от регистра и пробелов: %s', (q) => {
    const rows = [
      yt('Face Music', 'FACE – Лиза (prod. by NVSTY BEAST)', 'yt:XBayAWPvqPc'),
      { id: 'a', artist: 'Milan Stankovic', title: 'Face', source: 'deezer' },
      { id: 'b', artist: 'антон не даня', title: 'лиза', source: 'deezer' },
      { id: 'c', artist: 'BROCKHAMPTON', title: 'FACE', source: 'deezer' },
    ] as any
    expect(rankSearch(q, rows)[0].id).toBe('yt:XBayAWPvqPc')
  })
})
