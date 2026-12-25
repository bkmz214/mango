// tools/hardware.mjs — что за машина, что на ней разумно запускать и что можно доустановить.
//
// Зачем: эмбеддинг — единственная тяжёлая часть приложения, и её стоимость на
// разных машинах различается в десятки раз (RTX 5070: 2.3 с на трек, CPU: 22 с).
// Мастер первого запуска должен не гадать, а сказать человеку: вот твоё железо,
// вот сколько это займёт, вот что предлагаю.
//
// Детект без зависимостей: os.cpus/os.totalmem, fs.statfs, nvidia-smi подпроцессом,
// наличие файлов. Всё внешнее инъектируется, чтобы рекомендации тестировались без GPU.

import fs from 'node:fs'
import { hasWeights } from './py-bootstrap.mjs'
import { SEED_TARGET, firstPassFor } from './first-run-seed.mjs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { ROOT, DATA_DIR, detectFfmpeg } from './config.mjs'

const WIN = process.platform === 'win32'

/** Один клип MuQ = 10 секунд при 24 кГц. */
export const CLIP_SECONDS = 10

/**
 * Замеренная стоимость одного клипа на CPU, в секундах при 8 потоках
 * (i5-13400F, ONNX fp32). Масштабируем от числа потоков: 8 потоков → 0.88 с,
 * 2 потока → 2.0 с. Эмпирика с одной машины, поэтому в ответе это «оценка».
 */
const CLIP_SEC_AT_8_THREADS = 0.88

/** Скачивание 30-секундного превью iTunes и его декодирование ffmpeg. */
const FETCH_SEC = 3.7
const DECODE_SEC = 0.66
/** Сколько превью тянем одновременно: сеть не занята инференсом. */
const FETCH_PARALLEL = 8

/** Сколько клипов брать со своего файла: 5 из 18 дают cosine 0.993 против полного. */
const CLIPS = 5
/** Превью iTunes — 30 секунд, то есть 3 клипа, а не 5. */
const PREVIEW_CLIPS = 3

/** Порог «мощной» видеокарты: модель занимает 1.35 ГБ VRAM, нужен запас. */
export const GPU_MIN_VRAM_MB = 4000

/**
 * Что можно установить. Веса — реальные размеры файлов, а не догадки:
 * torch cu128 проверен HEAD-запросом на download.pytorch.org (2728 МБ),
 * ONNX-модель — локальный audio.onnx.data (1212 МБ).
 */
export const OPTIONS = {
  onnx: {
    id: 'onnx',
    title: 'Процессор',
    subtitle: 'Работает на любом железе',
    downloadMb: 0, // модель уже в поставке
    installedMb: 1212,
    speed: 'медленнее, но всегда',
    needs: '',
    vpn: false,
  },
  torch: {
    id: 'torch',
    title: 'Видеокарта',
    subtitle: 'В 9 раз быстрее на NVIDIA',
    downloadMb: 2730, // torch 2728 + torchaudio 2
    installedMb: 5100,
    speed: 'быстро',
    needs: `NVIDIA с ${GPU_MIN_VRAM_MB / 1024} ГБ памяти и больше`,
    vpn: false, // download.pytorch.org открыт без VPN — проверено
  },
}

/** Путь к nvidia-smi. Без него видеокарты для нас не существует. */
function nvidiaSmi() {
  const exe = WIN ? 'nvidia-smi.exe' : 'nvidia-smi'
  for (const dir of String(process.env.PATH || '').split(WIN ? ';' : ':')) {
    if (!dir) continue
    const full = path.join(dir.trim().replace(/^"|"$/g, ''), exe)
    try { if (fs.statSync(full).isFile()) return full } catch { /* нет — идём дальше */ }
  }
  return ''
}

/**
 * Видеокарты NVIDIA. Ошибка/отсутствие nvidia-smi — это «нет GPU», а не сбой:
 * на машине без карты так и должно быть.
 */
export function detectGpus({ run = null } = {}) {
  const exe = nvidiaSmi()
  if (!exe && !run) return []
  try {
    const cmd = run || ((args) => execFileSync(exe, args, { timeout: 5000, windowsHide: true, encoding: 'utf8' }))
    const out = cmd(['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'])
    return String(out || '')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [name, mb] = line.split(',').map((s) => s.trim())
        return { name, vramMb: Number(mb) || 0 }
      })
      .filter((g) => g.name)
  } catch {
    return []
  }
}

