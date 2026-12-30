import fs from 'node:fs'
import path from 'node:path'

// Внутренние каталоги и файлы Mango. Скачанная музыка лежит вне профиля
// (Music/Mango Music), а пользовательские .mango-архивы и чужие файлы в data
// не входят в этот список и остаются на диске.
const APP_FILES = [
  'history.json', 'listen.json', 'searches.json', 'catalog-playlists.json',
  'playlist-covers.json', 'track-covers.json', 'taste-onboarding.json',
  'onboarding.json', 'dislikes.json', 'features.json', 'ai-marks.json',
  'library-vectors.json', 'yt-resolve.json', 'analysis-mode', 'ym-token.json',
  'navidrome.toml', 'navidrome.db', 'navidrome.db-wal', 'navidrome.db-shm',
  'catalog.db', 'catalog.db-wal', 'catalog.db-shm', 'config.json',
  'artist-graph.json', 'seed-vectors.json', 'tempo.json', 'lb-cache.json',
  'hardware.json', 'services.json', 'mango-crash.log', 'ym-transfer.json',
  'ym-transfer-tracks.json', 'tray-hint-shown', 'unplayable-wave.json',
  'ym-station-pool.json',
]
const DATA_DIRS = ['tmp', 'rollback', 'cache', 'artwork', 'covers', 'plugins', 'webview']
const OLD_ROOT_DIRS = ['before-204-', 'migration-', 'recovery-', 'test-']
// Встречаются оба формата: старый числовой id и дата-время (wave-20261230-122114).
const PRE_ONBOARDING = /^pre-onboarding-wave-\d+(?:-\d+)?$/
const UPDATE_BACKUP_DIR = /^before-update-\d+-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.local$/i
const SNAPSHOT_FILE = /^before-(?:restore|update)-\d{19}-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.mango$/i
// Временные папки старого updater'а Tauri: Mango Music-2.0.36-updater-QnkVrb.
const TEMP_UPDATER = /^Mango Music-\d+\.\d+\.\d+-updater-[A-Za-z0-9]+$/
// Runtime-хвосты в папке установки (создаются при запуске, а не установщиком).
// Остальные файлы установки удаляет сам NSIS-деинсталлятор.
const INSTALL_RUNTIME_DIRS = ['__pycache__']
const INSTALL_RUNTIME_FILES = [
  'navidrome-seed.db-shm', 'navidrome-seed.db-wal',
  'catalog-seed.db-shm', 'catalog-seed.db-wal',
]

function realDir(p) {
  try {
    const st = fs.lstatSync(p)
    return st.isDirectory() && !st.isSymbolicLink()
  } catch { return false }
}

/** Проверяет каждый шаг пути: ссылки, junction и файлы вместо папок запрещены. */
function safeDir(base, ...parts) {
  if (!base || !path.isAbsolute(base) || !realDir(base)) return null
  let dir = base
  for (const part of parts) {
    dir = path.join(dir, part)
    if (!realDir(dir)) return null
  }
  return dir
}

function safeFile(base, ...parts) {
  if (!base || !path.isAbsolute(base) || !realDir(base)) return null
  let cur = base
  for (let i = 0; i < parts.length; i++) {
    cur = path.join(cur, parts[i])
    if (i < parts.length - 1) { if (!realDir(cur)) return null }
    else {
      try {
        const st = fs.lstatSync(cur)
        if (st.isDirectory() || st.isSymbolicLink()) return null
      } catch { return null }
    }
  }
  return cur
}

/** Удаление без перехода по ссылкам: сама ссылка удаляется, её цель — нет. */
function removeEntry(p) {
  const st = fs.lstatSync(p, { throwIfNoEntry: false })
  if (!st) return
  if (!st.isDirectory() || st.isSymbolicLink()) {
    fs.unlinkSync(p)
    return
  }
  for (const name of fs.readdirSync(p)) removeEntry(path.join(p, name))
  fs.rmdirSync(p)
}

function removeAt(base, ...parts) {
  const p = safeFile(base, ...parts) || safeDir(base, ...parts)
  if (!p) return
  try { removeEntry(p) } catch { /* файл занят — останется до следующего запуска */ }
}

