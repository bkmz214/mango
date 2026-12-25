import { createHash, randomUUID } from 'node:crypto'
import { closeSync, fsyncSync, lstatSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const files = ['listen.json', 'history.json', 'searches.json', 'dislikes.json', 'catalog-playlists.json']
const journalName = '.mango-profile-restore-v1.json'
const receiptName = '.mango-profile-committed-v1'
const limit = 32 * 1024 * 1024
const digest = data => data === null ? null : createHash('sha256').update(data).digest('hex')

function read(path, max = limit) {
  let stat
  try { stat = lstatSync(path) } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > max) throw new Error('Небезопасный файл профиля')
  return readFileSync(path)
}

function replace(path, bytes) {
  const temp = `${path}.${randomUUID()}.tmp`
  const fd = openSync(temp, 'wx', 0o600)
  try {
    try {
      writeFileSync(fd, bytes)
      fsyncSync(fd)
    } finally { closeSync(fd) }
    renameSync(temp, path)
  } catch (error) {
    unlinkSync(temp)
    throw error
  }
}

function load(dir) {
  if (!lstatSync(dir).isDirectory()) throw new Error('Недопустимый каталог профиля')
  const bytes = read(join(dir, journalName), 2 * limit)
  if (!bytes) return null
  const { id, records } = JSON.parse(bytes.toString('utf8'))
  if (typeof id !== 'string' || !Array.isArray(records) || records.length !== files.length) {
    throw new Error('Повреждён журнал восстановления')
  }
  const entries = files.map((name, index) => {
    const { original, before, after } = records[index]
    const previous = original === null ? null : Buffer.from(original, 'base64')
    const path = join(dir, name)
    const current = digest(read(path))
    if (digest(previous) !== before || !/^[a-f0-9]{64}$/.test(after) || (current !== before && current !== after)) {
      throw new Error('Профиль изменён вне восстановления. Нужна проверка копии.')
    }
    return { path, previous, current, after, before }
  })
  return { id, entries }
}

// Caller owns the Hub write barrier until commit or rollback. Only fixed filenames
// are touched; no path in the archived profile or journal is ever used as a target.
export function beginHubRestore(dir, playlistFile, profile, onReplaced) {
  if (resolve(playlistFile) !== resolve(dir, 'catalog-playlists.json') || load(dir)) {
    throw new Error('Восстановление недоступно для текущего каталога')
  }
  const values = [{ v: 2, events: profile.events }, profile.history, profile.searches,
    profile.dislikes, { playlists: profile.playlists }]
  const next = values.map(value => Buffer.from(JSON.stringify(value)))
  if (next.some(bytes => bytes.length > limit)) throw new Error('Превышен размер раздела профиля')
  const id = randomUUID()
  const records = files.map((name, index) => {
    const data = read(join(dir, name))
    return { original: data?.toString('base64') ?? null, before: digest(data), after: digest(next[index]) }
  })
  const journal = Buffer.from(JSON.stringify({ id, records }))
  if (journal.length > 2 * limit) throw new Error('Слишком большой журнал восстановления')
  replace(join(dir, journalName), journal)
  try {
    files.forEach((name, index) => {
      replace(join(dir, name), next[index])
      onReplaced?.(name)
    })
    return id
  } catch (error) {
    recoverHubRestore(dir)
    throw error
  }
}

function committedId(dir) {
  const receipt = read(join(dir, receiptName), 36)
  if (!receipt) return null
  const id = receipt.toString('utf8')
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id)) {
    throw new Error('Повреждено подтверждение восстановления')
  }
  return id
}

export function hubRestoreDecision(dir, id) {
  if (!id || typeof id !== 'string') throw new Error('Нет номера восстановления')
  if (committedId(dir) === id) return 'committed'
  return load(dir)?.id === id ? 'pending' : 'rollback'
}

export function recoverHubRestore(dir) {
  // A clean first launch may precede creation of the data directory.
  try { lstatSync(dir) } catch (error) {
    if (error.code === 'ENOENT') return false
    throw error
  }
  const journal = load(dir)
  if (!journal) return false
  if (committedId(dir) === journal.id) {
    // The process stopped between recording the decision and clearing the undo log.
    if (journal.entries.some(row => row.current !== row.after)) throw new Error('Неполная замена профиля')
    unlinkSync(join(dir, journalName))
    return false
  }
  for (const { path, previous, before, current } of journal.entries) {
    if (before === current) continue
    if (previous === null) unlinkSync(path)
    else replace(path, previous)
  }
  unlinkSync(join(dir, journalName))
  return true
}

export function finishHubRestore(dir, id) {
  const journal = load(dir)
  if (!journal || journal.id !== id || journal.entries.some(row => row.current !== row.after)) {
    throw new Error('Не удалось подтвердить замену профиля')
  }
  // The receipt is the commit point. Keep only the last ID, never profile data.
  replace(join(dir, receiptName), Buffer.from(id))
  unlinkSync(join(dir, journalName))
}
