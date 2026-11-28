// Фильтр «треки, сгенерированные ИИ»: распознавание по тегам файла.
// Отдельный модуль, чтобы правило было в одном месте и покрывалось тестом.
// Признак берём из тегов (жанр/комментарий/настроение) — так решил владелец.
// Нет тега — трек не считается ИИ: пустые данные не повод догадываться.

/** Теговые поля трека Navidrome, которых достаточно для фильтра. */
export type Tagged = { genres?: unknown; comment?: unknown; moods?: unknown }

/** Маркеры в тегах. Регистр не важен; однословные сверяются целиком. */
export const AI_MARKERS: string[] = [
  'ai', 'a.i', 'ии',
  'suno', 'udio', 'riffusion', 'mubert', 'boomy',
  'ai-generated', 'ai generated', 'aigenerated', 'generated',
  'нейросеть', 'нейросетевой', 'сгенерировано',
]

/** Разбить тег (строку, массив или объект с name) на нормализованные слова. */
export function tagWords(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.flatMap((x) => tagWords(typeof x === 'string' ? x : (x && typeof x === 'object' && 'name' in x ? (x as { name?: unknown }).name : '')))
  }
  if (typeof raw !== 'string' || !raw.trim()) return []
  return raw
    .toLowerCase()
    .split(/[^a-zа-яё0-9.]+/i)
    .map((w) => w.replace(/^\.+|\.+$/g, ''))
    .filter(Boolean)
}

/** true, если в тегах трека есть маркер ИИ. */
export function isAiTagged(t: Tagged): boolean {
  const pool = [...tagWords(t?.genres), ...tagWords(t?.comment), ...tagWords(t?.moods)]
  if (!pool.length) return false
  const joined = pool.join(' ')
  return AI_MARKERS.some((m) => (m.includes(' ') || m.includes('-') ? joined.includes(m) : pool.includes(m)))
}