function pruneEmpty(dir) {
  let entries
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue
    const p = path.join(dir, entry.name)
    if (!entry.isDirectory() || !realDir(p)) continue
    pruneEmpty(p)
    try { if (!fs.readdirSync(p).length) fs.rmdirSync(p) } catch { /* ignore */ }
  }
}

function removeMarkedSnapshots(base, backupName) {
  const dir = safeDir(base, backupName)
  if (!dir) return
  let names
  try { names = fs.readdirSync(dir) } catch { return }
  for (const name of names) {
    if (!SNAPSHOT_FILE.test(name)) continue
    const file = safeFile(dir, name)
    if (!file) continue
    try {
      const marker = Buffer.from(`MangoInternal:${name}`)
      const fd = fs.openSync(file, 'r')
      try {
        const st = fs.fstatSync(fd)
        if (st.size < marker.length) continue
        const tail = Buffer.alloc(marker.length)
        fs.readSync(fd, tail, 0, marker.length, st.size - marker.length)
        if (tail.equals(marker)) removeEntry(file)
      } finally { fs.closeSync(fd) }
    } catch { /* ignore */ }
  }
}

function removeMatchingDirs(dir, pattern, remove) {
  if (!realDir(dir)) return
  let entries
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const entry of entries) {
    if (!entry.isDirectory() || !pattern.test(entry.name)) continue
    const p = path.join(dir, entry.name)
    if (!realDir(p)) continue
    try { remove(p) } catch { /* ignore */ }
  }
}

function cleanData(dataDir) {
  if (!realDir(dataDir)) return
  removeMarkedSnapshots(dataDir, 'restore-backups')
  removeMarkedSnapshots(dataDir, 'update-backups')
  const updates = safeDir(dataDir, 'update-backups')
  if (updates) removeMatchingDirs(updates, UPDATE_BACKUP_DIR, removeEntry)
  for (const name of DATA_DIRS) removeAt(dataDir, name)
  for (const name of APP_FILES) removeAt(dataDir, name)
}

function cleanRoot(root) {
  if (!realDir(root)) return
  const data = safeDir(root, 'data')
  if (data) cleanData(data)
  removeAt(root, 'runtime')
  const backups = safeDir(root, 'backups')
  if (backups) removeMatchingDirs(backups, PRE_ONBOARDING, removeEntry)
  removeMatchingDirs(root, new RegExp('^(?:' + OLD_ROOT_DIRS.map(prefix => prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')'), removeEntry)
  pruneEmpty(root)
  try { if (realDir(root) && !fs.readdirSync(root).length) fs.rmdirSync(root) } catch { /* ignore */ }
}

function cleanInstall(installDir) {
  if (!realDir(installDir)) return
  for (const name of INSTALL_RUNTIME_DIRS) removeAt(installDir, name)
  for (const name of INSTALL_RUNTIME_FILES) removeAt(installDir, name)
  pruneEmpty(installDir)
}

/**
 * Очистка при удалении приложения (только после явного подтверждения
 * «Также удалить данные профиля»). Обновление сюда не попадает.
 */
export function cleanupUninstall({ localBase, appData, temp, installDir } = {}) {
  const roots = []
  if (localBase) {
    const localRoot = safeDir(localBase, 'MangoMusic')
    if (localRoot) { cleanRoot(localRoot); roots.push(localRoot) }
    // Старый каталог WebView2 от Tauri-идентификатора приложения.
    if (safeDir(localBase, 'com.bkmz214.mangomusic')) removeAt(localBase, 'com.bkmz214.mangomusic')
  }
  if (appData) {
    const roamingRoot = safeDir(appData, 'MangoMusic')
    if (roamingRoot) { cleanRoot(roamingRoot); roots.push(roamingRoot) }
  }
  if (temp) {
    if (safeDir(temp, 'MangoMusic-webview')) removeAt(temp, 'MangoMusic-webview')
    removeMatchingDirs(temp, TEMP_UPDATER, removeEntry)
  }
  cleanInstall(installDir)
  return { ok: true, roots: roots.map(root => path.basename(root)) }
}
