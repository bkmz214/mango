// tools/py-bootstrap.mjs — поставить torch в установленном приложении.
//
// Почему это отдельный файл: у установленного Mango Music нет ни pip, ни venv.
// В поставку едет embeddable Python (bin/python/python.exe) — он умеет `-m pip`
// только если pip положить в Lib/site-packages. Поэтому сначала качаем wheel pip
// с PyPI и распаковываем сами, без `get-pip.py` и без системного Python.
//
// Второй шаг — веса MuQ-MuLan (2.5 ГБ): они не входят в поставку, а без них
// torch-бэкенд не стартует (ONNX-набор считает те же векторы, но на CPU).
//
// Всё сетевое здесь на голом fetch: curl из песочницы отдаёт 0 байт.

import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { execFileSync } from 'node:child_process'

export const WIN = process.platform === 'win32'
export const HF_MODEL = 'OpenMuQ/MuQ-MuLan-large'
/** Файлы модели, без которых torch-путь не поднимется. Текстовая башня не нужна. */
export const HF_FILES = ['config.json', 'pytorch_model.bin']

/**
 * Python, которым можно запустить pip. В установленном приложении это
 * embeddable-питон из поставки, в дереве — venv эмбеддера (там pip уже есть).
 */
export function pipHost({ root, exists = fs.existsSync } = {}) {
  const candidates = [
    path.join(root, 'bin', 'python', WIN ? 'python.exe' : 'bin/python3'),
    path.join(root, 'embedder', '.venv', 'Scripts', WIN ? 'python.exe' : 'bin/python'),
  ]
  return candidates.find((p) => exists(p)) || ''
}

/** Минимальный zip-распаковщик: центральный каталог + inflateRaw. Без зависимостей. */
export function unzipTo(buf, dest) {
  let eocd = -1
  const stop = Math.max(0, buf.length - 70000)
  for (let i = buf.length - 22; i >= stop; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('это не zip: не найден конец центрального каталога')
  const count = buf.readUInt16LE(eocd + 10)
  let p = buf.readUInt32LE(eocd + 16)
  let files = 0
  for (let k = 0; k < count; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('битый центральный каталог zip')
    const method = buf.readUInt16LE(p + 10)
    const csize = buf.readUInt32LE(p + 20)
    const nlen = buf.readUInt16LE(p + 28)
    const elen = buf.readUInt16LE(p + 30)
    const clen = buf.readUInt16LE(p + 32)
    const lho = buf.readUInt32LE(p + 42)
    const name = buf.toString('utf8', p + 46, p + 46 + nlen)
    p += 46 + nlen + elen + clen
    if (name.endsWith('/')) continue
    const lnlen = buf.readUInt16LE(lho + 26)
    const lelen = buf.readUInt16LE(lho + 28)
    const start = lho + 30 + lnlen + lelen
    const raw = buf.subarray(start, start + csize)
    const data = method === 0 ? raw : zlib.inflateRawSync(raw)
    const out = path.join(dest, name)
    fs.mkdirSync(path.dirname(out), { recursive: true })
    fs.writeFileSync(out, data)
    files++
  }
  return files
}

async function getJson(url, timeout = 30000) {
  const r = await fetch(url, { signal: AbortSignal.timeout(timeout) })
  if (!r.ok) throw new Error(`${url} → HTTP ${r.status}`)
  return r.json()
}

async function getBuf(url, timeout = 120000) {
  const r = await fetch(url, { signal: AbortSignal.timeout(timeout) })
  if (!r.ok) throw new Error(`${url} → HTTP ${r.status}`)
  return Buffer.from(await r.arrayBuffer())
}

/** Есть ли pip у этого питона. Дешёвая проверка — один запуск. */
export function hasPip(python, { run = execFileSync } = {}) {
  try {
    const out = run(python, ['-m', 'pip', '--version'], { encoding: 'utf8', timeout: 60000, windowsHide: true })
    return /\bpip\s+\d/.test(String(out || ''))
  } catch {
    return false
  }
}

/** Куда распаковать wheel: Lib/site-packages рядом с python.exe. */
export function sitePackages(python) {
  return path.join(path.dirname(python), 'Lib', 'site-packages')
}

/**
 * Положить pip в embeddable-питон. Идемпотентно: если pip уже отвечает — ничего
 * не делаем. Возвращает { installed, version }.
 */
export async function ensurePip({ python, log = () => {} } = {}) {
  if (!python) throw new Error('не найден python для установки')
  if (hasPip(python)) return { installed: false, version: 'уже есть' }
  const meta = await getJson('https://pypi.org/pypi/pip/json')
  const files = (meta.releases && meta.releases[meta.info.version]) || []
  const whl = files.find((f) => f.filename.endsWith('.whl') && /py3-none-any/.test(f.filename))
  if (!whl) throw new Error('на PyPI нет универсального wheel pip')
  log(`pip ${meta.info.version}: качаю ${Math.round(whl.size / 1048576)} МБ`)
  const buf = await getBuf(whl.url)
  const n = unzipTo(buf, sitePackages(python))
  log(`pip распакован (${n} файлов)`)
  if (!hasPip(python)) throw new Error('pip распакован, но не запускается')
  return { installed: true, version: meta.info.version }
}

/**
 * Откуда качать веса. У части провайдеров (и в РФ) LFS-CDN Hugging Face закрыт,
 * а сам huggingface.co отвечает — тогда зеркало задаётся через HF_ENDPOINT.
 */
export function hfEndpoint(env = process.env) {
  return String(env.HF_ENDPOINT || 'https://huggingface.co').replace(/\/+$/, '')
}

/** Папка кэша HF, которую увидит эмбеддер: HF_HOME/hub. */
export function hfHome({ root }) {
  return path.join(root, '.hf')
}

function snapshotDir({ root, modelId = HF_MODEL }) {
  return path.join(hfHome({ root }), 'hub', 'models--' + modelId.replace('/', '--'), 'snapshots')
}

/** Лежат ли веса на месте: config.json + pytorch_model.bin ненулевого размера. */
export function hasWeights({ root, modelId = HF_MODEL, exists = fs.existsSync, minBytes = 1e9 } = {}) {
  const snaps = snapshotDir({ root, modelId })
  let dirs = []
  try { dirs = fs.readdirSync(snaps) } catch { return false }
  for (const d of dirs) {
    const dir = path.join(snaps, d)
    const cfg = path.join(dir, 'config.json')
    const bin = path.join(dir, 'pytorch_model.bin')
    try {
      if (exists(cfg) && exists(bin) && fs.statSync(bin).size >= minBytes) return true
    } catch { /* нет — смотрим следующий снапшот */ }
  }
  return false
}

/**
 * Скачать файл с докачкой: сервер HF отдаёт Range, поэтому оборванная загрузка
 * на 2.5 ГБ не начинается с нуля.
 */
export async function downloadResumable(url, dest, { onProgress = () => {}, expected = 0, timeout = 600000 } = {}) {
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  let have = 0
  try { have = fs.statSync(dest).size } catch { have = 0 }
  if (expected && have === expected) return { bytes: have, resumed: false }
  if (expected && have > expected) { fs.rmSync(dest, { force: true }); have = 0 }
  const headers = have ? { Range: `bytes=${have}-` } : {}
  const r = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(timeout) })
  if (!r.ok && r.status !== 206) throw new Error(`${url} → HTTP ${r.status}`)
  // Сервер мог проигнорировать Range и отдать файл целиком: тогда докачка
  // не продолжение, а начало заново, и дописывать в конец нельзя.
  const resumed = have > 0 && r.status === 206
  if (have > 0 && !resumed) have = 0
  const total = expected || Number(r.headers.get('content-length') || 0) + have
  const fh = fs.openSync(dest, resumed ? 'a' : 'w')
  let got = resumed ? have : 0
  try {
    for await (const chunk of r.body) {
      fs.writeSync(fh, chunk)
      got += chunk.length
      onProgress(got, total)
    }
  } finally {
    fs.closeSync(fh)
  }
  return { bytes: got, resumed }
}

