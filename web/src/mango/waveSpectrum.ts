export function readWaveSpectrum(data: Uint8Array, binHz: number) {
  const average = (from: number, to: number) => {
    let sum = 0
    const end = Math.min(to, data.length)
    for (let i = from; i < end; i++) sum += data[i]
    return end > from ? sum / ((end - from) * 255) : 0
  }
  const midStart = Math.max(2, Math.ceil(300 / binHz))
  const highStart = Math.ceil(3000 / binHz)
  const low = average(1, midStart)
  const mid = average(midStart, highStart)
  const high = average(highStart, Math.ceil(15000 / binHz))
  return { low, mid, high, intensity: low * .5 + mid * .32 + high * .18 }
}
