// Запуск скана Navidrome и ожидание его окончания.
//
// Раньше scanLibrary() только дергал startScan и сразу возвращал true, а хаб
// ставил задаче «готово». Фронт опрашивал библиотеку 12 секунд и, если скан
// на медленном диске ещё шёл, показывал «0 треков» до перезапуска.

const delay = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * @param {{base?:string,query:string,timeoutMs?:number,intervalMs?:number,fetchImpl?:typeof fetch}} opts
 * @returns {Promise<{ok:boolean,count?:number,reason?:string}>}
 */
export async function startAndWaitScan({
  base = 'http://127.0.0.1:4533',
  query,
  timeoutMs = 30000,
  intervalMs = 400,
  fetchImpl = fetch,
} = {}) {
  // В config.json адрес Navidrome хранится вместе с /rest (http://host:4533/rest).
  // Достраивать /rest второй раз нельзя: получался /rest/rest/startScan → 404,
  // скан не запускался вообще. Принимаем и корень, и уже готовый /rest.
  const raw = String(base || 'http://127.0.0.1:4533').replace(/\/+$/, '')
  const root = /\/rest$/i.test(raw) ? raw : raw + '/rest'
  try {
    const started = await fetchImpl(root + '/startScan?' + query, { signal: AbortSignal.timeout(8000) })
    if (!started?.ok) return { ok: false, reason: 'startScan HTTP ' + (started?.status || '?') }
  } catch (e) {
    return { ok: false, reason: 'startScan: ' + String((e && e.message) || e).slice(0, 120) }
  }
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    await delay(intervalMs)
    try {
      const r = await fetchImpl(root + '/getScanStatus?' + query, { signal: AbortSignal.timeout(8000) })
      if (!r?.ok) return { ok: false, reason: 'getScanStatus HTTP ' + (r?.status || '?') }
      const j = await r.json()
      const status = j?.subsonicResponse?.scanStatus || j?.['subsonic-response']?.scanStatus || {}
      if (status.scanning === false) return { ok: true, count: Number(status.count) || 0 }
    } catch (e) {
      return { ok: false, reason: 'getScanStatus: ' + String((e && e.message) || e).slice(0, 120) }
    }
  }
  return { ok: false, reason: 'скан не завершился за ' + Math.round(timeoutMs / 1000) + ' с' }
}
