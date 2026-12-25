// Sample the displayed cover once. Weight saturated colours over neutral borders.
export function waveColor(pixels: Uint8ClampedArray) {
  const bins = new Map<number, { score: number, r: number, g: number, b: number }>()
  let visible = 0
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue
    visible++
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2]
    const peak = Math.max(r, g, b), chroma = peak - Math.min(r, g, b)
    if (peak < 30 || chroma < 14) continue
    const key = (r >> 6) * 16 + (g >> 6) * 4 + (b >> 6)
    const bin = bins.get(key) ?? { score: 0, r: 0, g: 0, b: 0 }
    const weight = chroma * (chroma / peak) * Math.min(1, peak / 128)
    bin.score += weight
    bin.r += r * weight
    bin.g += g * weight
    bin.b += b * weight
    bins.set(key, bin)
  }
  if (!visible) return null
  const best = [...bins.values()].sort((a, b) => b.score - a.score)[0]
  if (!best || best.score < visible * .5) return { line: '#e2e2e2', glow: '#606060' }
  const peak = Math.max(best.r, best.g, best.b)
  const low = Math.min(best.r, best.g, best.b)
  const channels = [best.r, best.g, best.b].map(v => (v - low) / (peak - low))
  const rgb = (floor: number, span: number) => `rgb(${channels.map(v => Math.round(floor + span * v)).join(' ')})`
  return { line: rgb(66, 189), glow: rgb(0, 154) }
}

export function paintWave(image: HTMLImageElement) {
  const art = image.closest<HTMLElement>('.landscape-art')
  if (!art?.isConnected || !image.complete) return
  const url = image.currentSrc || image.src
  const source = art.querySelector<SVGImageElement>('.wave-palette-source')
  const sample = (img: HTMLImageElement) => {
    if (!art.isConnected || !art.contains(image) || (image.currentSrc || image.src) !== url) return false
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 96
    const ctx = canvas.getContext('2d')
    if (!ctx) return false
    ctx.drawImage(img, 0, 0, 96, 96)
    const colors = waveColor(ctx.getImageData(0, 0, 96, 96).data)
    if (!colors) return false
    art.style.removeProperty('--wave-paint')
    art.style.setProperty('--cover-line', colors.line)
    art.style.setProperty('--cover-glow', colors.glow)
    return true
  }
  try { if (sample(image)) return } catch { /* Display-only artwork may deny canvas access. */ }
  // Keep the preview palette if the high-resolution image is display-only.
  if (art.style.getPropertyValue('--cover-line')) return
  if (source) {
    source.onload = () => {
      if (art.contains(image) && !art.style.getPropertyValue('--cover-line')) art.style.setProperty('--wave-paint', 'url(#wave-cover-palette)')
    }
    source.setAttribute('href', url)
  }
  if (/^https:\/\/(?:avatars\.(?:mds\.)?yandex\.net|[\w.-]+\.(?:dzcdn\.net|mzstatic\.com))\//i.test(url)) {
    const proxy = new Image()
    proxy.crossOrigin = 'anonymous'
    proxy.onload = () => { try { sample(proxy) } catch { /* keep SVG fallback */ } }
    proxy.src = 'http://127.0.0.1:4540/img?u=' + encodeURIComponent(url)
  }
}