/**
 * Скачать веса MuQ-MuLan в кэш HF. Возвращает путь снапшота.
 * HF CDN может быть закрыт — тогда честная ошибка, а не «torch поставлен».
 */
export async function ensureWeights({ root, modelId = HF_MODEL, log = () => {}, onProgress = () => {} } = {}) {
  if (hasWeights({ root, modelId })) return { installed: false, dir: snapshotDir({ root, modelId }) }
  const base = hfEndpoint()
  let meta
  try {
    meta = await getJson(`${base}/api/models/${modelId}`)
  } catch (e) {
    throw new Error(
      'нет доступа к ' + base + ' (' + String((e && e.message) || e).slice(0, 80) + '). ' +
      'Задайте рабочее зеркало в HF_ENDPOINT — без весов быстрый режим не включится.'
    )
  }
  const sha = meta.sha || 'main'
  const repoDir = path.dirname(snapshotDir({ root, modelId }))
  const dir = path.join(snapshotDir({ root, modelId }), sha)
  fs.mkdirSync(dir, { recursive: true })
  // huggingface_hub ищет снапшот через refs/main: без этого файла
  // from_pretrained не находит скачанное и падает «нет в кэше HF».
  fs.mkdirSync(path.join(repoDir, 'refs'), { recursive: true })
  fs.writeFileSync(path.join(repoDir, 'refs', 'main'), sha)
  for (const name of HF_FILES) {
    const dest = path.join(dir, name)
    const url = `${base}/${modelId}/resolve/${sha}/${name}`
    log(`веса: ${name}`)
    try {
      await downloadResumable(url, dest, {
        expected: 0,
        onProgress: (got, total) => onProgress(name, got, total),
      })
    } catch (e) {
      // Самый частый случай: huggingface.co отвечает, а LFS-CDN за ним закрыт.
      throw new Error(
        name + ': ' + String((e && e.message) || e).slice(0, 120) +
        '. Если сайт открывается, а файл нет — закрыт LFS-CDN, нужно зеркало в HF_ENDPOINT.'
      )
    }
  }
  if (!hasWeights({ root, modelId })) throw new Error('веса скачаны, но не проверяются')
  return { installed: true, dir }
}
