// tools/config.mjs — единственное место, где живут настройки приложения.
//
// Приоритет (сверху вниз):
//   1. переменная окружения  — MANGO_* и старые имена (NAVI_BASE, NAVI_QUERY, …)
//   2. data/config.json      — то, что видит и правит пользователь
//   3. автопоиск             — ffmpeg, ffprobe, python ищутся в PATH и типовых местах
//   4. встроенные дефолты    — только безопасные (loopback, имена клиента)
//
// Секретов в этом файле нет и быть не должно: пароль Navidrome приходит из
// config.json или MANGO_NAVI_PASSWORD.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const ROOT = path.resolve(HERE, '..')
export const CONFIG_FILE = path.join(ROOT, 'data', 'config.json')

const WIN = process.platform === 'win32'

/** Файл есть и не пустой. */
function exists(p) {
  try { return Boolean(p) && fs.statSync(p).isFile() } catch { return false }
}

/** Каталог есть. */
function dirExists(p) {
  try { return Boolean(p) && fs.statSync(p).isDirectory() } catch { return false }
}

/**
 * Найти исполняемый файл в PATH и в типовых местах установки.
 * Своя реализация вместо `where`/`which`: без subprocess, быстро и работает в тестах.
 */
export function findExecutable(name, extraDirs = []) {
  if (!name) return ''
  const exts = WIN ? ['.exe', '.cmd', '.bat', ''] : ['']
  const dirs = String(process.env.PATH || '')
    .split(WIN ? ';' : ':')
    .map((d) => d.trim().replace(/^"|"$/g, ''))
    .filter(Boolean)
    .concat(extraDirs)
  for (const dir of dirs) {
    for (const ext of exts) {
      const full = path.join(dir, name + ext)
      if (exists(full)) return full
    }
  }
  return ''
}

/** ffmpeg: PATH → C:\ffmpeg\bin → рядом с проектом. */
export function detectFfmpeg() {
  return findExecutable('ffmpeg', [
    'C:\\ffmpeg\\bin',
    path.join(ROOT, 'bin'),
    path.join(ROOT, 'ffmpeg', 'bin'),
  ])
}

export function detectFfprobe() {
  const ff = detectFfmpeg()
  if (ff) {
    const probe = path.join(path.dirname(ff), WIN ? 'ffprobe.exe' : 'ffprobe')
    if (exists(probe)) return probe
  }
  return findExecutable('ffprobe', ['C:\\ffmpeg\\bin', path.join(ROOT, 'bin')])
}

/**
 * Python для yt-dlp. Нужен именно тот интерпретатор, где стоит модуль yt_dlp:
 * embedder/.venv его НЕ содержит, а C:/Python313 — содержит. Поэтому кандидатов
 * проверяем реальным импортом, а не по наличию файла.
 */
const ytDlpProbe = new Map()

function hasYtDlp(python) {
  if (!python || !exists(python)) return false
  if (ytDlpProbe.has(python)) return ytDlpProbe.get(python)
  let ok = false
  try {
    execFileSync(python, ['-c', 'import yt_dlp'], { timeout: 8000, windowsHide: true, stdio: 'ignore' })
    ok = true
  } catch { ok = false }
  ytDlpProbe.set(python, ok)
  return ok
}

export function detectPython() {
  const candidates = [
    path.join(ROOT, 'embedder', '.venv', WIN ? 'Scripts\\python.exe' : 'bin/python'),
    path.join(ROOT, '.venv', WIN ? 'Scripts\\python.exe' : 'bin/python'),
    findExecutable('python', WIN ? ['C:\\Python313', 'C:\\Python312', 'C:\\Python311'] : []),
    WIN ? 'C:\\Python313\\python.exe' : '',
  ].filter(Boolean)
  // Первый, где реально импортируется yt_dlp. Если нигде — отдаём первого найденного,
  // чтобы ошибка была понятной («yt_dlp не установлен»), а не «python не найден».
  // Проба стоит ~1 с (холодный Python), поэтому результат кэшируем на диск.
  const cached = readProbeCache().python
  // Кэшу доверяем, если файл на месте: повторная проба стоит ~1 с. Если yt_dlp
  // потом удалят, ошибка вылезет при первом же вызове yt-dlp — это понятнее, чем тишина.
  if (cached && candidates.includes(cached) && exists(cached)) return cached
  for (const c of candidates) {
    if (hasYtDlp(c)) { writeProbeCache({ python: c }); return c }
  }
  return candidates.find((c) => exists(c)) || ''
}

// --- кэш проб: холодный старт Python стоит ~1 с, платить это каждый раз незачем ---
const PROBE_CACHE = path.join(ROOT, '.tmp', 'config-probe.json')

function readProbeCache() {
  try {
    const j = JSON.parse(fs.readFileSync(PROBE_CACHE, 'utf8'))
    return j && typeof j === 'object' ? j : {}
  } catch { return {} }
}

function writeProbeCache(patch) {
  try {
    fs.mkdirSync(path.dirname(PROBE_CACHE), { recursive: true })
    fs.writeFileSync(PROBE_CACHE, JSON.stringify({ ...readProbeCache(), ...patch }))
  } catch { /* кэш не критичен */ }
}

/** Каталог с музыкой по умолчанию: ~/Music/MangoLibrary. */
function defaultLibrary() {
  return path.join(os.homedir(), 'Music', 'MangoLibrary')
}

