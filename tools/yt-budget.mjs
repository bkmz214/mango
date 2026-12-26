// Бюджеты цепочки скачивания YouTube (play против фонового прогрева).
// Фоновый прогрев очереди не должен сгорать в том же тесном окне, что и ручной Play.

export function ytChainBudget(prio, env = process.env) {
  return Number(prio >= 5 ? (env.YT_WARM_AUDIO_BUDGET || 90000) : (env.YT_AUDIO_BUDGET || 26000))
}

export function ytDirectBudget(prio, env = process.env) {
  return Number(prio >= 5 ? (env.YT_WARM_DIRECT_BUDGET || 60000) : (env.YT_DIRECT_BUDGET || 14000))
}

export function ytExtractDeadline(prio, now, defaultExpires, env = process.env) {
  if (prio < 5) return defaultExpires
  return Math.max(defaultExpires, now + ytDirectBudget(prio, env))
}
