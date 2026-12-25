const SERVICE_LABELS: Record<string, string> = {
  navidrome: 'Navidrome',
  hub: 'хаб',
  embedder: 'эмбеддер',
}

/**
 * Превращает состояние сервисов в одну строку для человека.
 * Пустой объект = приложение ещё не отчиталось, молчим.
 */
export function describeServiceProblem(sv: Record<string, { state: string; detail?: string }>): string {
  const active = Object.entries(sv || {}).filter(([, v]) => v && v.state && v.state !== 'ok')
  const bad = active.filter(([, v]) => v.state !== 'downloading')
  const dl = active.find(([, v]) => v.state === 'downloading')
  const downloadNote = dl ? (dl[1].detail || 'модель рекомендаций загружается') : ''
  if (!bad.length) return downloadNote
  const parts = bad.map(([k, v]) => {
    const name = SERVICE_LABELS[k] || k
    return v.detail ? `${name}: ${v.detail}` : name
  })
  return 'Не запустилось — ' + parts.join('; ') + '. Библиотека может быть неполной.' + (downloadNote ? ` ${downloadNote}` : '')
}

/** Ручной повтор модели рекомендаций нужен при missing — во время загрузки и при чужом порте кнопку не показываем. */
export function canRetryEmbedder(sv: Record<string, { state: string; detail?: string }> | null | undefined): boolean {
  return sv?.embedder?.state === 'missing'
}