/**
 * Куда ставится быстрый режим. Отдельная папка, а не рабочий venv: установка
 * на 2.7 ГБ не должна оставлять приложение без эмбеддера, если оборвётся.
 * Эмбеддер подключает её к sys.path последней — см. embedder/server.py.
 */
export function gpuDir({ root = ROOT } = {}) {
  return path.join(root, 'embedder', '.venv-gpu')
}

/** Стоит ли torch: сначала смотрим отдельную папку, потом рабочий venv (старые сборки). */
export function hasTorch({ root = ROOT } = {}) {
  const bases = [
    gpuDir({ root }),
    path.join(root, 'embedder', '.venv', WIN ? 'Lib\\site-packages' : 'lib/python3/site-packages'),
  ]
  for (const base of bases) {
    try { if (fs.statSync(path.join(base, 'torch')).isDirectory()) return true } catch { /* нет — идём дальше */ }
  }
  return false
}

/** Есть ли ONNX-модель: без неё CPU-путь тоже не заработает. */
export function hasOnnxModel({ root = ROOT, data = DATA_DIR } = {}) {
  const candidates = [
    path.join(data, 'models', 'onnx-v1', 'audio.onnx'),
    path.join(root, 'embedder', 'models', 'audio.onnx'),
  ]
  return candidates.some((p) => {
    try { return fs.statSync(p).isFile() } catch { return false }
  })
}

/** Сколько места на диске, ГБ. statfs есть с Node 18; на сбое — null, а не 0. */
export function detectDisk({ statfs = fs.statfsSync, dir = ROOT } = {}) {
  try {
    const s = statfs(dir)
    return {
      freeGb: Math.round((s.bfree * s.bsize) / 1e9 * 10) / 10,
      totalGb: Math.round((s.blocks * s.bsize) / 1e9 * 10) / 10,
    }
  } catch {
    return { freeGb: null, totalGb: null }
  }
}

/**
 * Собрать картину машины. Всё, что может упасть, ловим: мастер не должен
 * показывать ошибку вместо «не смогли определить».
 */
export function detectHardware(opts = {}) {
  const cpus = opts.cpus || os.cpus()
  const cores = cpus.length || 1
  const ramGb = Math.round(((opts.totalmem || os.totalmem()) / 1024 ** 3) * 10) / 10
  return {
    cpu: String((cpus[0] && cpus[0].model) || 'неизвестный').replace(/\s+/g, ' ').trim(),
    cores,
    ramGb,
    gpus: opts.gpus || detectGpus(),
    torch: opts.torch !== undefined ? opts.torch : hasTorch(),
    // Веса MuQ в поставку не входят: без них torch-путь не поднимется.
    weights: opts.weights !== undefined ? opts.weights : hasWeights({ root: opts.root || ROOT }),
    onnx: opts.onnx !== undefined ? opts.onnx : hasOnnxModel({ root: opts.root || ROOT, data: opts.data || DATA_DIR }),
    ffmpeg: opts.ffmpeg !== undefined ? opts.ffmpeg : Boolean(detectFfmpeg()),
    disk: opts.disk || detectDisk(),
  }
}

/** Оценка секунд на один клип при заданном числе потоков. */
function clipSeconds(threads) {
  return (CLIP_SEC_AT_8_THREADS * 8) / Math.max(1, threads)
}

/**
 * Есть ли на машине карта, которая потянет torch-путь. Именно этот ответ
 * решает, показывать ли человеку предложение установки: предлагать GPU-путь
 * на встроенной графике — значит гарантированно разочаровать.
 */
export function capableGpu(hw) {
  return (hw.gpus || []).find((g) => Number(g.vramMb) >= GPU_MIN_VRAM_MB) || null
}

/**
 * Варианты, которые человек видит в настройках: что уже стоит, что можно
 * доустановить, влезет ли по месту. Чистая функция от hw — тестируется без диска.
 */
