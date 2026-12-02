// Тесты сборки эмбеддера в exe. Саму сборку (30 с и 104 МБ) делает
// `node tools/build-embedder-exe.mjs`; здесь проверяется то, что легко
// сломать незаметно: торч не должен попасть в бандл, а точка входа — быть.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { COLLECT, EXCLUDES, EMBEDDER, pyinstallerArgs } from './build-embedder-exe.mjs'

test('в бандл не едет torch и всё, что его тянет', () => {
  for (const mod of ['torch', 'torchaudio', 'torchvision', 'muq', 'transformers', 'onnxruntime_gpu']) {
    assert.ok(EXCLUDES.includes(mod), `нет исключения ${mod}`)
  }
})

test('onnxruntime собирается целиком: DLL не находятся статически', () => {
  assert.ok(COLLECT.includes('onnxruntime'))
  const args = pyinstallerArgs()
  assert.ok(args.includes('--collect-all'), 'нет --collect-all')
  const i = args.indexOf('--collect-all')
  assert.equal(args[i + 1], 'onnxruntime')
})

test('каждое исключение доходит до PyInstaller', () => {
  const args = pyinstallerArgs()
  const pairs = args.reduce((acc, a, i) => (a === '--exclude-module' ? [...acc, args[i + 1]] : acc), [])
  assert.deepEqual(pairs, EXCLUDES)
})

test('точка входа — main.py, а не server.py: server.py сам сервер не поднимает', () => {
  const args = pyinstallerArgs()
  const entry = args[args.length - 1]
  assert.equal(path.basename(entry), 'main.py')
  assert.ok(fs.existsSync(entry), 'нет embedder/main.py')
})

test('main.py умеет поднимать сервис и читает порт из окружения', () => {
  const src = fs.readFileSync(path.join(EMBEDDER, 'main.py'), 'utf8')
  assert.match(src, /uvicorn\.run/)
  assert.match(src, /EMBEDDER_PORT/)
  assert.match(src, /from server import app/)
})

test('по умолчанию onedir: onefile распаковывается в %TEMP% на каждом старте', () => {
  const args = pyinstallerArgs()
  assert.ok(args.includes('--onedir'))
  assert.ok(!args.includes('--onefile'))
  assert.ok(pyinstallerArgs({ onefile: true }).includes('--onefile'))
})

test('server.py в собранном виде не ищет пути рядом с __file__', () => {
  const src = fs.readFileSync(path.join(EMBEDDER, 'server.py'), 'utf8')
  assert.match(src, /getattr\(sys, "frozen", False\)/, 'нет определения FROZEN')
  assert.match(src, /def model_path\(\)/, 'нет model_path()')
  // torch в бандле может появиться кнопкой в настройках: FROZEN его не игнорирует,
  // но и .venv-gpu ищет рядом с exe, а не рядом с __file__ внутри _internal.
  assert.match(src, /if FROZEN:[\s\S]{0,400}GPU_DIR_ACTIVE/)
  assert.match(src, /def gpu_dir\(/)
})
