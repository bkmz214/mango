import fs from 'node:fs'
import path from 'node:path'

export function savedArtwork(dir, songs, id) {
  const song = songs?.find(s => s.id === id && s.size !== 0)
  const match = song?.path?.match(/^Import[/\\]([^/\\:]+)\.(?:mp3|m4a)$/i)
  if (!match) return null
  const file = path.join(dir, match[1] + '-cover.jpg')
  try {
    const stat = fs.lstatSync(file)
    if (stat.isFile() && stat.size <= 2 * 1024 * 1024) return fs.readFileSync(file)
  } catch { /* no saved image */ }
  return null
}

export async function publishTagged(tagged, final, cover, embed) {
  const embedded = cover && await embed(tagged, cover)
  const pending = final + '.partial'
  fs.copyFileSync(tagged, pending)
  fs.renameSync(pending, final)
  fs.rmSync(tagged, { force: true })
  if (embedded) fs.rmSync(cover, { force: true })
  else if (cover) {
    const saved = path.join(path.dirname(cover), path.parse(final).name + '-cover.jpg')
    try { fs.renameSync(cover, saved) } catch { /* preserve the original image */ }
  }
}
