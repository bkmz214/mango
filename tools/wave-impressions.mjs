/**
 * Журнал показов волны и исходов для Wave 2.0.
 *
 * Файл DATA_DIR/wave-policy.json хранит:
 *   - clusters / nextClusterId — стабильные id направлений (для бандита);
 *   - arms — Beta-статистику по рукам (источник × корзина × кластер);
 *   - pending — показанные, но ещё не закрытые треки (для атрибуции события);
 *   - recent — последние закрытые исходы;
 *   - stats — счётчики для /wave/quality по рукам.
 *
 * Ошибки чтения/записи не должны ронять волну: файл — вспомогательный.
 */
import fs from 'node:fs'
import path from 'node:path'
import { trackKey, playedRatio } from './rank.mjs'
import { armKeyFor, rewardForEvent, updateArm, armPosterior, ARM_HALF_LIFE_DAYS, DAY } from './wave-policy.mjs'

const TTL_MS = 12 * 60 * 60 * 1000
const MAX_PENDING_AGE_MS = 24 * 60 * 60 * 1000

function freshState() {
  return { v: 1, arms: {}, clusters: [], nextClusterId: 1, pending: [], recent: [], stats: {} }
}

function validState(raw) {
  const base = freshState()
  if (!raw || typeof raw !== 'object') return base
  return {
    v: 1,
    arms: raw.arms && typeof raw.arms === 'object' ? raw.arms : {},
    clusters: Array.isArray(raw.clusters) ? raw.clusters : [],
    nextClusterId: Number.isFinite(Number(raw.nextClusterId)) ? Number(raw.nextClusterId) : 1,
    pending: Array.isArray(raw.pending) ? raw.pending.filter((x) => x && typeof x === 'object') : [],
    recent: Array.isArray(raw.recent) ? raw.recent.filter((x) => x && typeof x === 'object') : [],
    stats: raw.stats && typeof raw.stats === 'object' ? raw.stats : {},
  }
}

function statOf(st, key, meta = {}) {
  let s = st.stats[key]
  if (!s) {
    s = {
      shown: 0, started: 0, liked: 0, finished: 0, skipped: 0, quickSkips: 0,
      rewardSum: 0, rewardCount: 0,
      clusterId: meta.clusterId || 'other',
      bucket: meta.bucket || 'core',
      source: meta.source || 'catalog',
    }
    st.stats[key] = s
  } else if (meta.clusterId && s.clusterId === 'other') {
    s.clusterId = meta.clusterId
    s.bucket = meta.bucket || s.bucket
    s.source = meta.source || s.source
  }
  return s
}

function fallbackArm(it, index) {
  const source = it.songId ? 'local' : (it.source && it.source !== 'catalog' ? String(it.source) : 'catalog')
  const bucket = it.songId ? 'local' : (it.source && it.source !== 'catalog' ? 'online' : 'fallback')
  const clusterId = source === 'catalog' ? 'other' : source
  return {
    clusterId, bucket, source, explore: true,
    armKey: armKeyFor({ clusterId, bucket, source }),
  }
}

