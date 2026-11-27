import fs from 'node:fs'
import zlib from 'node:zlib'
import path from 'node:path'
import { cfg } from './config.mjs'

const OUT = path.join(cfg().root, 'web', 'src-tauri', 'icons')
const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v)

const crcTable = (() => {
  const t = new Int32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c
  }
  return t
})()
const crc32 = (buf) => {
  let c = -1
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ -1) >>> 0
}
const chunk = (type, data) => {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}
function encodePng(rgba, w, h) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const raw = Buffer.alloc((w * 4 + 1) * h)
  for (let y = 0; y < h; y++) raw[y * (w * 4 + 1)] = 0
  for (let y = 0; y < h; y++) rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

function render(size) {
  const SS = 3
  const n = size * SS
  const acc = new Float64Array(size * size * 4)

  const R = n * 0.222 // badge corner radius
  const cx = n / 2
  const cy = n / 2

  // mango body
  const mcx = n * 0.505
  const mcy = n * 0.545
  const mrx = n * 0.285
  const mry = n * 0.325
  const tilt = -0.30
  // leaf
  const lcx = n * 0.635
  const lcy = n * 0.215
  const lrx = n * 0.135
  const lry = n * 0.055
  const lrot = -0.62

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let R0 = 0, G0 = 0, B0 = 0, A0 = 0
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const px = x * SS + sx + 0.5
          const py = y * SS + sy + 0.5

          // ---- badge background
          let bgA = 1
          const qx = Math.abs(px - cx) - (n / 2 - R)
          const qy = Math.abs(py - cy) - (n / 2 - R)
          const dist =
            Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - R
          if (dist > 0) bgA = 0
          else if (dist > -1.2 * SS) bgA = Math.max(0, Math.min(1, -dist / (1.2 * SS)))
          const t = (px / n) * 0.5 + (py / n) * 0.5
          let r = 26 + 8 * t
          let g = 27 + 8 * t
          let b = 32 + 10 * t

          // ---- mango body
          const dx = px - mcx
          const dy = py - mcy
          const lx = dx * Math.cos(tilt) - dy * Math.sin(tilt)
          const ly = dx * Math.sin(tilt) + dy * Math.cos(tilt)
          const taper = 1 - 0.30 * Math.max(0, -ly / mry)
          const d = (lx / (mrx * taper)) ** 2 + (ly / mry) ** 2
          const mEdge = Math.max(0, Math.min(1, (1 - d) * n * 0.9))
          if (mEdge > 0) {
            const gr = Math.max(0, Math.min(1, 0.35 + 0.45 * (lx / mrx) + 0.35 * (ly / mry)))
            let mr = 255 - 22 * gr
            let mg = 196 - 88 * gr
            let mb = 74 - 48 * gr
            const hl = 1 - ((lx + mrx * 0.34) ** 2 + (ly + mry * 0.40) ** 2) / (mrx * mry * 0.9)
            if (hl > 0) {
              const k = Math.min(1, hl) * 0.55
              mr += (255 - mr) * k
              mg += (255 - mg) * k * 0.75
              mb += (255 - mb) * k * 0.55
            }
            r = mr * mEdge + r * (1 - mEdge)
            g = mg * mEdge + g * (1 - mEdge)
            b = mb * mEdge + b * (1 - mEdge)
          }

          // ---- leaf
          const ldx = px - lcx
          const ldy = py - lcy
          const llx = ldx * Math.cos(lrot) - ldy * Math.sin(lrot)
          const lly = ldx * Math.sin(lrot) + ldy * Math.cos(lrot)
          const dl = (llx / lrx) ** 2 + (lly / lry) ** 2
          const lEdge = Math.max(0, Math.min(1, (1 - dl) * n * 0.9))
          if (lEdge > 0) {
            r = 74 * lEdge + r * (1 - lEdge)
            g = 148 * lEdge + g * (1 - lEdge)
            b = 86 * lEdge + b * (1 - lEdge)
          }

          R0 += r * bgA
          G0 += g * bgA
          B0 += b * bgA
          A0 += bgA
        }
      }
      const k = SS * SS
      const o = (y * size + x) * 4
      acc[o] = clamp(Math.round(R0 / k))
      acc[o + 1] = clamp(Math.round(G0 / k))
      acc[o + 2] = clamp(Math.round(B0 / k))
      acc[o + 3] = clamp(Math.round((A0 / k) * 255))
    }
  }
  const buf = Buffer.alloc(size * size * 4)
  for (let i = 0; i < size * size * 4; i++) buf[i] = Math.round(acc[i])
  return encodePng(buf, size, size)
}

function ico(pngs) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(pngs.length, 4)
  const entries = []
  let offset = 6 + 16 * pngs.length
  for (const { size, data } of pngs) {
    const e = Buffer.alloc(16)
    e[0] = size >= 256 ? 0 : size
    e[1] = size >= 256 ? 0 : size
    e.writeUInt16LE(1, 4)
    e.writeUInt16LE(32, 6)
    e.writeUInt32LE(data.length, 8)
    e.writeUInt32LE(offset, 12)
    offset += data.length
    entries.push(e)
  }
  return Buffer.concat([header, ...entries, ...pngs.map((p) => p.data)])
}

fs.mkdirSync(OUT, { recursive: true })
for (const s of [32, 128, 256, 512]) fs.writeFileSync(`${OUT}/${s}x${s}.png`, render(s))
fs.writeFileSync(`${OUT}/128x128@2x.png`, render(256))
fs.writeFileSync(`${OUT}/icon.png`, render(512))
fs.writeFileSync(`${OUT}/icon.ico`, ico([16, 24, 32, 48, 64, 128, 256].map((s) => ({ size: s, data: render(s) }))))
console.log('icons v2 written')
