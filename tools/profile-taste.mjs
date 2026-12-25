// Only portable listening signals. Never serialize the original event object.
import { LISTEN_TYPES, normalizeYmId } from './rank.mjs'
import { LISTEN_MAX } from './listen-store.mjs'

export function snapshotTasteEvents(events) {
  if (!Array.isArray(events) || events.length > LISTEN_MAX) throw new Error('Недопустимый список событий прослушивания')
  return events.map(event => {
    const { type, ts, artist, title, ratio } = event ?? {}
    if (!LISTEN_TYPES.has(type) || !Number.isSafeInteger(ts) || ts <= 0 ||
        typeof artist !== 'string' || typeof title !== 'string' || !title.trim() ||
        (ratio != null && (!Number.isFinite(ratio) || ratio < 0 || ratio > 1))) {
      throw new Error('Некорректное событие прослушивания')
    }
    const row = { type, ts, artist, title }
    if (ratio != null) row.ratio = ratio
    for (const key of ['pos', 'dur']) {
      if (event[key] == null) continue
      if (!Number.isFinite(event[key]) || event[key] < 0) throw new Error('Некорректное время прослушивания')
      row[key] = event[key]
    }
    for (const key of ['preview', 'selected', 'personalWave']) {
      if (event[key] == null) continue
      if (typeof event[key] !== 'boolean') throw new Error('Некорректный признак прослушивания')
      row[key] = event[key]
    }
    if (event.station) {
      if (typeof event.station !== 'string' || !/^[a-z]{3,12}:[^/\\\r\n]{1,116}$/i.test(event.station) || event.station.length > 120) throw new Error('Некорректная станция')
      row.station = event.station
    }
    if (event.ytId) {
      if (typeof event.ytId !== 'string' || !/^[\w-]{11}$/.test(event.ytId)) throw new Error('Некорректная версия записи')
      row.ytId = event.ytId
    }
    if (event.ymId) {
      row.ymId = normalizeYmId(event.ymId)
      if (!row.ymId) throw new Error('Некорректный идентификатор Яндекс Музыки')
    }
    return row
  })
}