export function createWaveStore(file, { maxPending = 400, maxRecent = 800 } = {}) {
  let state = freshState()
  try {
    if (file && fs.existsSync(file)) state = validState(JSON.parse(fs.readFileSync(file, 'utf8')))
  } catch { /* повреждённый файл — начинаем с чистого журнала, волна не должна падать */ }
  let lastError = ''

  function save() {
    if (!file) return false
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
      fs.writeFileSync(tmp, JSON.stringify(state))
      fs.renameSync(tmp, file)
      lastError = ''
      return true
    } catch (e) {
      lastError = String((e && e.message) || e)
      return false
    }
  }

  function prunePending(now) {
    state.pending = state.pending
      .filter((p) => p && Number(now) - Number(p.shownAt || 0) <= MAX_PENDING_AGE_MS)
      .slice(-maxPending)
  }

  function recordWave({ waveId, results = [], now = Date.now() } = {}) {
    if (!waveId || !Array.isArray(results) || !results.length) return 0
    let added = 0
    for (let i = 0; i < results.length; i += 1) {
      const it = results[i] || {}
      const key = trackKey(it.artist, it.title)
      if (key === '|') continue
      const arm = it.arm && typeof it.arm === 'object' ? it.arm : fallbackArm(it, i)
      const source = String(arm.source || it.source || 'catalog')
      const bucket = String(arm.bucket || (it.songId ? 'local' : 'core'))
      const clusterId = String(arm.clusterId || (source === 'catalog' ? 'other' : source))
      const armKey = arm.armKey || armKeyFor({ clusterId, bucket, source })
      state.pending.push({
        id: `${waveId}:${i}`,
        waveId,
        key,
        catalogId: it.id || '',
        title: String(it.title || '').slice(0, 160),
        artist: String(it.artist || '').slice(0, 160),
        source, bucket, clusterId, armKey,
        explore: Boolean(arm.explore),
        slot: i,
        shownAt: Number(now) || Date.now(),
        started: false,
      })
      statOf(state, armKey, { clusterId, bucket, source }).shown++
      added += 1
    }
    prunePending(now)
    save()
    return added
  }

  function likedTracksBefore(ev) {
    const key = trackKey(ev.artist, ev.title)
    const ts = Number(ev.ts) || Date.now()
    return state.recent.some((r) => r.key === key && r.eventType === 'like' && Number(r.at) <= ts)
  }

  function attributeEvent(ev, now = null) {
    if (!ev || ev.preview || ev.technical) return null
    const type = String(ev.type || '')
    if (!type || type === 'dislike') return null
    const key = trackKey(ev.artist, ev.title)
    if (key === '|') return null
    const at = Number(ev.ts) || Number(now) || Date.now()
    const ref = Number(now) || at
    prunePending(ref)
    // Ищем самый свежий показ этого трека, который ещё не закрыт исходом.
    let match = null
    for (let i = state.pending.length - 1; i >= 0; i -= 1) {
      const p = state.pending[i]
      if (p.key !== key) continue
      if (ref < Number(p.shownAt) - 60000) continue
      if (ref - Number(p.shownAt) > TTL_MS) continue
      match = p
      break
    }
    if (!match) return null
    if (type === 'start') {
      const st = statOf(state, match.armKey, match)
      if (!match.started) {
        match.started = true
        match.startedAt = at
        st.started++
        save()
      }
      return { impression: match, finalized: false }
    }
    if (type !== 'like' && type !== 'finish' && type !== 'skip') return null
    // Импрессия закрывается первым исходом; последующие события (например,
    // skip после like) уже не находят pending и не штрафуют трек.
    const idx = state.pending.indexOf(match)
    if (idx >= 0) state.pending.splice(idx, 1)
    const st = statOf(state, match.armKey, match)
    if (type === 'like') st.liked++
    else if (type === 'finish') st.finished++
    else {
      st.skipped++
      const ratio = playedRatio(ev)
      if (ratio != null && ratio <= 0.15) st.quickSkips++
    }
    const reward = rewardForEvent({ ...ev, afterLike: type === 'skip' && likedTracksBefore(ev) })
    if (reward != null) {
      st.rewardSum = Math.round(((st.rewardSum || 0) + reward) * 1000) / 1000
      st.rewardCount++
      const prior = state.clusters.find((c) => c.id === match.clusterId)?.share
      const priorMean = match.bucket === 'explore' || match.bucket === 'core'
        ? Math.max(0.1, Number(prior) || 0.3)
        : 0.3
      updateArm(state.arms, match.armKey, priorMean, reward, at)
    }
    const rec = {
      waveId: match.waveId,
      key,
      catalogId: match.catalogId,
      artist: match.artist,
      title: match.title,
      source: match.source,
      clusterId: match.clusterId,
      bucket: match.bucket,
      armKey: match.armKey,
      reward,
      eventType: type,
      started: Boolean(match.started),
      at,
    }
    state.recent.push(rec)
    if (state.recent.length > maxRecent) state.recent = state.recent.slice(-maxRecent)
    save()
    return { impression: match, finalized: true, reward }
  }

  function quality(now = Date.now()) {
    const byArm = {}
    const totals = { shown: 0, started: 0, liked: 0, finished: 0, skipped: 0, quickSkips: 0, rewardCount: 0 }
    for (const [key, s] of Object.entries(state.stats)) {
      const rewardCount = s.rewardCount || 0
      const row = {
        ...s,
        clusterId: s.clusterId || 'other',
        bucket: s.bucket || 'core',
        source: s.source || 'catalog',
        likeRate: s.shown ? s.liked / s.shown : null,
        finishRate: s.shown ? s.finished / s.shown : null,
        skipRate: s.skipped && s.started ? s.skipped / s.started : null,
        quickSkipRate: s.started ? s.quickSkips / s.started : null,
        rewardMean: rewardCount ? s.rewardSum / rewardCount : null,
      }
      const arm = state.arms[key]
      if (arm) {
        const prior = state.clusters.find((c) => c.id === s.clusterId)?.share
        const post = armPosterior(arm, Math.max(0.1, Number(prior) || 0.3), now)
        row.posteriorMean = Math.round((post.a / (post.a + post.b)) * 1000) / 1000
      }
      byArm[key] = row
      for (const k of Object.keys(totals)) totals[k] += Number(s[k]) || 0
    }
    return {
      v: 2,
      byArm,
      arms: Object.fromEntries(Object.entries(state.arms).map(([k, v]) => [k, { s: v.s, f: v.f, t: v.t }])),
      clusters: state.clusters.map((c) => ({ id: c.id, share: c.share, evidence: c.evidence })),
      pending: state.pending.length,
      recentCount: state.recent.length,
      totals,
      halfLifeDays: ARM_HALF_LIFE_DAYS,
    }
  }

  return {
    file,
    get state() { return state },
    recordWave,
    attributeEvent,
    quality,
    save,
    get lastError() { return lastError },
  }
}
