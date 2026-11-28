// Источники полного аудио: проба доступности и порядок обхода.
//
// Зачем: в РФ YouTube то работает, то нет (zapret, VPN, провайдер), а решение
// «включи VPN» приложение принимать не должно — оно не знает и не хочет знать,
// чем пользователь ходит в сеть. Правильный вопрос один: ОТВЕЧАЕТ ли источник
// ПРЯМО СЕЙЧАС. По ответу и строится порядок обхода.
//
// Важно про критерий «живой»: любой HTTP-ответ считается признаком жизни.
// 401/403 у API — это «сервер ответил, но нужен токен», а не «источник умер».
// Мёртвый — только сеть: таймаут, DNS, обрыв TLS.
//
// Проба дешёвая (204/favicon/JSON-заглушка) и кэшируется: дёргать её на каждый
// трек нельзя, иначе сами себе устроим rate limit.

/** Порог «медленно» по задержке ответа на пробу, мс. */
export const SLOW_MS = 2500

/** Порог «медленно» по скорости отдачи, КБ/с. */
export const SLOW_KBPS = 100

/**
 * Реестр источников. Порядок в массиве — это приоритет, когда всё живо:
 * сначала то, что даёт полный трек и лучшее покрытие.
 *
 * needsToken: источник требует логин/токен, поэтому в автоматический обход
 * не попадает (пользователь просил «без правок»). Оставлен для ручного выбора.
 */
export const SOURCES = [
  {
    id: 'youtube',
    name: 'YouTube',
    // 204 — самый дешёвый ответ, который отдаёт сам YouTube.
    probeUrl: 'https://music.youtube.com/generate_204',
    format: 'AAC 128 / Opus 160',
    needsToken: false,
    note: 'полное покрытие, но зависит от обхода блокировки',
  },
  {
    id: 'soundcloud',
    name: 'SoundCloud',
    probeUrl: 'https://api-v2.soundcloud.com/',
    format: 'MP3 128',
    needsToken: false,
    note: 'самый стабильный; артисты выкладывают сами',
  },
  {
    id: 'audius',
    name: 'Audius',
    probeUrl: 'https://discoveryprovider.audius.co/v1/tracks/trending?app_name=MusicHub',
    format: 'MP3 320',
    needsToken: false,
    note: 'права у артиста, API без ключа',
  },
  {
    id: 'jamendo',
    name: 'Jamendo',
    probeUrl: 'https://api.jamendo.com/v3.0/tracks/?client_id=test&limit=1',
    format: 'MP3 320 / FLAC',
    needsToken: false,
    note: 'CC-лицензии, нужен бесплатный client_id',
  },
  {
    id: 'archive',
    name: 'archive.org',
    probeUrl: 'https://archive.org/advancedsearch.php?q=test&rows=1&output=json',
    format: 'как загружено',
    needsToken: false,
    note: 'public domain/CC; в РФ периодически блокируется',
  },
  {
    id: 'bandcamp',
    name: 'Bandcamp',
    probeUrl: 'https://bandcamp.com/',
    format: 'MP3 128 (стрим)',
    needsToken: false,
    note: 'инди/андеграунд, FLAC только у free-релизов',
  },
  {
    id: 'vk',
    name: 'ВКонтакте',
    probeUrl: 'https://vk.com/',
    format: 'MP3 128–320',
    needsToken: true,
    note: 'требует токен пользователя — в автопорядок не включаем',
  },
  {
    id: 'yandex',
    name: 'Яндекс.Музыка',
    probeUrl: 'https://api.music.yandex.net/',
    format: 'AAC/MP3',
    needsToken: true,
    note: 'требует OAuth — в автопорядок не включаем',
  },
]

export const SOURCE_BY_ID = new Map(SOURCES.map((s) => [s.id, s]))

/** Источники, которые можно обходить автоматически (без логина пользователя). */
export function autoSources() {
  return SOURCES.filter((s) => !s.needsToken)
}

/**
 * Проба одного источника. Никогда не бросает: любой исход — это данные.
 * ok=true означает «получили HTTP-ответ», а не «источник отдаёт музыку».
 */
