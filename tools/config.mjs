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
// В сборке SEA (один exe) import.meta.url указывает на сам exe, а не на tools/:
// import.meta.url совпадает с process.execPath. Корень тогда — рабочая папка,
// её выставляет запускающий процесс (MangoMusic.exe → current_dir).
const IN_SEA = path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.execPath)

/** Корень проекта в собранном exe: рабочая папка, папка рядом с exe, её родитель. */
function seaRoot() {
  const hasData = (dir) => {
    try { return fs.statSync(path.join(dir, 'data')).isDirectory() } catch { return false }
  }
  const near = path.dirname(process.execPath)
  for (const dir of [process.cwd(), near, path.dirname(near)]) {
    if (hasData(dir)) return dir
  }
  return process.cwd()
}
export const ROOT = IN_SEA ? seaRoot() : path.resolve(HERE, '..')

/**
 * Где лежат данные пользователя: каталог, история, настройки, плейлисты.
 *
 * В дереве разработчика это ROOT/data. В установленном приложении писать рядом
 * с exe нельзя — оно в Program Files, — поэтому данные уходят в
 * %LOCALAPPDATA%\MangoMusic\data. Переопределяется через MANGO_DATA_DIR.
 */
function resolveDataDir() {
  const env = process.env.MANGO_DATA_DIR
  if (env) return path.resolve(env)
  const local = path.join(ROOT, 'data')
  try {
    if (fs.statSync(local).isDirectory()) return local
  } catch { /* каталога нет — значит, это установленное приложение */ }
  const base = process.env.LOCALAPPDATA || process.env.APPDATA || os.tmpdir()
  return path.join(base, 'MangoMusic', 'data')
}

export const DATA_DIR = resolveDataDir()
export const CONFIG_FILE = path.join(DATA_DIR, 'config.json')

/**
 * Файлы, которые до правки лежали в <установка>/data, а теперь живут в профиле.
 *
 * История, дизлайки и события прослушивания считались от ROOT, и в собранном
 * exe это была папка установки: обновление их стирало. Список нужен миграции —
 * она забирает то, что у пользователя уже успело накопиться по старому адресу.
 */
export const LEGACY_DATA_FILES = [
  'features.json', 'ai-marks.json', 'playlist-covers.json', 'track-covers.json', 'catalog-playlists.json',
  'yt-resolve.json', 'dislikes.json', 'searches.json', 'history.json', 'listen.json',
]

/**
 * Перенести файлы из старой папки данных в профиль.
 *
 * Копируем только отсутствующее: свежий профиль важнее старой копии. Старые
 * файлы оставляем на месте — удалять чужие данные молча нельзя. Ошибки
 * глотаем: миграция не повод не стартовать.
 *
 * @returns {number} сколько файлов скопировано
 */
/**
 * Файл, вложенный в установщик, — в профиль при первом запуске.
 *
 * Зачем. Кэш темпа (data/tempo.json, 365 КБ) считается проходом на 8 минут и
 * лежит в data/, а data/ в .gitignore. Без этого шага фича «темп в станциях»
 * есть в коде и отсутствует у пользователя: на чистой установке кэш пуст.
 *
 * Источник нарочно НЕ в <установка>/data/: resolveDataDir() считает ROOT/data
 * папкой данных, если она существует, и профиль уехал бы в Program Files.
 * Поэтому установщик кладёт файл в корень как tempo-seed.json.
 *
 * @param {string} name     имя файла в профиле (tempo.json)
 * @param {string} seedName имя вложенного файла (tempo-seed.json)
 * @returns {boolean} скопировали ли
 */
export function ensureSeedFile(name, seedName) {
  try {
    const to = path.join(DATA_DIR, name)
    if (fs.existsSync(to)) return false
    const from = path.join(ROOT, seedName)
    if (!fs.existsSync(from)) return false
    fs.mkdirSync(DATA_DIR, { recursive: true })
    const tmp = to + '.tmp'
    fs.copyFileSync(from, tmp)
    fs.renameSync(tmp, to)
    return true
  } catch (e) {
    console.error('seed file ' + name + ':', String((e && e.message) || e))
    return false
  }
}

