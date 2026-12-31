import { hubCall } from '../api'

export type YandexTasteCounts = {
  fetchedAt: number
  historyEntries: number
  historyTracks: number
  likedArtists: number
  likedAlbums: number
  dislikedArtists: number
}

export type YandexTasteStatus = {
  authed: boolean
  state: string
  imported: boolean
  fetchedAt: number
  counts: YandexTasteCounts
  events: number
}

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 0)

export function parseYandexTasteStatus(raw: unknown): YandexTasteStatus | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, any>
  if (typeof r.imported !== 'boolean' || !r.counts || typeof r.counts !== 'object') return null
  const c = r.counts as Record<string, any>
  return {
    authed: r.authed === true,
    state: typeof r.state === 'string' && r.state ? r.state : 'unknown',
    imported: r.imported,
    fetchedAt: num(r.fetchedAt),
    events: num(r.events),
    counts: {
      fetchedAt: num(c.fetchedAt),
      historyEntries: num(c.historyEntries),
      historyTracks: num(c.historyTracks),
      likedArtists: num(c.likedArtists),
      likedAlbums: num(c.likedAlbums),
      dislikedArtists: num(c.dislikedArtists),
    },
  }
}

function errorText(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e ?? '')
  const m = /\{"error":"((?:[^"\\]|\\.)*)"\}/.exec(text)
  if (m) {
    try { return JSON.parse('{"error":"' + m[1] + '"}').error } catch { /* обычный текст ниже */ }
  }
  return text || 'Не удалось выполнить запрос'
}

async function request(path: string, body?: string) {
  let result: any
  try {
    result = JSON.parse(await hubCall(path, body))
  } catch (e) {
    throw new Error(errorText(e))
  }
  if (!result || typeof result !== 'object') throw new Error('Хаб вернул неполный ответ')
  if (result.error || result.ok === false) throw new Error(String(result.error || 'Не удалось импортировать вкус из Яндекса'))
  return result
}

export async function yandexTasteStatus(): Promise<YandexTasteStatus | null> {
  return parseYandexTasteStatus(await request('/yandex-taste'))
}

export async function importYandexTaste(): Promise<YandexTasteStatus> {
  const raw = await request('/yandex-taste/import', '{}')
  const status = parseYandexTasteStatus(raw)
  if (!status) throw new Error('Хаб вернул неполный ответ')
  return status
}

export async function clearYandexTaste(): Promise<YandexTasteStatus> {
  const raw = await request('/yandex-taste/clear', '{}')
  const status = parseYandexTasteStatus(raw)
  if (!status) throw new Error('Хаб вернул неполный ответ')
  return status
}
