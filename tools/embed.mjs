#!/usr/bin/env node
// Лёгкий «эмбеддер» без нейросети: признаки звука из PCM, посчитанного ffmpeg.
// v2 (28 мер): 16 log-mel полос (dB после снятия линейного тренда по частоте)
//              + 8 std по парам mel-полос (динамика в полосах)
//              + bpm/180, spectral flux, zcr, crest factor.
// Всё в [0..1]-подобном масштабе, затем L2-нормализация вектора.
import fs from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)
const FF = 'C:/ffmpeg/bin/ffmpeg.exe'
const LIB = 'D:/Music/library'
const OUT = 'C:/Users/bkmz214/Desktop/deep/musichub/data/features.json'
const BACKUP = 'C:/Users/bkmz214/Desktop/deep/musichub/data/features.v1.json'
const SR = 22050
const SECONDS = 45
const ALGO = 'v2'   // версия вектора: меняется -> пересчёт всех треков

const N = 1024
const HOP = 512
const NB = 16          // mel-полос
const DIM = 28         // 16 + 8 + 4

function walk(dir) {
  const out = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) out.push(...walk(p))
    else if (/\.(mp3|flac|m4a|ogg|opus|aac|wav)$/i.test(e.name)) out.push(p)
  }
  return out
}

async function pcm(file) {
  const { stdout } = await run(FF, ['-v', 'error', '-i', file, '-t', String(SECONDS), '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-'], {
    maxBuffer: 1024 * 1024 * 64,
    encoding: 'buffer',
  })
  const buf = stdout
  const n = Math.floor(buf.length / 4)
  const x = new Float32Array(n)
  for (let i = 0; i < n; i++) x[i] = buf.readFloatLE(i * 4)
  return x
}

// radix-2 FFT
function fft(re, im) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t
      t = im[i]; im[i] = im[j]; im[j] = t
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len
    const wr = Math.cos(ang), wi = Math.sin(ang)
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k]
        const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci
        const vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr
        re[i + k] = ur + vr
        im[i + k] = ui + vi
        re[i + k + len / 2] = ur - vr
        im[i + k + len / 2] = ui - vi
        const ncr = cr * wr - ci * wi
        ci = cr * wi + ci * wr
        cr = ncr
      }
    }
  }
}

const hzToMel = (f) => 2595 * Math.log10(1 + f / 700)
const melToHz = (m) => 700 * (Math.pow(10, m / 2595) - 1)

// 16 треугольных фильтров, равномерных по mel-шкале 30..11000 Гц
function melBank() {
  const fmin = 30
  const fmax = Math.min(11000, SR / 2 - 100)
  const m0 = hzToMel(fmin), m1 = hzToMel(fmax)
  const pts = []
  for (let i = 0; i < NB + 2; i++) pts.push(melToHz(m0 + ((m1 - m0) * i) / (NB + 1)))
  const bank = []
  const K = N / 2
  for (let b = 0; b < NB; b++) {
    const lo = pts[b], ce = pts[b + 1], hi = pts[b + 2]
    const idx = []
    for (let k = 1; k < K; k++) {
      const f = (k * SR) / N
      let w = 0
      if (f >= lo && f <= ce) w = (f - lo) / Math.max(1e-9, ce - lo)
      else if (f > ce && f <= hi) w = (hi - f) / Math.max(1e-9, hi - ce)
      if (w > 0) idx.push(k, w)
    }
    // нормировка фильтра по сумме весов
    let s = 0
    for (let i = 1; i < idx.length; i += 2) s += idx[i]
    if (s > 0) for (let i = 1; i < idx.length; i += 2) idx[i] /= s
    bank.push(idx)
  }
  return bank
}

const BANK = melBank()

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v)

// линейный тренд по индексу полосы (снятие общего наклона АЧХ)
function linfit(y) {
  const n = y.length
  let sx = 0, sy = 0, sxx = 0, sxy = 0
  for (let i = 0; i < n; i++) { sx += i; sy += y[i]; sxx += i * i; sxy += i * y[i] }
  const b = (n * sxy - sx * sy) / (n * sxx - sx * sx || 1)
  const a = (sy - b * sx) / n
  return Array.from({ length: n }, (_, i) => a + b * i)
}