export function migrateLegacyDataDir(legacyDir, targetDir) {
  try {
    if (!legacyDir || !targetDir) return 0
    if (path.resolve(legacyDir) === path.resolve(targetDir)) return 0
    // В дереве разработчика старая папка — это ROOT/data, то есть живые данные
    // проекта. Копировать их в тестовый профиль (MANGO_DATA_DIR) нельзя: это
    // утечка dev-истории в чужой профиль. Переносим только в собранном exe.
    if (!IN_SEA && path.resolve(legacyDir) === path.resolve(ROOT, 'data')) return 0
    if (!fs.existsSync(legacyDir)) return 0
    fs.mkdirSync(targetDir, { recursive: true })
    let moved = 0
    for (const name of LEGACY_DATA_FILES) {
      const from = path.join(legacyDir, name)
      const to = path.join(targetDir, name)
      try {
        if (!fs.existsSync(from) || fs.existsSync(to)) continue
        if (!fs.lstatSync(from).isFile()) continue
        fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL)
        moved += 1
      } catch { /* один файл не перенёсся — остальные пробуем */ }
    }
    try {
      const coversFrom = path.join(legacyDir, 'covers')
      const coversTo = path.join(targetDir, 'covers')
      if (fs.existsSync(coversFrom) && !fs.existsSync(coversTo)) {
        fs.cpSync(coversFrom, coversTo, { recursive: true })
        moved += 1
      }
    } catch { /* обложки — не критично */ }
    return moved
  } catch {
    return 0
  }
}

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

/** Где приложение держит свои бинарники (navidrome, а теперь и ffmpeg). */
export function runtimeDir() {
  const base = process.env.LOCALAPPDATA || ''
  return base ? path.join(base, 'MangoMusic', 'runtime') : ''
}

/**
 * ffmpeg: сначала СВОЯ сборка, потом PATH и системная папка.
 *
 * Порядок именно такой: у друга в PATH может стоять старая версия или не быть
 * ничего. Своя статическая сборка (bin/ffmpeg.exe, без DLL) даёт предсказуемое
 * поведение, а разнобой версий ломал конвертацию на его машине.
 */
export function detectFfmpeg() {
  const name = WIN ? 'ffmpeg.exe' : 'ffmpeg'
  // runtime — первым: это наша копия в LOCALAPPDATA, установщик обновления
  // её не перезаписывает. bin/ остаётся для разработки в дереве проекта.
  const own = [runtimeDir(), path.join(ROOT, 'bin'), path.join(ROOT, 'ffmpeg', 'bin')].filter(Boolean)
  for (const dir of own) {
    const full = path.join(dir, name)
    if (exists(full)) return full
  }
  // Последняя попытка: то, что человек поставил сам.
  return findExecutable('ffmpeg', ['C:\\ffmpeg\\bin'])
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

/** Python и yt-dlp, которые едут вместе с приложением (runtime → bin). */
export function bundledPython() {
  const rel = path.join('python', WIN ? 'python.exe' : 'bin/python3')
  for (const base of [runtimeDir(), path.join(ROOT, 'bin')]) {
    if (!base) continue
    const p = path.join(base, rel)
    if (exists(p)) return p
  }
  return ''
}

export function detectPython() {
  const candidates = [
    // Своя сборка — первой: у друга может не быть Python вовсе, а версия yt-dlp
    // должна быть предсказуемой. embeddable-питон не требует установки.
    bundledPython(),
    path.join(ROOT, 'embedder', '.venv', WIN ? 'Scripts\\python.exe' : 'bin/python'),
    path.join(ROOT, '.venv', WIN ? 'Scripts\\python.exe' : 'bin/python'),
    findExecutable('python', WIN ? ['C:\\Python313', 'C:\\Python312', 'C:\\Python311'] : []),
    WIN ? 'C:\\Python313\\python.exe' : '',
  ].filter(Boolean)
  // Первый, где реально импортируется yt_dlp. Если нигде — отдаём первого найденного,
  // чтобы ошибка была понятной («yt_dlp не установлен»), а не «python не найден».
  // Проба стоит ~1 с (холодный Python), поэтому результат кэшируем на диск.
  const cached = readProbeCache().python
  // Порядок важнее кэша: кэш только снимает повторную пробу с того же кандидата,
  // но не даёт более позднему кандидату обогнать более ранний. Иначе после
  // появления своей сборки кэш продолжал отдавать системный Python.
  for (const c of candidates) {
    if (!exists(c)) continue
    const ok = c === cached ? true : hasYtDlp(c)
    if (ok) {
      if (c !== cached) writeProbeCache({ python: c })
      return c
    }
  }
  return candidates.find((c) => exists(c)) || ''
}

// --- кэш проб: холодный старт Python стоит ~1 с, платить это каждый раз незачем ---
const PROBE_CACHE = path.join(DATA_DIR, 'tmp', 'config-probe.json')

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

/**
 * Каталог с музыкой по умолчанию: ~/Music/MangoLibrary.
 *
 * Если его не создать — папка «Музыка» бывает защищена политикой или просто
 * недоступна на запись, — откатываемся в %LOCALAPPDATA%/MangoMusic/library.
 * Это не идеальное место для музыки, но лучше, чем первый экран, который
 * просит что-то выбрать: приложение должно работать сразу.
 */
function defaultLibrary() {
  const candidates = [
    path.join(os.homedir(), 'Music', 'Mango Music'),
    path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'MangoMusic', 'library'),
  ]
  for (const dir of candidates) {
    try {
      fs.mkdirSync(dir, { recursive: true })
      return dir
    } catch { /* пробуем следующее место */ }
  }
  return candidates[0]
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
    audioCache: envStr('MANGO_AUDIO_CACHE') || fp.audioCache || path.join(DATA_DIR, 'tmp', 'audio'),
    ffmpeg: envStr('FFMPEG') || fp.ffmpeg || (detect ? detectFfmpeg() : ''),
    ffprobe: envStr('FFPROBE') || fp.ffprobe || (detect ? detectFfprobe() : ''),
    python: envStr('MANGO_PYTHON') || fp.python || (detect ? detectPython() : ''),
    ymToken: envStr('MANGO_YM_TOKEN') || fp.ymToken || defaultYmToken(),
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
    /** Что стоит уточнить, но что не мешает закрыть мастер. */
    suggest: suggestBits(paths),
  }
}

