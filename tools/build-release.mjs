// tools/build-release.mjs — собрать релиз и проверить его как после установки.
//
// Зачем. Релиз собирался руками по памяти: пропущенный ресурс всплывал уже у
// человека («библиотека пустая», «эмбеддер не поднялся»). Здесь один прогон:
// сверить ресурсы из tauri.conf.json → собрать свои бинарники → собрать
// приложение → прогнать check-installed.
//
//   node tools/build-release.mjs             # всё, включая установщик
//   node tools/build-release.mjs --no-installer  # приложение без NSIS (быстро)
//   node tools/build-release.mjs --only-check    # только проверка раскладки
//
// Выход: MangoMusic.exe + web/src-tauri/target/release/bundle/nsis/*.exe
//
// Про двойную сборку. Раньше скрипт звал `cargo build --release`, а следом
// `npx tauri build`, который собирает с ДРУГИМ набором фич
// (`--features tauri/custom-protocol`). Разные фичи = полная перекомпиляция
// крейта: лишние ~4 минуты на каждом прогоне. Теперь cargo собирает только
// tauri, а мы забираем готовый exe.

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)
const ONLY_CHECK = argv.includes('--only-check')
const NO_INSTALLER = argv.includes('--no-installer')

function step(msg) {
  console.log('• ' + msg)
}

function fail(msg) {
  console.error('✖ ' + msg)
  process.exit(1)
}

/** PATH с cargo: из чистой оболочки его иначе не найти. */
function buildEnv() {
  const env = { ...process.env }
  // На Windows ключ в process.env — «Path»: у разложенного объекта env.PATH был undefined,
  // и новый ключ «PATH» перекрывал «Path» значением «.cargo\bin;undefined» (npm пропадал из PATH).
  const pathKey = Object.keys(env).find((k) => k.toLowerCase() === 'path') || 'Path'
  const cargoHome = path.join(process.env.USERPROFILE || '', '.cargo', 'bin')
  if (fs.existsSync(cargoHome)) env[pathKey] = cargoHome + path.delimiter + (env[pathKey] || '')
  return env
}

function run(cmd, args, opts = {}) {
  // Без shell: npx/npm на Windows — это .cmd, их запускаем через cmd /c явно,
  // а не подстановкой shell для всех аргументов сразу.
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
      '  bin/                  → node tools/fetch-runtime.mjs\n' +
      '  build/mango-hub.exe     → node tools/build-hub-exe.mjs\n' +
      '  build/embedder/…        → node tools/build-embedder-exe.mjs\n' +
      '  navidrome.exe           → node tools/fetch-navidrome.mjs')
  }
  if (empty.length) fail('пустые папки в поставке:\n  ' + empty.join('\n  '))
  step(`ресурсов на месте: ${bundleResources().length}`)
}

/**
 * Свежий ли установщик: то, что он упаковывает, не должно быть новее его.
 *
 * Сравнивать с mango-music.exe нельзя: tauri переписывает его метку времени
 * уже после makensis (замер: установщик на 51 мс «старше» приложения — это шум
 * файловой системы, а не устаревший установщик). Смотрим на ресурсы, которые
 * реально уезжают внутрь: пересобрал хаб — установщик устарел.
 */
function installerFreshness() {
  const nsis = path.join(ROOT, 'web', 'src-tauri', 'target', 'release', 'bundle', 'nsis')
  if (!fs.existsSync(nsis)) return null
  const made = fs.readdirSync(nsis).filter((x) => x.endsWith('.exe'))
  if (!made.length) return null
  const setup = path.join(nsis, made[0])
  const setupAt = fs.statSync(setup).mtimeMs

  const packed = [
    path.join(ROOT, 'build', 'mango-hub.exe'),
    path.join(ROOT, 'build', 'embedder', 'mango-embedder', 'mango-embedder.exe'),
    path.join(ROOT, 'bin', 'ffmpeg.exe'),
    ROOT, // корень: сюда копируется MangoMusic.exe
  ]
  let newest = 0
  let what = ''
  for (const p of packed) {
    if (!fs.existsSync(p)) continue
    const at = fs.statSync(p).isDirectory() ? 0 : fs.statSync(p).mtimeMs
    if (at > newest) {
      newest = at
      what = path.relative(ROOT, p)
    }
  }
  // Допуск 5 с: шум файловой системы не должен валить сборку.
  return { file: made[0], fresh: setupAt >= newest - 5000, newer: newest > setupAt + 5000 ? what : '' }
}

function main() {
  console.log('сборка релиза')

  // Один релиз обязан иметь одну версию во всех манифестах. Иначе можно
  // собрать EXE одной версии из фронтенда другой версии и заметить это уже
  // после установки.
  step('проверка версии проекта')
  run('node', ['tools/version-check.mjs'])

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

  // Приложение собирает tauri: он же запускает `npm run build` (beforeBuildCommand)
  // и сам добавляет нужные фичи cargo. Отдельный `cargo build` здесь — лишняя
  // полная перекомпиляция, поэтому его нет.
  step('приложение и установщик (tauri build, это долго)')
  // Вызываем локальный CLI Tauri напрямую через текущий node: на Windows npx — .cmd,
  // а в части окружений npx вообще сломан; фичи и beforeBuildCommand у tauri build те же.
  const tauriCli = path.join(ROOT, 'web', 'node_modules', '@tauri-apps', 'cli', 'tauri.js')
  run(process.execPath, [tauriCli, 'build', ...(NO_INSTALLER ? ['--no-bundle'] : [])], {
    cwd: path.join(ROOT, 'web'),
    env: buildEnv(),
  })

  const built = path.join(ROOT, 'web', 'src-tauri', 'target', 'release', 'mango-music.exe')
  if (!fs.existsSync(built)) fail('tauri не собрал mango-music.exe')
  fs.copyFileSync(built, path.join(ROOT, 'MangoMusic.exe'))
  step('MangoMusic.exe обновлён')

  if (!NO_INSTALLER) {
    const nsis = path.join(ROOT, 'web', 'src-tauri', 'target', 'release', 'bundle', 'nsis')
    const made = fs.existsSync(nsis) ? fs.readdirSync(nsis).filter((f) => f.endsWith('.exe')) : []
    if (!made.length) fail('tauri build не создал установщик в ' + nsis)
    step('установщик: ' + made.join(', '))
  } else {
    step('установщик пропущен (--no-installer)')
  }

  step('проверка «как после установки»')
  run('node', ['tools/check-installed.mjs'])

  const fresh = installerFreshness()
  if (fresh && !fresh.fresh) {
    // Старый установщик рядом со свежими ресурсами — ловушка «отдал не то».
    fail(`установщик ${fresh.file} старше ${fresh.newer} — пересобери без --no-installer`)
  }

  console.log('\n✓ релиз собран и проверен')
  console.log('  отдать: MangoMusic.exe + установщик из web/src-tauri/target/release/bundle/nsis/')
  console.log('  подробности: docs/BUILD-AND-SHIP.md')
}

main()
