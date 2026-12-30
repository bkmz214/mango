export type DeckCluster = {
  id: number
  tag?: string
  cover_url?: string | null
}

export type DeckPick = {
  cover?: string | null
}

export type DeckSelected = Array<string | number>

/**
 * Подбирает только реальные обложки для декоративной сцены онбординга.
 * Приоритет: выбранные жанры → обложки выбранных песен → остальные жанры.
 * Никаких выдуманных URL: пустые значения и дубли отбрасываются, лимит
 * ограничивает число карточек, а недостающие слоты рисует компонент.
 */
export function pickDeckCovers({
  clusters = [],
  selected = [],
  picks = [],
  limit = 5,
}: {
  clusters?: DeckCluster[]
  selected?: DeckSelected
  picks?: DeckPick[]
  limit?: number
} = {}): string[] {
  const max = Math.max(0, Math.floor(Number(limit) || 0))
  if (!max) return []

  const list = Array.isArray(clusters) ? clusters : []
  const chosen = new Set(selected)
  const seen = new Set<string>()
  const out: string[] = []

  const add = (value: unknown) => {
    if (typeof value !== 'string') return
    const url = value.trim()
    if (!url || seen.has(url)) return
    seen.add(url)
    out.push(url)
  }

  for (const cluster of list) {
    if (chosen.has(cluster.tag || cluster.id)) add(cluster.cover_url)
  }
  for (const pick of Array.isArray(picks) ? picks : []) add(pick?.cover)
  for (const cluster of list) add(cluster.cover_url)

  return out.slice(0, max)
}