export function optionsFor(hw) {
  const gpu = capableGpu(hw)
  const free = hw.disk && hw.disk.freeGb
  const out = []

  out.push({
    ...OPTIONS.onnx,
    installed: Boolean(hw.onnx),
    available: true,
    reason: hw.onnx ? 'Модель на месте' : 'Модель не найдена — переустанови приложение',
  })

  // «Установлено» = готово к работе, то есть torch и веса MuQ вместе: без весов
  // torch-путь не стартует, а ONNX-набор считает те же векторы на CPU.
  const torchThere = Boolean(hw.torch)
  const weightsThere = hw.weights !== false
  const torchOpt = {
    ...OPTIONS.torch,
    installed: torchThere && weightsThere,
    torchInstalled: torchThere,
    weights: weightsThere,
    available: Boolean(gpu),
    reason: !gpu
      ? `Нужна NVIDIA с ${GPU_MIN_VRAM_MB / 1024} ГБ памяти — у тебя её нет`
      : torchThere && !weightsThere
        ? `torch стоит, но весов MuQ нет — доскачать 2.5 ГБ`
        : torchThere
          ? `Установлено, видеокарта ${gpu.name}`
          : `Видеокарта ${gpu.name} подходит — можно включить быстрый режим`,
  }
  // Место проверяем только для неустановленного: уже стоящее не занимает нового.
  if (!torchOpt.installed && torchOpt.available && free !== null) {
    const needGb = Math.round((OPTIONS.torch.downloadMb / 1024) * 10) / 10
    if (free < needGb * 2) {
      torchOpt.available = false
      torchOpt.reason = `Не хватает места: нужно ~${needGb * 2} ГБ, свободно ${free} ГБ`
    }
  }
  out.push(torchOpt)

  return out
}

/**
 * Рекомендация по железу. Чистая функция: всё нужное приходит в `hw`.
 *
 * Правила намеренно консервативные:
 *   GPU с 4 ГБ+ и torch  → torch: полный трек, самое быстрое;
 *   иначе ONNX-модель    → onnx на CPU, 5 клипов;
 *   иначе                → модель не установлена, эмбеддинг невозможен.
 */
export function recommendFor(hw) {
  const cores = Math.max(1, Number(hw.cores) || 1)
  // Больше 8 потоков инференсу не помогает, зато отбирает CPU у плеера.
  const threads = Math.min(8, Math.max(2, Math.floor(cores / 2)))
  const gpu = capableGpu(hw)

  const catalogPerTrack = (clips, thr) =>
    // Клипы считаются последовательно, скачивание — параллельно и почти бесплатно.
    clips * clipSeconds(thr) + FETCH_SEC / FETCH_PARALLEL + DECODE_SEC

  // Веса без torch и torch без весов одинаково бесполезны для быстрого пути.
  if (gpu && hw.torch && hw.weights !== false) {
    // torch на GPU: замер 2.34 с на 4-минутный файл (25 клипов) на RTX 5070.
    const fullPerTrack = 2.34 * (gpu.vramMb >= 8000 ? 1 : 2.2)
    return {
      backend: 'torch',
      gpu: gpu.name,
      clips: 0, // 0 = весь трек
      threads,
      catalogPerTrackSec: 0.15,
      fullTrackSec: Math.round(fullPerTrack * 100) / 100,
      // Засев всё равно не возьмёт больше SEED_TARGET — не обещаем лишнего.
      seedTracks: SEED_TARGET,
      firstPassTracks: firstPassFor({ perTrackSec: 0.15 }),
      firstPassSec: Math.round(firstPassFor({ perTrackSec: 0.15 }) * 0.15),
      eta: `каталог ${SEED_TARGET} треков ≈ ${fmtHours(SEED_TARGET * 0.15)}, свои файлы ≈ ${fmtHours(SEED_TARGET * fullPerTrack)}`,
      why: `Видеокарта ${gpu.name} (${Math.round(gpu.vramMb / 1024)} ГБ) и установленный torch — это самый быстрый путь.`,
    }
  }

  if (!hw.onnx) {
    return {
      backend: 'none',
      gpu: '',
      clips: 0,
      threads,
      catalogPerTrackSec: 0,
      fullTrackSec: 0,
      seedTracks: 0,
      eta: 'эмбеддинг недоступен',
      why: 'Не найдена модель embedder/models/audio.onnx — без неё векторы не считаются.',
    }
  }

  const perTrack = catalogPerTrack(PREVIEW_CLIPS, threads)
  const localPerTrack = CLIPS * clipSeconds(threads) + DECODE_SEC
  // Слабой машине большой каталог только вредит: анализ дольше, а волна всё
  // равно упирается в разнообразие. Сильной — наоборот.
  const weak = cores < 8 || hw.ramGb < 8
  // Больше SEED_TARGET засев всё равно не возьмёт — не обещаем лишнего.
  const seedTracks = Math.min(weak ? 1500 : 2500, SEED_TARGET)
  return {
    backend: 'onnx',
    gpu: gpu ? gpu.name : '',
    clips: CLIPS,
    threads,
    catalogPerTrackSec: Math.round(perTrack * 100) / 100,
    fullTrackSec: Math.round(localPerTrack * 100) / 100,
    seedTracks,
    // Первый проход закрывает рабочий каталог: мастер обязан показывать именно
    // его, иначе человек видит «2.6 ч» и закрывает приложение.
    firstPassTracks: firstPassFor({ perTrackSec: perTrack, limit: seedTracks }),
    firstPassSec: Math.round(firstPassFor({ perTrackSec: perTrack, limit: seedTracks }) * perTrack),
    eta: `каталог ${seedTracks} треков ≈ ${fmtHours(seedTracks * perTrack)}, свои файлы ≈ ${fmtHours(seedTracks * localPerTrack)}`,
    why: gpu
      ? `Видеокарта ${gpu.name} есть, но быстрый режим не установлен — работаем через ONNX на CPU.`
      : 'Видеокарты нет — ONNX на CPU, 5 клипов с трека вместо полного разбора.',
  }
}

