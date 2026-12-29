export type Setup = 'checking' | 'first' | 'manual' | 'done'

export function initialSetup(): Setup {
  try {
    if (localStorage.getItem('onb-choice') || localStorage.getItem('mango.onb.skip') === '1') return 'done'
    if (localStorage.getItem('mango.onb.pending')) return 'checking'
    // Старые версии записывали настройки даже без анкеты.
    if (['mango.theme','mango.quality','mango.accent'].some(key => localStorage.getItem(key) !== null)) return 'done'
    if (JSON.parse(localStorage.getItem('mango.hist') || '[]')?.length) return 'done'
  } catch { /* проверим профиль через Hub */ }
  return 'checking'
}

export function canStartPreparedWave(entry: {until: number; onboarding?: boolean} | null, now = Date.now()): boolean {
  return !!entry && (entry.onboarding === true || entry.until > now)
}

export function waveItems<T extends {key:string}>(items:T[], recent:string[]) {
  const fresh = items.filter(item => !recent.includes(item.key))
  return fresh.length >= 8 ? fresh : items
}
