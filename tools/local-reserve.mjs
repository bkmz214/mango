import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { cacheFileOk } from './cache-lru.mjs'

export function localReserve(dir) {
  const stamp = key => path.join(dir, 'reserve-' + createHash('sha256').update(key).digest('hex') + '.json')
  const validName = name => typeof name === 'string' && /^[a-f0-9]{32}\.m4a$/.test(name)
  return {
    find(key) {
      try {
        const row = JSON.parse(fs.readFileSync(stamp(key), 'utf8'))
        if (row.v !== 1 || row.key !== key || !validName(row.name)) return null
        const file = path.join(dir, row.name)
        const st = fs.lstatSync(file)
        return st.isFile() && st.size === row.bytes && st.mtimeMs === row.mtime && cacheFileOk(file) ? file : null
      } catch { return null }
    },
    publish(key, file) {
      const name = path.basename(file)
      if (!validName(name) || path.resolve(file) !== path.resolve(dir, name)) return
      const dest = stamp(key)
      const tmp = dest + '.' + process.pid + '.tmp'
      try {
        const st = fs.lstatSync(file)
        if (!st.isFile() || !cacheFileOk(file)) return
        fs.writeFileSync(tmp, JSON.stringify({ v: 1, key, name, bytes: st.size, mtime: st.mtimeMs }))
        fs.renameSync(tmp, dest)
      } catch {
        try { fs.rmSync(tmp, { force: true }) } catch { /* cache is optional */ }
      }
    },
  }
}