const DEFAULTS = {
  navidrome: {
    base: 'http://127.0.0.1:4533/rest',
    user: 'admin',
    password: '',
    client: 'Mango',
    version: '1.16.1',
  },
  paths: {
    library: '',
    staging: '',
    audioCache: '',
    ffmpeg: '',
    ffprobe: '',
    python: '',
    ymToken: '',
  },
  catalog: { minTracks: 100, center: true },
}

/** Прочитать data/config.json; битый файл — не повод падать. */
export function readConfigFile(file = CONFIG_FILE) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  } catch {
    return {}
  }
}

/** Строка из env, иначе undefined — чтобы отличить «пусто» от «не задано». */
function envStr(name) {
  const v = process.env[name]
  return v == null || v === '' ? undefined : String(v)
}

/** Собрать NAVI_QUERY-строку из частей: совместимость со старым способом. */
function naviQuery(cfg) {
  const explicit = envStr('NAVI_QUERY')
  if (explicit) return explicit
  const q = new URLSearchParams()
  q.set('u', cfg.user || '')
  q.set('p', cfg.password || '')
  q.set('v', cfg.version || '1.16.1')
  q.set('c', cfg.client || 'Mango')
  q.set('f', 'json')
  return q.toString()
}

/**
 * Итоговые настройки. Ничего не пишет на диск.
 * @param {{ configFile?: string, detect?: boolean }} opts
 */
export function loadConfig({ configFile = CONFIG_FILE, detect = true } = {}) {
  const file = readConfigFile(configFile)
  const fn = file.navidrome || {}
  const fp = file.paths || {}
  const fc = file.catalog || {}

  const navidrome = {
    base: envStr('MANGO_NAVI_BASE') || envStr('NAVI_BASE') || fn.base || DEFAULTS.navidrome.base,
    user: envStr('MANGO_NAVI_USER') || fn.user || DEFAULTS.navidrome.user,
    password: envStr('MANGO_NAVI_PASSWORD') || fn.password || DEFAULTS.navidrome.password,
    client: envStr('MANGO_NAVI_CLIENT') || fn.client || DEFAULTS.navidrome.client,
    version: envStr('MANGO_NAVI_VERSION') || fn.version || DEFAULTS.navidrome.version,
  }

  const library = envStr('MANGO_LIBRARY') || fp.library || defaultLibrary()
  const staging = envStr('MANGO_STAGING') || fp.staging || path.join(path.dirname(library), 'staging')

  const paths = {
    library,
    staging,
    audioCache: envStr('MANGO_AUDIO_CACHE') || fp.audioCache || path.join(ROOT, '.tmp', 'audio'),
    ffmpeg: envStr('FFMPEG') || fp.ffmpeg || (detect ? detectFfmpeg() : ''),
    ffprobe: envStr('FFPROBE') || fp.ffprobe || (detect ? detectFfprobe() : ''),
    python: envStr('MANGO_PYTHON') || fp.python || (detect ? detectPython() : ''),
    ymToken: envStr('MANGO_YM_TOKEN') || fp.ymToken || path.join(ROOT, 'tools', '.ym-token.json'),
  }

  const catalog = {
    minTracks: Number(envStr('WAVE_CATALOG_MIN') || fc.minTracks || DEFAULTS.catalog.minTracks) || 100,
    center: envStr('WAVE_CENTER') != null ? envStr('WAVE_CENTER') !== '0' : fc.center !== false,
  }

  return {
    root: ROOT,
    navidrome: { ...navidrome, query: naviQuery(navidrome) },
    paths,
    catalog,
    /** Чего не хватает для полноценной работы — для мастера первого запуска. */
    missing: missingBits(navidrome, paths),
  }
}

function missingBits(navidrome, paths) {
  const out = []
  if (!navidrome.password) out.push('navidrome.password')
  if (!paths.ffmpeg) out.push('paths.ffmpeg')
  if (!paths.python) out.push('paths.python')
  if (!dirExists(paths.library)) out.push('paths.library')
  return out
}

// --- кэш: конфиг читается один раз на процесс ---
let cached = null

/** Настройки процесса. `reload: true` — перечитать файл (тесты, смена настроек). */
export function cfg({ reload = false, configFile = CONFIG_FILE } = {}) {
  if (!cached || reload) cached = loadConfig({ configFile })
  return cached
}

/** Сбросить кэш (тесты). */
export function resetConfig() {
  cached = null
}

/**
 * Записать data/config.json, если его нет. Вызывается на старте приложения,
 * а не из loadConfig: чтение настроек не должно иметь побочных эффектов.
 * Существующий файл НЕ перезаписывается.
 * @returns {{created: boolean, file: string}}
 */
export function ensureConfigFile(file = CONFIG_FILE) {
  if (exists(file)) return { created: false, file }
  const c = loadConfig({ configFile: file })
  const data = {
    _comment: 'Настройки Mango Music. Пустые поля заполняются автопоиском при запуске.',
    navidrome: {
      base: c.navidrome.base,
      user: c.navidrome.user,
      password: c.navidrome.password,
      client: c.navidrome.client,
      version: c.navidrome.version,
    },
    paths: {
      library: c.paths.library,
      staging: c.paths.staging,
      audioCache: c.paths.audioCache,
      ffmpeg: c.paths.ffmpeg,
      ffprobe: c.paths.ffprobe,
      python: c.paths.python,
      ymToken: c.paths.ymToken,
    },
    catalog: { minTracks: c.catalog.minTracks, center: c.catalog.center },
  }
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n')
    return { created: true, file }
  } catch (e) {
    console.error('config: не удалось записать', file, String((e && e.message) || e))
    return { created: false, file }
  }
}

export default cfg
