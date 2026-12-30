import fs from 'node:fs'
import path from 'node:path'
import { trackKey, normalizeSongId, normalizeYmId } from './rank.mjs'

/**
 * Журнал прослушиваний: кольцевой буфер в JSON, запись через tmp+rename.
 *
 * Вынесен из `hub-server.mjs` ради тестов — хаб тестами не покрыт вообще, а
 * именно здесь уже случалась молчаливая потеря истории: битый файл читался как
 * «событий нет», запись глотала ошибку диска, и `/listen` всё равно отвечал
 * `ok:true`. Снаружи это выглядело как успешный лайк, которого профиль не
 * получал — без единой строки в логах.
 *
 * Контракт намеренно узкий: `read()` никогда не бросает (журнал не должен
 * ронять хаб), `write()` возвращает число событий или `null` — `null` значит
 * «на диск не легло», и вызывающий обязан сказать об этом честно.
 */
export const LISTEN_MAX = 5000

/** Событие /listen одного формата для журнала и тестов (технические скипы сохраняют флаг technical). */
export function buildListenEvent(b, { stationIdOf = () => '' } = {}) {
  const num = (x) => (Number.isFinite(Number(x)) ? Math.round(Number(x) * 1000) / 1000 : null)
  return {
    ts: Date.now(),
    type: String(b.type || ''),
    key: String(b.key || '').trim() || trackKey(b.artist, b.title),
    artist: String(b.artist || '').slice(0, 200),
    title: String(b.title || '').slice(0, 300),
    catalogId: /^cat:\d+$/.test(String(b.key || '')) ? Number(String(b.key).slice(4)) : null,
    songId: normalizeSongId(b.songId),
    ymId: normalizeYmId(b.ymId),
    pos: num(b.pos),
    dur: num(b.dur),
    ratio: num(b.ratio) != null ? num(b.ratio) : (num(b.dur) > 0 ? Math.round(Math.min(1, Math.max(0, (num(b.pos) || 0) / num(b.dur))) * 1000) / 1000 : null),
    station: stationIdOf(b.station),
    preview: Boolean(b.preview) || undefined,
    technical: Boolean(b.technical) || undefined,
    selected: b.type === 'start' && b.selected === true || undefined,
    personalWave: b.type === 'start' && b.personalWave === true && !b.selected && !b.station && !b.preview || undefined,
  }
}
export function createListenStore(file, { max = LISTEN_MAX, log = console.error } = {}) {
  let cached = null
  function stamp() {
    try {
      const st = fs.statSync(file)
      return `${st.mtimeMs}:${st.size}`
    } catch {
      return 'missing'
    }
  }
  function remember(state) {
    cached = { stamp: stamp(), state }
    return state
  }
  function invalidate() { cached = null }
  function read() {
    const now = stamp()
    if (cached && cached.stamp === now) return cached.state
    let text = null
    try { text = fs.readFileSync(file, 'utf8') } catch { return remember({ v: 2, events: [] }) }
    let raw = null
    try {
      raw = JSON.parse(text)
    } catch (e) {
      // Битый файл — это не «истории ещё нет». Уводим его в сторону, чтобы он
      // не пропал при следующей записи, и говорим об этом вслух.
      log('listen read:', String((e && e.message) || e))
      try { fs.renameSync(file, file + '.corrupt-' + Date.now()) } catch { /* уже увели */ }
      return remember({ v: 2, events: [] })
    }
    // Голый массив — формат до версии 2. Раньше он тоже читался как пустой журнал.
    if (Array.isArray(raw)) return remember({ v: 2, events: raw })
    return remember(raw && Array.isArray(raw.events) ? { v: 2, events: raw.events } : { v: 2, events: [] })
  }

  function write(state) {
    invalidate()
    const events = (state && Array.isArray(state.events) ? state.events : []).slice(-max)
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      const tmp = file + '.tmp'
      fs.writeFileSync(tmp, JSON.stringify({ v: 2, events }))
      fs.renameSync(tmp, file)
    } catch (e) {
      // Запрос не роняем, но и не врём: вызывающий вернёт 500, а не ok:true.
      log('listen write:', String((e && e.message) || e))
      return null
    }
    return events.length
  }

  // Backup must not invoke read()'s repair or silently turn an error into an empty profile.
  function snapshot() {
    let stat
    try { stat = fs.lstatSync(file) } catch (error) {
      if (error.code === 'ENOENT') return []
      throw error
    }
    if (!stat.isFile() || stat.size > 32 * 1024 * 1024) throw new Error('Недопустимый журнал прослушиваний')
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))
    const events = Array.isArray(data) ? data : data?.v === 2 ? data.events : null
    if (!Array.isArray(events) || events.length > max) throw new Error('Неизвестный формат журнала прослушиваний')
    return events
  }

  return { read, write, snapshot, file, max }
}
