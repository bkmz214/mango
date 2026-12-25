import { describe, expect, it } from 'vitest'
import { decodeTrackLink, encodeTrackLink, exactVersion, type SharedTrack } from './trackLink'

describe('track link', () => {
  const sample: SharedTrack = { title: 'Song (Nightcore)', artist: 'Artist', duration: 185 }

  it('round-trips app and HTTPS direct links without a local identity', () => {
    const app = encodeTrackLink(sample)
    expect(app.startsWith('mangomusic://track/')).toBe(true)
    expect(decodeTrackLink(app)).toEqual(sample)
    const origin = 'https://music.example'
    const web = encodeTrackLink(sample, origin)
    expect(web).toBe(origin + '/#track/' + app.slice('mangomusic://track/'.length))
    expect(decodeTrackLink(web, origin)).toEqual(sample)
    expect(decodeTrackLink(web, origin + '.evil')).toBeNull()
    expect(decodeTrackLink(web)).toBeNull()
  })

  it('does not substitute an original, another recording or ambiguous matches', () => {
    const row = { ...sample, title: 'Волна (Live)', key: 'cat:ym:123' }
    const shared = decodeTrackLink(encodeTrackLink(row))!
    expect(shared.ref).toBe('ym:123')
    const other = [{ ...row, title: 'Волна' }, { ...row, key: 'ym:124' }, { ...row, duration: 150 }]
    expect(exactVersion(shared, other)).toEqual([])
    expect(exactVersion(shared, [...other, row])).toEqual([row])
    expect(exactVersion(sample, [sample, sample])).toEqual([])
  })

  it('drops private fields and unsafe cover URLs', () => {
    const row = { ...sample, songId: 'private', key: 's:private', cover: 'https://localhost/cover?secret' }
    expect(decodeTrackLink(encodeTrackLink(row))).toEqual(sample)
    expect(() => encodeTrackLink({ ...sample, title: 'C:\\test.mp3' })).toThrow()
  })

  it('rejects unsafe schemes, host spoofing, oversized and invalid metadata', () => {
    expect(decodeTrackLink('javascript:alert(1)')).toBeNull()
    expect(decodeTrackLink('https://music.example.evil/track/abc')).toBeNull()
    expect(decodeTrackLink('mangomusic://track/' + 'x'.repeat(5000))).toBeNull()
    expect(decodeTrackLink('mangomusic://track/v1/' + btoa(JSON.stringify({ ...sample, duration: -1 })).replace(/=+$/, ''))).toBeNull()
    expect(decodeTrackLink('mangomusic://track/v1/' + btoa(JSON.stringify({ ...sample, id: 'private' })).replace(/=+$/, ''))).toBeNull()
  })
})
