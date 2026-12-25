// Один активный код на Hub, включая одновременные запросы из двух экранов.
export function deviceLogin(begin, poll, schedule = setTimeout) {
  let pending, current
  async function create() {
    const login = await begin()
    if (!login.userCode || !login.deviceCode) throw new Error('Яндекс не выдал код входа')
    current = { code: login.userCode, url: login.url }
    const deadline = Date.now() + (Number(login.expiresIn) || 600) * 1000
    let interval = Math.max(1000, Number(login.interval) || 5000)
    const tick = async () => {
      if (Date.now() >= deadline) { current = null; return }
      const result = await poll(login.deviceCode).catch(() => ({ pending: true }))
      if (result.error === 'slow_down') interval += 5000
      else if (!result.pending) { current = null; return }
      schedule(tick, interval)
    }
    schedule(tick, interval)
    return current
  }
  return {
    start: () => current || (pending ??= create().finally(() => { pending = null })),
    status: () => current || { code: '', url: '' },
  }
}