/** Секунды → «2.1 ч» / «37 мин». */
export function fmtHours(seconds) {
  const s = Number(seconds) || 0
  if (s < 60) return `${Math.round(s)} с`
  if (s < 3600) return `${Math.round(s / 60)} мин`
  return `${Math.round((s / 3600) * 10) / 10} ч`
}

/**
 * Отпечаток железа: по нему узнаём, что человек сменил видеокарту и ему снова
 * имеет смысл предложить быстрый режим. Ядро и память в отпечаток не идут —
 * их апгрейд ничего не меняет в доступных вариантах.
 */
export function fingerprint(hw) {
  return (hw.gpus || [])
    .map((g) => `${g.name}:${Math.round(Number(g.vramMb) || 0)}`)
    .sort()
    .join('|') || 'no-gpu'
}

const STATE_FILE = path.join(DATA_DIR, 'hardware.json')

/** Где лежит состояние железа: папка данных, не папка установки. */
export function hwStateFile() {
  return STATE_FILE
}

/** Прошлое состояние железа: когда видели, какой был отпечаток, что предложили. */
export function readHwState({ file = STATE_FILE } = {}) {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'))
    return j && typeof j === 'object' ? j : {}
  } catch {
    return {}
  }
}

export function writeHwState(patch, { file = STATE_FILE } = {}) {
  const next = { ...readHwState({ file }), ...patch }
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify(next, null, 2))
  } catch { /* состояние — не критично, живём без него */ }
  return next
}

/**
 * Стоит ли показать плашку «у тебя теперь есть видеокарта — можно быстрее».
 *
 * Условия все сразу:
 *   — карта подходит, а torch не стоит (иначе предлагать нечего);
 *   — отпечаток изменился с прошлого раза (иначе это не новость, а баннер навсегда);
 *   — прошлое состояние вообще было (на первом запуске новостью является мастер, не плашка).
 */
export function upgradeBanner(hw, prev) {
  const gpu = capableGpu(hw)
  if (!gpu || hw.torch) return null
  const now = fingerprint(hw)
  const was = prev && prev.fingerprint
  if (!was || was === now) return null
  return {
    gpu: gpu.name,
    vramGb: Math.round(gpu.vramMb / 1024),
    downloadMb: OPTIONS.torch.downloadMb,
    text: `Появилась видеокарта ${gpu.name} — можно включить быстрый режим`,
    detail: `Скачает ${Math.round(OPTIONS.torch.downloadMb / 1024 * 10) / 10} ГБ, зато анализ станет в разы быстрее`,
  }
}

/** Детект + рекомендация + варианты одним объектом — то, что отдаёт /hardware. */
export function hardwareReport(opts = {}) {
  const hw = detectHardware(opts)
  const prev = opts.prev !== undefined ? opts.prev : readHwState()
  const report = {
    hardware: hw,
    recommendation: recommendFor(hw),
    options: optionsFor(hw),
    banner: upgradeBanner(hw, prev),
  }
  // Запоминаем железо, чтобы в следующий раз сравнить. Делаем это здесь, а не в
  // роуте: иначе CLI-запуск и тесты начали бы писать в data/.
  if (opts.persist !== false) writeHwState({ fingerprint: fingerprint(hw), seenAt: new Date().toISOString() })
  return report
}

if (process.argv[1] && process.argv[1].endsWith('hardware.mjs')) {
  const r = hardwareReport()
  console.log(JSON.stringify(r, null, 2))
  console.log(`\n${r.recommendation.why}\n${r.recommendation.eta}`)
}