/** Токен Яндекс.Музыки: старое место в дереве не теряем, иначе логин слетает. */
function defaultYmToken() {
  const legacy = path.join(ROOT, 'tools', '.ym-token.json')
  try {
    if (fs.statSync(legacy).isFile()) return legacy
  } catch { /* нет файла — берём новое место */ }
  return path.join(DATA_DIR, 'ym-token.json')
}

const AUDIO_EXT = new Set(['.mp3', '.m4a', '.flac', '.wav', '.ogg', '.opus', '.aac', '.wma', '.aiff', '.webm'])

/**
 * Есть ли в папке хоть один аудиофайл. Обход ограничен: на большой библиотеке
 * (тысячи файлов) полный проход при каждом чтении конфига был бы дороже пользы.
 */
export function hasAudioFiles(dir, { maxEntries = 500, depth = 3 } = {}) {
  if (!dirExists(dir)) return false
  const stack = [[dir, 0]]
  let seen = 0
  while (stack.length && seen < maxEntries) {
    const [cur, d] = stack.pop()
    let entries
    try { entries = fs.readdirSync(cur, { withFileTypes: true }) } catch { continue }
    for (const e of entries) {
      if (++seen > maxEntries) break
      if (e.isDirectory()) {
        if (d < depth && !e.name.startsWith('.')) stack.push([path.join(cur, e.name), d + 1])
      } else if (AUDIO_EXT.has(path.extname(e.name).toLowerCase())) {
        return true
      }
    }
  }
  return false
}

/**
 * Файл внутри папки библиотеки? Нужен, чтобы удаление не вышло за её пределы.
 *
 * Сравниваем разрешённые пути и приводим регистр: Windows не различает
 * `C:\Music` и `c:\music`, а наивный `startsWith` — различает.
 */
export function insideLibrary(file, libraryDir) {
  if (!file || !libraryDir) return false
  let abs, root
  try {
    abs = path.resolve(file)
    root = path.resolve(libraryDir)
  } catch { return false }
  const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p)
  const a = norm(abs)
  const r = norm(root)
  if (a === r) return true
  // Разделитель обязателен: иначе C:\Music2 пройдёт как «внутри C:\Music».
  const prefix = r.endsWith(path.sep) ? r : r + path.sep
  return a.startsWith(prefix)
}

function missingBits(navidrome, paths) {
  const out = []
  if (!navidrome.password) out.push('navidrome.password')
  // Не «пусто ли поле», а «есть ли по этому пути файл». Конфиг переносят между
  // машинами и копируют целиком: записанный автопоиском путь на новой машине
  // может не существовать, а поле при этом непустое — мастер молчал, и
  // скачивание падало уже во время работы. Такой путь и есть «не хватает».
  if (!paths.ffmpeg || !exists(paths.ffmpeg)) out.push('paths.ffmpeg')
  if (!paths.python || !exists(paths.python)) out.push('paths.python')
  if (!dirExists(paths.library)) out.push('paths.library')
  return out
}

