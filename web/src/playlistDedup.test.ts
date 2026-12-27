import { describe, expect, it } from 'vitest'
import { findExistingTrack, plTrackKey } from './playlistDedup'

describe('дедупликация треков перед добавлением в плейлист', () => {
  const list = [
    { id: 'nd-1', artist: 'Qura & pipenpodol', title: 'Night Dancer...' },
    { id: 'cat:77', artist: 'Other', title: 'Song' },
  ]

  it('находит по точному songId даже если название не передано', () => {
    expect(findExistingTrack(list, { id: 'nd-1' })?.id).toBe('nd-1')
  })

  it('находит ту же песню по паре исполнитель+название без учёта регистра и пробелов (каталог vs Navidrome)', () => {
    expect(findExistingTrack(list, { id: 'cat:999', artist: ' qura &  PIPENPODOL ', title: 'night dancer...' })?.id).toBe('nd-1')
    expect(plTrackKey('A', 'B')).toBe(plTrackKey(' a ', 'b '))
  })

  it('не срабатывает на разные песни или когда у нового трека нет ни id совпадения, ни пары артист+название', () => {
    expect(findExistingTrack(list, { id: 'new', artist: 'Qura', title: 'Other song' })).toBeNull()
    expect(findExistingTrack(list, { id: 'new', artist: '', title: 'Night Dancer...' })).toBeNull()
  })
})
