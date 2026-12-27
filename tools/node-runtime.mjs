// Поиск node.exe для yt-dlp, когда хаб собран в mango-hub.exe (SEA):
// в SEA process.execPath указывает на mango-hub.exe, и старая проверка
// /node(\.exe)?$/.test(process.execPath) оставляла yt-dlp вообще без JS-рантайма.
import fs from 'node:fs'
import path from 'node:path'

export function resolveNodeExe({ execPath = process.execPath, env = process.env, platform = process.platform, exists = fs.existsSync } = {}) {
  const isWin = platform === 'win32'
  const name = isWin ? 'node.exe' : 'node'
  const candidates = []
  if (env.YT_NODE_BIN) candidates.push(env.YT_NODE_BIN)
  if (env.MANGO_NODE_BIN) candidates.push(env.MANGO_NODE_BIN)
  const cur = String(execPath || '')
  if (cur && new RegExp('^node(\\.exe)?$', 'i').test(path.basename(cur))) return cur
  if (cur) candidates.push(path.join(path.dirname(cur), name))
  for (const dir of String(env.PATH || '').split(path.delimiter)) {
    if (dir) candidates.push(path.join(dir.replace(/^"|"$/g, ''), name))
  }
  if (isWin) {
    if (env.ProgramFiles) candidates.push(path.join(env.ProgramFiles, 'nodejs', 'node.exe'))
    candidates.push('C:\\Program Files\\nodejs\\node.exe')
  }
  for (const c of candidates) {
    try { if (c && exists(c)) return c } catch { /* путь недоступен */ }
  }
  return ''
}

export function nodeJsRuntimeArgs(exe = resolveNodeExe()) {
  return exe ? ['--js-runtimes', 'node:' + exe] : []
}