/**
 * Чего не хватает, но что не мешает работать.
 *
 * Папка есть, а музыки в ней нет: у нового человека это норма — он ещё
 * ничего не скачал. Но и молчать нельзя: если музыка уже лежит в другом
 * месте, указать её можно только в мастере. Поэтому мастер показываем,
 * а закрыть даём: блокером это не считается.
 */
function suggestBits(paths) {
  const out = []
  if (dirExists(paths.library) && !hasAudioFiles(paths.library)) out.push('paths.libraryEmpty')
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

// --- запись настроек из мастера первого запуска ---
// Какие ключи мастеру разрешено менять. Всё остальное (в том числе комментарий
// и незнакомые секции) остаётся в файле как есть: чужое не затираем.
const PATCHABLE = {
  navidrome: ['base', 'user', 'password', 'client', 'version'],
  paths: ['library', 'staging', 'audioCache', 'ffmpeg', 'ffprobe', 'python', 'ymToken'],
  catalog: ['minTracks', 'center'],
}

/** Проверка одного поля: каталог, файл или число. Возвращает { ok, value, error }. */
export function checkConfigField(section, key, value) {
  const raw = String(value == null ? '' : value).trim()
  if (section === 'catalog') {
    if (key === 'center') return { ok: true, value: value !== false && value !== 'false' }
    const n = Number(raw)
    if (!Number.isFinite(n) || n < 1) return { ok: false, value: raw, error: 'ожидается число больше нуля' }
    return { ok: true, value: Math.round(n) }
  }
  // Пустое значение разрешено: это «автопоиск», а не ошибка.
  if (!raw) return { ok: true, value: '' }
  if (key === 'library') {
    if (!dirExists(raw)) return { ok: false, value: raw, error: 'каталога нет' }
    return { ok: true, value: path.resolve(raw) }
  }
  if (key === 'ffmpeg' || key === 'ffprobe' || key === 'python') {
    if (!exists(raw)) return { ok: false, value: raw, error: 'файла нет' }
    return { ok: true, value: path.resolve(raw) }
  }
  if (key === 'base') {
    if (!/^https?:\/\//i.test(raw)) return { ok: false, value: raw, error: 'нужен http(s)-адрес' }
    return { ok: true, value: raw }
  }
  return { ok: true, value: raw }
}

/**
 * Применить патч настроек и записать data/config.json.
 * Атомарно: если хоть одно поле не прошло проверку, файл не трогаем вообще.
 * @returns {{ ok: boolean, file: string, error?: string, field?: string, written?: object }}
 */
export function applyConfigPatch(patch, file = CONFIG_FILE) {
  if (!patch || typeof patch !== 'object') return { ok: false, file, error: 'нет данных' }
  const next = { ...readConfigFile(file) }
  const written = {}
  for (const [section, keys] of Object.entries(PATCHABLE)) {
    const src = patch[section]
    if (!src || typeof src !== 'object') continue
    const cur = { ...(next[section] || {}) }
    for (const key of keys) {
      if (!(key in src)) continue
      // Пустой пароль — это «не трогать», а не «стереть»: мастер приходит с пустым
      // полем, и сохранить остальное, не переписав пароль, — обычный сценарий.
      if (section === 'navidrome' && key === 'password' && !String(src[key] == null ? '' : src[key]).trim()) continue
      const res = checkConfigField(section, key, src[key])
      if (!res.ok) return { ok: false, file, field: section + '.' + key, error: res.error }
      cur[key] = res.value
      written[section + '.' + key] = res.value === '' ? '(авто)' : res.value
    }
    next[section] = cur
  }
  if (!Object.keys(written).length) return { ok: false, file, error: 'нечего сохранять' }
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    // Пишем через временный файл: оборванная запись не должна оставить битый JSON.
    const tmp = file + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n')
    fs.renameSync(tmp, file)
  } catch (e) {
    return { ok: false, file, error: String((e && e.message) || e) }
  }
  // Настройки кэшируются на процесс — после записи кэш обязательно сбросить.
  resetConfig()
  return { ok: true, file, written }
}
