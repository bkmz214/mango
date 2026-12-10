// tools/build-release.mjs — собрать релиз и проверить его как после установки.
//
// Зачем. Релиз собирался руками по памяти: пропущенный ресурс всплывал уже у
// человека («библиотека пустая», «эмбеддер не поднялся»). Здесь один прогон:
// сверить 12 ресурсов из tauri.conf.json → собрать свои бинарники → собрать
// приложение → прогнать check-installed.
//
//   node tools/build-release.mjs             # всё
//   node tools/build-release.mjs --skip-ui   # без пересборки фронта и cargo
//   node tools/build-release.mjs --only-check
//
// Выход: web/src-tauri/target/release/bundle/nsis/*.exe

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)
const SKIP_UI = argv.includes('--skip-ui')
const ONLY_CHECK = argv.includes('--only-check')

function step(msg) {
  console.log('• ' + msg)
}

function fail(msg) {
  console.error('✖ ' + msg)
  process.exit(1)
}

function run(cmd, args, opts = {}) {
  // Без shell: npx/npm/cargo на Windows — это .cmd, их запускаем через cmd /c
  // явно, а не подстановкой shell для всех аргументов сразу.
  const isCmd = process.platform === 'win32' && /^(npm|npx)$/.test(cmd)
  const real = isCmd ? process.env.ComSpec || 'cmd.exe' : cmd
  const realArgs = isCmd ? ['/c', cmd, ...args] : args
  const r = spawnSync(real, realArgs, { cwd: ROOT, stdio: 'inherit', ...opts })
  if (r.status !== 0) fail(`${cmd} ${args.join(' ')} — код ${r.status}`)
}

/**
 * Ресурсы, которые установщик кладёт рядом с exe.
 *
 * Читаем сам tauri.conf.json, а не повторяем список здесь: разъехавшийся
 * список — ровно та ошибка, которую этот скрипт и должен ловить.
 */
function bundleResources() {
  const conf = JSON.parse(fs.readFileSync(path.join(ROOT, 'web', 'src-tauri', 'tauri.conf.json'), 'utf8'))
  const res = conf?.bundle?.resources
  if (!res) fail('в tauri.conf.json нет bundle.resources')
  return Object.keys(res)
}

function checkResources() {
  const missing = []
  const empty = []
  for (const rel of bundleResources()) {
    const p = path.resolve(ROOT, 'web', 'src-tauri', rel)
    if (!fs.existsSync(p)) {
      missing.push(rel)
      continue
    }
    // Пустая папка ресурса — тоже дыра: установщик положит ничего.
    if (fs.statSync(p).isDirectory() && fs.readdirSync(p).length === 0) empty.push(rel)
  }
  if (missing.length) {
    fail('в поставке нет:\n  ' + missing.join('\n  ') + '\n\nЧем добрать:\n' +
      '  bin/, embedder/models/  → node tools/fetch-runtime.mjs (+ get-model-weights.ps1)\n' +
      '  build/mango-hub.exe     → node tools/build-hub-exe.mjs\n' +
      '  build/embedder/…        → node tools/build-embedder-exe.mjs\n' +
      '  navidrome.exe           → node tools/fetch-navidrome.mjs')
  }
  if (empty.length) fail('пустые папки в поставке:\n  ' + empty.join('\n  '))
  step(`ресурсов на месте: ${bundleResources().length}`)
}

function main() {
  console.log('сборка релиза')

  checkResources()
  if (ONLY_CHECK) {
    run('node', ['tools/check-installed.mjs'])
    console.log('\n✓ раскладка в порядке')
    return
  }

  step('хаб в один exe')
  run('node', ['tools/build-hub-exe.mjs'])

  step('эмбеддер в один exe')
  run('node', ['tools/build-embedder-exe.mjs'])

  if (!SKIP_UI) {
    step('фронт')
    run('npm', ['run', 'build'], { cwd: path.join(ROOT, 'web') })

    step('приложение (cargo release, ~3 мин)')
    const env = { ...process.env }
    // cargo живёт в профиле Rust; без этого из чистой оболочки его не найти.
    const cargoHome = path.join(process.env.USERPROFILE || '', '.cargo', 'bin')
    if (fs.existsSync(cargoHome)) env.PATH = cargoHome + path.delimiter + env.PATH
    run('cargo', ['build', '--release'], { cwd: path.join(ROOT, 'web', 'src-tauri'), env })

    const built = path.join(ROOT, 'web', 'src-tauri', 'target', 'release', 'mango-music.exe')
    if (!fs.existsSync(built)) fail('cargo не собрал mango-music.exe')
    fs.copyFileSync(built, path.join(ROOT, 'MangoMusic.exe'))
    step('MangoMusic.exe обновлён')
  } else {
    step('фронт и приложение пропущены (--skip-ui)')
  }

  step('проверка «как после установки»')
  run('node', ['tools/check-installed.mjs'])

  // Установщик — отдельный шаг: он долгий и нужен не всегда.
  if (!argv.includes('--no-installer')) {
    step('установщик NSIS (это долго)')
    const env = { ...process.env }
    const cargoHome = path.join(process.env.USERPROFILE || '', '.cargo', 'bin')
    if (fs.existsSync(cargoHome)) env.PATH = cargoHome + path.delimiter + env.PATH
    run('npx', ['tauri', 'build'], { cwd: path.join(ROOT, 'web'), env })
    const nsis = path.join(ROOT, 'web', 'src-tauri', 'target', 'release', 'bundle', 'nsis')
    const made = fs.existsSync(nsis) ? fs.readdirSync(nsis).filter((f) => f.endsWith('.exe')) : []
    if (!made.length) fail('tauri build не создал установщик в ' + nsis)
    step('установщик: ' + made.join(', '))
  }

  console.log('\n✓ релиз собран и проверен')
  console.log('  отдать: MangoMusic.exe + установщик из web/src-tauri/target/release/bundle/nsis/')
  console.log('  подробности: docs/BUILD-AND-SHIP.md')
}

main()
