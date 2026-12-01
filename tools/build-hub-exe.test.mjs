// Тесты сборки хаба в один exe. Проверяют не «exe собрался» (это делает
// `node tools/build-hub-exe.mjs`), а то, что бандл остаётся годным: один файл,
// импорты node только внешние, чужие main() не просыпаются.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { BANNER, bundle, seaConfig } from './build-hub-exe.mjs'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-sea-test-'))
let bundleFile = null

test('seaConfig: ESM-точка входа и отключённое предупреждение', () => {
  const cfg = seaConfig({ main: 'a.mjs', output: 'a.exe' })
  assert.equal(cfg.main, 'a.mjs')
  assert.equal(cfg.output, 'a.exe')
  assert.equal(cfg.mainFormat, 'module')
  assert.equal(cfg.disableExperimentalSEAWarning, true)
})

test('баннер гасит argv[1]: иначе main() чужого CLI-модуля запустится вместе с хабом', () => {
  assert.match(BANNER, /process\.argv\[1\]\s*=\s*""/)
})

test('бандл хаба собирается в один файл', async () => {
  bundleFile = await bundle({ tmp })
  assert.ok(fs.existsSync(bundleFile), 'бандл не появился')
  assert.ok(fs.statSync(bundleFile).size > 100_000, 'бандл подозрительно мал')
})

test('бандл не оставляет относительных импортов — всё внутри', () => {
  const src = fs.readFileSync(bundleFile, 'utf8')
  const rel = [...src.matchAll(/^\s*import\s[^'"]*from\s*['"](\.[^'"]*)['"]/gm)].map((m) => m[1])
  assert.deepEqual(rel, [], 'относительные импорты остались: ' + rel.join(', '))
  assert.doesNotMatch(src, /^import\s+\*\s+as\s+node_modules/m, 'попал node_modules')
})

test('бандл импортирует только node: и встроенные модули', () => {
  const src = fs.readFileSync(bundleFile, 'utf8')
  const mods = [...src.matchAll(/^\s*import\s[^'"]*from\s*['"]([^'"]+)['"]/gm)].map((m) => m[1])
  const bad = mods.filter((m) => !m.startsWith('node:'))
  assert.deepEqual(bad, [], 'внешние зависимости: ' + bad.join(', '))
})

test('конфиг проекта находит корень и в SEA, и в обычном node', async () => {
  const cfg = await import('./config.mjs')
  // В обычном запуске import.meta.url — файл tools/config.mjs, execPath — node.exe.
  assert.notEqual(path.resolve(cfg.ROOT), path.resolve(process.execPath))
  assert.equal(cfg.ROOT, path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'))
})

test.after(() => {
  fs.rmSync(tmp, { recursive: true, force: true })
})