export async function probeSource(source, { timeoutMs = 4000, fetchImpl = fetch, now = () => Date.now() } = {}) {
  const t0 = now()
  const base = { id: source.id, name: source.name }
  try {
    const res = await fetchImpl(source.probeUrl, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'User-Agent': 'Mozilla/5.0 (MusicHub probe)' },
    })
    const ms = now() - t0
    return { ...base, ok: true, status: res.status, ms, slow: ms > SLOW_MS, error: null }
  } catch (e) {
    const ms = now() - t0
    const code = String((e && (e.name || e.code)) || 'error')
    return { ...base, ok: false, status: 0, ms, slow: false, error: code }
  }
}

/**
 * Проба всех автоисточников параллельно. Порядок результата = порядок реестра.
 */
export async function probeAll({ timeoutMs = 4000, fetchImpl = fetch, now = () => Date.now(), sources = autoSources() } = {}) {
  const rows = await Promise.all(sources.map((s) => probeSource(s, { timeoutMs, fetchImpl, now })))
  return rows
}

/**
 * Порядок обхода по результатам пробы.
 *
 * Правило: живые источники идут раньше мёртвых, внутри группы сохраняется
 * приоритет реестра. Источники с токеном не попадают вообще — пользователь
 * просил ничего не вводить руками.
 */
export function pickOrder(probes, { sources = autoSources() } = {}) {
  const alive = new Map()
  for (const p of probes || []) alive.set(p.id, !!(p && p.ok))
  const idx = new Map(sources.map((s, i) => [s.id, i]))
  return sources
    .filter((s) => !s.needsToken)
    .slice()
    .sort((a, b) => {
      const A = alive.get(a.id) ? 0 : 1
      const B = alive.get(b.id) ? 0 : 1
      if (A !== B) return A - B
      return (idx.get(a.id) || 0) - (idx.get(b.id) || 0)
    })
    .map((s) => s.id)
}

/**
 * Кэш проб на TTL. Дёргать пробу на каждый трек нельзя: это лишние запросы
 * к тем же серверам, которые нас же и ограничивают.
 */
export function createProbeCache({ ttlMs = 10 * 60 * 1000, now = () => Date.now(), probe = probeAll } = {}) {
  let snapshot = null
  let inflight = null
  return {
    async get({ force = false } = {}) {
      if (!force && snapshot && now() - snapshot.at < ttlMs) return snapshot
      if (inflight) return inflight
      inflight = (async () => {
        try {
          const rows = await probe()
          snapshot = { at: now(), probes: rows, order: pickOrder(rows) }
          return snapshot
        } finally {
          inflight = null
        }
      })()
      return inflight
    },
    peek() { return snapshot },
    clear() { snapshot = null },
  }
}

/**
 * Замер скорости отдачи по прямому URL (Range-запрос). Нужен, чтобы отличить
 * «YouTube блокирован» от «YouTube замедлен» — во втором случае музыка играет,
 * просто медленно, и запрещать её нельзя.
 */
export async function sampleSpeed(url, { bytes = 256 * 1024, timeoutMs = 8000, fetchImpl = fetch, now = () => Date.now() } = {}) {
  if (!url) return { ok: false, kbps: 0, error: 'no-url' }
  const t0 = now()
  try {
    const res = await fetchImpl(url, {
      headers: { Range: 'bytes=0-' + (bytes - 1), 'User-Agent': 'Mozilla/5.0 (MusicHub probe)' },
      signal: AbortSignal.timeout(timeoutMs),
    })
    let got = 0
    const reader = res.body && res.body.getReader ? res.body.getReader() : null
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        got += value ? value.length : 0
        if (got >= bytes) break
      }
      try { reader.cancel() } catch { /* ignore */ }
    } else {
      const buf = Buffer.from(await res.arrayBuffer())
      got = buf.length
    }
    const sec = Math.max(0.05, (now() - t0) / 1000)
    const kbps = Math.round(got / 1024 / sec)
    return { ok: true, kbps, bytes: got, slow: kbps < SLOW_KBPS, error: null }
  } catch (e) {
    return { ok: false, kbps: 0, bytes: 0, slow: true, error: String((e && e.name) || 'error') }
  }
}