function build(x) {
  const frames = Math.max(1, Math.floor((x.length - N) / HOP))
  const K = N / 2
  const mag = new Float32Array(K)
  const pow = new Float32Array(K)
  const dbFrame = new Float32Array(NB)
  const meanDB = new Float64Array(NB)
  const pairSum = new Float64Array(NB / 2)
  const pairSq = new Float64Array(NB / 2)
  const rmsFrames = []
  let zcr = 0, fluxSum = 0, peak = 0
  let prev = null

  for (let f = 0; f < frames; f++) {
    const off = f * HOP
    const re = new Float32Array(N)
    const im = new Float32Array(N)
    let rms = 0
    for (let i = 0; i < N; i++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1))
      const v = x[off + i] || 0
      re[i] = v * w
      rms += v * v
      const a = v < 0 ? -v : v
      if (a > peak) peak = a
    }
    rms = Math.sqrt(rms / N)
    rmsFrames.push(rms)
    fft(re, im)
    let total = 0
    for (let k = 1; k < K; k++) {
      const p = re[k] * re[k] + im[k] * im[k]
      pow[k] = p
      mag[k] = Math.sqrt(p)
      total += mag[k]
    }
    for (let b = 0; b < NB; b++) {
      const idx = BANK[b]
      let acc = 0
      for (let i = 0; i < idx.length; i += 2) acc += idx[i + 1] * pow[idx[i]]
      const db = 10 * Math.log10(acc + 1e-12)
      dbFrame[b] = db
      meanDB[b] += db
    }
    for (let g = 0; g < NB / 2; g++) {
      const pv = 0.5 * (dbFrame[2 * g] + dbFrame[2 * g + 1])
      pairSum[g] += pv
      pairSq[g] += pv * pv
    }
    if (prev) {
      let fl = 0
      for (let k = 1; k < K; k++) fl += Math.abs(mag[k] - prev[k])
      fluxSum += total > 0 ? fl / total : 0
    }
    if (!prev) prev = new Float32Array(K)
    prev.set(mag)
  }

  for (let i = 1; i < x.length; i++) if ((x[i] >= 0) !== (x[i - 1] >= 0)) zcr++
  zcr /= x.length

  const inv = 1 / frames
  let maxDB = -Infinity
  for (let b = 0; b < NB; b++) {
    meanDB[b] *= inv
    if (meanDB[b] > maxDB) maxDB = meanDB[b]
  }

  const raw = []
  // 1) 16 log-mel полос: форма спектра — dB относительно средней полосы трека
  //    (убирает общий наклон АЧХ, оставляет тембр), 40 дБ -> весь диапазон [0..1]
  // 1) 16 log-mel полос: рельеф тембра после снятия линейного тренда по частоте
  //    (общий басовый наклон АЧХ есть у всех — он бы «склеивал» любые треки),
  //    ±12 дБ -> [0..1]
  const trend = linfit(meanDB)
  for (let b = 0; b < NB; b++) raw.push(clamp01(0.5 + (meanDB[b] - trend[b]) / 12))

  // 2) 8 std по парам полос: динамика внутри полосы (дБ), относительно средней по треку
  const sds = []
  let meanSd = 0
  for (let g = 0; g < NB / 2; g++) {
    const m = pairSum[g] * inv
    const varr = pairSq[g] * inv - m * m
    const sd = Math.sqrt(varr > 0 ? varr : 0)
    sds.push(sd)
    meanSd += sd
  }
  meanSd /= NB / 2
  for (let g = 0; g < NB / 2; g++) raw.push(clamp01(0.5 + (sds[g] - meanSd) / 4))

  // 3) темп: автокорреляция огибающей энергии (60..180 BPM)
  const env = rmsFrames
  let bestLag = 0, best = -1
  const fps = SR / HOP
  for (let lag = Math.floor((fps * 60) / 180); lag <= Math.floor((fps * 60) / 60); lag++) {
    let s = 0
    for (let i = 0; i + lag < env.length; i++) s += (env[i] - 0.5 * (env[i] + env[i + lag])) * (env[i + lag] - 0.5 * (env[i] + env[i + lag]))
    s = s / Math.max(1, env.length - lag)
    if (s > best) { best = s; bestLag = lag }
  }
  const bpm = bestLag ? (60 * fps) / bestLag : 0
  raw.push(clamp01(bpm / 180))

  // 4) spectral flux (спектральная «подвижность», норм. на 2.0)
  raw.push(clamp01((fluxSum * inv) / 2))
  // 5) zero-crossing rate (0.35 -> 1)
  raw.push(clamp01(zcr / 0.35))
  // 6) crest factor = peak/rms в дБ (24 дБ -> 1), динамический диапазон
  const rmsAll = rmsFrames.reduce((a, b) => a + b, 0) * inv
  const crest = rmsAll > 1e-9 ? 20 * Math.log10(Math.max(1e-9, peak) / rmsAll) : 0
  raw.push(clamp01(crest / 24))

  return raw
}

