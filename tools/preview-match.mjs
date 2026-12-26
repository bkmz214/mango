// Выбор превью для аудиовектора: не брать оригинал для slowed/ремикса и наоборот.

import { normalizeKey } from './catalog.mjs'
import { describeVersion } from './version-taste.mjs'

const versionTags = new Set([
  'slowed', 'super-slowed', 'sped-up', 'nightcore', 'daycore', 'phonk-remix',
  'remix', 'mashup', 'tiktok-version', 'cover', 'acoustic', 'live',
  'instrumental', 'bass-boosted', '8d', 'edit', 'reverb',
])
const NON_CORE = new Set(['reverb', 'edit', 'bass-boosted', '8d'])
const MUST_MATCH = new Set(['slowed', 'super-slowed', 'sped-up', 'nightcore', 'daycore', 'cover'])

const tagsOf = (artist, title) => new Set(describeVersion({ artist, title }).tags)

export function pickMatchingPreview(results, { artist = '', title = '', duration = 0 } = {}) {
  const targetTags = tagsOf(artist, title)
  const required = [...targetTags].filter((t) => MUST_MATCH.has(t))
  const targetArtist = normalizeKey(String(artist || ''), '').split('|')[0]
  const dur = Number(duration) || 0
  const list = (Array.isArray(results) ? results : []).filter((x) => x && x.preview)
  let best = null
  let bestScore = -Infinity
  for (let i = 0; i < list.length; i += 1) {
    const c = list[i]
    const cTags = tagsOf(c.artist, c.title)
    if (required.length && !required.some((t) => cTags.has(t))) continue
    let conflict = false
    for (const t of cTags) {
      if (!targetTags.has(t) && versionTags.has(t) && !NON_CORE.has(t)) { conflict = true; break }
    }
    if (conflict) continue
    let score = -i * 0.1
    const candArtist = normalizeKey(String(c.artist || ''), '').split('|')[0]
    if (targetArtist && candArtist === targetArtist) score += 2
    for (const t of cTags) if (targetTags.has(t)) score += 3
    const cd = Number(c.duration) || 0
    if (dur > 0 && cd > 0) {
      const diff = Math.abs(cd - dur)
      if (diff <= 5) score += 4
      else if (diff <= 12) score += 1
      else if (diff > 25 && !targetTags.has('live')) score -= 3
    }
    if (score > bestScore) { bestScore = score; best = c }
  }
  return best
}
