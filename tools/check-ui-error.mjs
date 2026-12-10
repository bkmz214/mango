// tools/check-ui-error.mjs — экран ошибки действительно рисуется?
//
// Зачем. Белый экран — самый непонятный отказ: окно открылось, внутри пусто,
// в логе Rust ничего. ErrorBoundary (web/src/ErrorBoundary.tsx) это лечит, но
// проверить его в браузере дорого: Tauri-webview, порты, окно. Здесь проще —
// tsc компилирует компонент, renderToStaticMarkup рисует его в строку.
//
//   node tools/check-ui-error.mjs
//
// Проверяет два состояния: без ошибки рендерятся дети, с ошибкой — заголовок,
// текст ошибки, путь к логу и кнопка перезапуска.

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const WEB = path.join(ROOT, 'web')
const TMP = path.join(WEB, '.ui-error-tmp')

function fail(msg) {
  console.error('✖ ' + msg)
  process.exit(1)
}

if (!fs.existsSync(path.join(WEB, 'node_modules', 'react-dom'))) {
  fail('нет web/node_modules — выполни npm i в web/')
}

fs.rmSync(TMP, { recursive: true, force: true })
// tsc запускаем самим node: без npx и без shell — на Windows это ещё и
// избавляет от предупреждения про неэкранированные аргументы.
const tsc = path.join(WEB, 'node_modules', 'typescript', 'bin', 'tsc')
if (!fs.existsSync(tsc)) fail('нет typescript в web/node_modules — выполни npm i в web/')
try {
  execFileSync(
    process.execPath,
    [
      tsc, path.join(WEB, 'src', 'ErrorBoundary.tsx'),
      '--ignoreConfig', '--jsx', 'react-jsx', '--module', 'esnext',
      '--target', 'es2022', '--moduleResolution', 'bundler',
      '--outDir', TMP, '--skipLibCheck',
    ],
    { cwd: WEB, stdio: 'pipe' },
  )
} catch (e) {
  fail('tsc не собрал ErrorBoundary: ' + String(e.stdout || e.message).slice(0, 400))
}

const modPath = path.join(TMP, 'ErrorBoundary.js')
if (!fs.existsSync(modPath)) fail('tsc не создал ' + modPath)

const { renderToStaticMarkup } = await import(pathToFileURL(path.join(WEB, 'node_modules', 'react-dom', 'server.js')).href)
const { ErrorBoundary } = await import(pathToFileURL(modPath).href)

// render() — обычный метод класса: вызываем с нужным state, без браузера.
const render = (state) =>
  renderToStaticMarkup(ErrorBoundary.prototype.render.call({ state, props: { children: 'живой интерфейс' } }))

const healthy = render({ error: null })
if (!healthy.includes('живой интерфейс')) fail('без ошибки компонент не отрисовал детей')

const broken = render({ error: new Error('boom: проверка') })
const expected = ['Что-то сломалось', 'boom: проверка', 'Перезапустить', 'MangoMusic']
for (const needle of expected) {
  if (!broken.includes(needle)) fail('в экране ошибки нет «' + needle + '»')
}

fs.rmSync(TMP, { recursive: true, force: true })
console.log('✓ экран ошибки рисуется: заголовок, текст, путь к логу, кнопка')