// публичный 28-мерный вектор: [0..1]-признаки + L2-нормализация (cosine = dot)
export function features(x) {
  const raw = build(x)
  let n2 = 0
  for (const v of raw) n2 += v * v
  const nrm = Math.sqrt(n2) || 1
  return raw.map((v) => +Math.min(1, v / nrm).toFixed(4))
}

// сырые (не L2) значения — для офлайн-калибровки
export function featuresRaw(x) {
  return build(x)
}

const ND = 'http://127.0.0.1:4533/rest'
const NDQ = 'u=admin&p=REDACTED_PWD&v=1.16.1&c=Mango&f=json'

// Ключи должны совпадать с приложением: берём исполнителя и название из тегов Navidrome.
async function libraryMeta() {
  const map = new Map()
  try {
    const albums = []
    for (let offset = 0; offset < 4000; offset += 500) {
      const r = await (await fetch(ND + '/getAlbumList2?type=alphabeticalByName&size=500&offset=' + offset + '&' + NDQ, { signal: AbortSignal.timeout(8000) })).json()
      const list = ((r['subsonic-response'] || {}).albumList2 || {}).album || []
      albums.push(...list)
      if (list.length < 500) break
    }
    for (let i = 0; i < albums.length; i += 8) {
      const res = await Promise.all(albums.slice(i, i + 8).map((a) =>
        fetch(ND + '/getAlbum?id=' + a.id + '&' + NDQ, { signal: AbortSignal.timeout(8000) }).then((x) => x.json()).catch(() => ({}))))
      for (const j of res) {
        const songs = ((j['subsonic-response'] || {}).album || {}).song || []
        for (const s of songs) {
          const meta = { artist: s.artist || 'Unknown', title: s.title || '' }
          const name = String(s.path || '').split('/').pop()
          if (name) map.set(name.toLowerCase(), meta)
          if (s.title) map.set('#t:' + String(s.title).toLowerCase().replace(/\s+/g, ' ').trim(), meta)
        }
      }
    }
  } catch { /* без метаданных обойдёмся именами файлов */ }
  return map
}

export async function indexAll(onLog = () => {}) {
  const files = walk(LIB)
  const byFile = await libraryMeta()
  let prev = {}
  try { prev = JSON.parse(fs.readFileSync(OUT, 'utf8')) } catch {}
  // бэкап прежней версии один раз
  try {
    if (fs.existsSync(OUT) && !fs.existsSync(BACKUP)) fs.copyFileSync(OUT, BACKUP)
  } catch (e) { onLog('бэкап не сделан: ' + e.message.slice(0, 80)) }
  const out = { ...prev }
  let done = 0
  for (const file of files) {
    const base = path.basename(file).replace(/\.[^.]+$/, '')
    const m = base.match(/^(.+?)\s+-\s+(.+)$/)
    const byTitle = m ? byFile.get('#t:' + m[2].toLowerCase().replace(/\s+/g, ' ').trim()) : null
    const meta = byFile.get(path.basename(file).toLowerCase()) || byTitle
    const artist = (meta && meta.artist) || (m ? m[1].trim() : 'Unknown')
    const title = (meta && meta.title) || (m ? m[2].trim() : base)
    const key = (artist + '|' + title).toLowerCase()
    const st = fs.statSync(file)
    const sig = ALGO + '|' + String(st.size) + ':' + String(Math.floor(st.mtimeMs / 1000))
    if (out[key] && out[key].sig === sig && Array.isArray(out[key].v) && out[key].v.length === DIM) { continue }
    try {
      const x = await pcm(file)
      out[key] = { v: features(x), artist, title, file, sig }
      done++
      onLog('посчитан: ' + artist + ' — ' + title)
    } catch (e) {
      onLog('ошибка: ' + base + ' — ' + e.message.slice(0, 80))
    }
  }
  fs.writeFileSync(OUT, JSON.stringify(out))
  return { total: Object.keys(out).length, computed: done }
}

// CLI
if (process.argv[1] && process.argv[1].endsWith('embed.mjs')) {
  indexAll((m) => console.log(m)).then((r) => console.log('готово:', JSON.stringify(r)))
}
