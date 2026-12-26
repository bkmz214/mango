// Офлайн-замер очереди на копии реального каталога и истории (B2.3).
// Запуск: node tools/queue-bench.mjs
// Живые data/* не меняются: копируются в build/tmp-bench-<pid>/ и удаляются в finally.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { openCatalog, normalizeKey } from './catalog.mjs'
import { rankCatalog, buildProfile } from './wave-catalog.mjs'
import { withManualDislikes } from './rank.mjs'
import { describeVersion, arrangeVersions, capSpeedVersions } from './version-taste.mjs'
import { spaceArtists } from './artist-spacing.mjs'

const artistPrimary = (t) => normalizeKey(String(t?.artist || '').split(/[,,&]/)[0], '').split('|')[0]

/** Чистые метрики окна/первых 20 слотов для готовой очереди. */
export function queueMetrics(queue, { familiarArtists = new Set(), window = 4, top = 20 } = {}) {
  const head = queue.slice(0, top)
  const n = Math.max(1, head.length)
  let artistWindowRepeats = 0
  let windowPairs = 0
  for (let i = 0; i < head.length; i += 1) {
    const a = artistPrimary(head[i])
    for (let j = Math.max(0, i - (window - 1)); j < i; j += 1) {
      windowPairs += 1
      if (a && artistPrimary(head[j]) === a) artistWindowRepeats += 1
    }
  }
  let adjacentArtistDup = 0
  for (let i = 1; i < head.length; i += 1) if (artistPrimary(head[i]) && artistPrimary(head[i]) === artistPrimary(head[i - 1])) adjacentArtistDup += 1
  const works = head.map((t) => describeVersion(t).work || normalizeKey(t.artist, t.title))
  let workRepeats = 0
  for (let i = 0; i < works.length; i += 1) {
    for (let j = 0; j < i; j += 1) if (works[i] === works[j]) { workRepeats += 1; break }
  }
  const familiar = head.filter((t) => familiarArtists.has(normalizeKey(t.artist, '').split('|')[0]) || familiarArtists.has(String(t.artist || '').toLowerCase())).length
  const playable = head.filter((t) => Boolean(t.preview_url || t.preview || t.songId || t.id)).length
  const avgScore = head.reduce((s, t) => s + (Number(t.score) || 0), 0) / n
  return {
    tracks: head.length,
    artistWindowRepeatShare: windowPairs ? artistWindowRepeats / windowPairs : 0,
    adjacentArtistRepeatShare: (Math.max(1, head.length - 1) && adjacentArtistDup / Math.max(1, head.length - 1)) || 0,
    workRepeatShare: workRepeats / n,
    familiarShare: familiar / n,
    unfamiliarShare: (head.length - familiar) / n,
    playableShare: playable / n,
    avgScore,
  }
}

function mergeMetrics(list) {
  const keys = Object.keys(list[0] || {}).filter((k) => k !== 'tracks')
  const out = { batches: list.length }
  for (const k of keys) out[k] = list.reduce((s, m) => s + m[k], 0) / Math.max(1, list.length)
  return out
}

export function runOfflineBench({ dataDir = path.join(process.cwd(), 'data'), batches = 20, headLimit = 20 } = {}) {
  const tmpDir = path.join(process.cwd(), 'build', `tmp-bench-${process.pid}`)
  fs.rmSync(tmpDir, { recursive: true, force: true })
  fs.mkdirSync(tmpDir, { recursive: true })
  let db = null
  try {
    for (const name of ['catalog.db', 'catalog.db-wal', 'catalog.db-shm', 'listen.json', 'dislikes.json']) {
      const src = path.join(dataDir, name)
      if (fs.existsSync(src)) fs.copyFileSync(src, path.join(tmpDir, name))
    }
    db = openCatalog(path.join(tmpDir, 'catalog.db'))
    const listen = JSON.parse(fs.readFileSync(path.join(tmpDir, 'listen.json'), 'utf8'))
    const dislikesRaw = fs.existsSync(path.join(tmpDir, 'dislikes.json')) ? JSON.parse(fs.readFileSync(path.join(tmpDir, 'dislikes.json'), 'utf8')) : []
    const events = withManualDislikes(listen.events || [], Array.isArray(dislikesRaw) ? dislikesRaw : [])
    const profile = buildProfile(db, events)
    const familiarArtists = new Set()
    for (const ev of listen.events || []) {
      if (ev?.artist && ev.type !== 'skip') familiarArtists.add(String(ev.artist).toLowerCase())
      if (ev?.artist) familiarArtists.add(normalizeKey(ev.artist, '').split('|')[0])
    }
    for (const a of profile.topArtists || []) familiarArtists.add(String(a).toLowerCase())

    const beforeAll = []
    const afterAll = []
    for (let b = 1; b <= batches; b += 1) {
      // Как в хабе: 3 направления со своим perArtist=2 склеиваются в одну очередь —
      // именно после такой склейки появляются повторы одного исполнителя.
      const dirs = [0, 1, 2].map((d) => rankCatalog(db, { profile, limit: 20, visible: 20, perArtist: 2, novelty: 0.3, salt: b * 17 + d * 101 }))
      const merged = []
      const seen = new Set()
      for (let i = 0; i < 20; i += 1) {
        for (const dir of dirs) {
          const t = dir[i]
          if (t && !seen.has(t.id)) { seen.add(t.id); merged.push(t) }
        }
      }
      const base = arrangeVersions(merged)
      const before = capSpeedVersions(base, { head: 8, maxInHead: 1, maxShare: 0.15 })
      const previous = (listen.events || []).filter((e) => e.type === 'play' || e.type === 'like').slice(-1)[0]
      const after = spaceArtists(before, { previous: previous ? { artist: previous.artist, title: previous.title } : undefined, window: 4, head: 15 })
      beforeAll.push(queueMetrics(before, { familiarArtists, top: headLimit }))
      afterAll.push(queueMetrics(after, { familiarArtists, top: headLimit }))
    }
    return {
      profileTopArtists: profile.topArtists,
      catalogVectors: db.prepare('SELECT COUNT(*) AS n FROM vectors').get().n,
      familiarArtists: familiarArtists.size,
      before: mergeMetrics(beforeAll),
      after: mergeMetrics(afterAll),
    }
  } finally {
    if (db) try { db.close() } catch { /* уже закрыта */ }
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const res = runOfflineBench({})
  const pct = (x) => (x * 100).toFixed(1) + '%'
  const row = (m) => [
    pct(m.artistWindowRepeatShare), pct(m.adjacentArtistRepeatShare), pct(m.workRepeatShare),
    pct(m.familiarShare), pct(m.unfamiliarShare), pct(m.playableShare), m.avgScore.toFixed(3),
  ].join(' | ')
  console.log(`Векторов в каталоге: ${res.catalogVectors}, знакомых артистов в истории: ${res.familiarArtists}, топ-5: ${(res.profileTopArtists || []).join(', ')}`)
  console.log('Метрика топ-20 (среднее по ' + res.before.batches + ' батчам) | Повтор артиста в окне 4 | Артист подряд | Повтор версии (work) | Любимые/знакомые | Незнакомые | Проходят фильтр наличия звука | Средний score')
  console.log('ДО    | ' + row(res.before))
  console.log('ПОСЛЕ | ' + row(res.after))
}
