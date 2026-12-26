// Единая развязка источников для POST /download.
// Любой id (ym:, cat:ym:, yt:, sc:, dz:, cat:NNN) определяется без слепого ухода в deezerTrack.

export async function resolveDownloadRequest(body = {}, deps = {}) {
  const deezerFn = deps.deezerTrack || (typeof deps === 'function' ? deps : null)
  const rawId = String(body?.id || '').trim()
  const ymFromMeta = /^\d+$/.test(String(body?.ymId || '')) ? String(body.ymId) : ''
  if (!rawId && ymFromMeta) {
    const id = 'ym:' + ymFromMeta
    return { kind: 'ym', meta: { ...body, id, ymImportId: id } }
  }
  if (!rawId) throw new Error('Не указан источник или ID для скачивания')

  const ymMatch = rawId.match(/^(?:cat:)?ym:(\d+)/)
  if (ymMatch || (ymFromMeta && (rawId.startsWith('cat:') || body.source === 'yandex'))) {
    const digits = ymMatch ? ymMatch[1] : ymFromMeta
    const id = 'ym:' + digits
    return { kind: 'ym', meta: { ...body, id, ymImportId: id } }
  }

  if (/^(?:cat:)?(?:yt:|sc:)/i.test(rawId) || rawId.startsWith('sc:')) {
    return { kind: 'yt', meta: { ...body } }
  }

  // Deezer: dz:777, cat:dz:777, cat:777 или просто числовой ID.
  const dzMatch = rawId.match(/^(?:(?:cat:)?dz:|cat:)?(\d+)$/)
  if (dzMatch) {
    const digits = dzMatch[1]
    if (!deezerFn) throw new Error('Источник скачивания deezer недоступен')
    const dz = await deezerFn(digits)
    if (!dz || !dz.title) throw new Error('deezer track ' + digits + ' not found')
    return { kind: 'yt', meta: { ...dz, id: 'dz:' + digits, url: undefined } }
  }

  return { kind: 'yt', meta: { ...body } }
}

/**
 * Скачивание трека Яндекса с автоматическим переходом на YouTube, если запись на
 * Яндексе недоступна (снята правообладателем / нет прав). Файл сохраняется с
 * исходным суффиксом [ym-ID] (ymImportId сохранён), поэтому повторный импорт
 * плейлиста видит его как уже скачанный и не качает заново. Истёкший токен или
 * сбой сети сюда НЕ переводятся в YouTube — они поднимаются наверх как есть.
 */
export async function downloadYmWithFallback(meta = {}, deps = {}, onProgress = () => {}) {
  const ymFn = deps.ymDownload
  const ytFn = deps.ytDownload
  const onLog = deps.onLog || (() => {})
  if (!ymFn || !ytFn) throw new Error('downloadYmWithFallback: нужны ymDownload и ytDownload')
  try {
    return await ymFn(meta, onLog, onProgress)
  } catch (e) {
    const unavailable = e?.kind === 'unavailable' || e?.code === 'YM_TRACK_UNAVAILABLE'
    if (!unavailable) throw e
    onLog('яндекс: запись недоступна — качаю точную копию с YouTube')
    return ytFn({ ...meta, url: undefined, id: meta.id, ymImportId: meta.ymImportId || meta.id }, onLog, onProgress)
  }
}
