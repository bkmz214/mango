// Пауза фонового прогрева после серии 403/503/ESLOWNODE от YouTube CDN.
// Ступени по умолчанию: 10 с → 20 с → 40 с → … (потолок 120 с), успех сбрасывает.
export class WarmBackoff {
  constructor({ baseMs = 10000, maxMs = 120000, now = () => Date.now() } = {}) {
    this.baseMs = baseMs
    this.maxMs = maxMs
    this.now = now
    this.failures = 0
    this.pauseUntil = 0
    this.lastReason = ''
  }

  remaining() {
    return Math.max(0, this.pauseUntil - this.now())
  }

  blocked() {
    return this.remaining() > 0
  }

  recordFailure(err) {
    const msg = String(err?.message || err || 'unknown')
    const reason = /403/.test(msg) ? '403' : /503/.test(msg) ? '503' : /ESLOWNODE/.test(msg) ? 'ESLOWNODE' : (err?.code || 'error')
    this.failures += 1
    this.lastReason = String(reason)
    const pauseMs = Math.min(this.maxMs, this.baseMs * Math.pow(2, this.failures - 1))
    this.pauseUntil = this.now() + pauseMs
    return { reason: this.lastReason, failures: this.failures, pauseMs }
  }

  recordSuccess() {
    const had = this.failures > 0
    this.failures = 0
    this.pauseUntil = 0
    this.lastReason = ''
    return had
  }
}
