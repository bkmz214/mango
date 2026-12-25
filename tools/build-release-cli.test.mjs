import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const src = fs.readFileSync(path.join(root, 'tools/build-release.mjs'), 'utf8')

test('build-release запускает Tauri build через process.execPath и локальный tauri.js без npx', () => {
  assert.ok(!src.includes("run('npx'") && !src.includes('run("npx"'), 'нельзя вызывать npx (на Windows это .cmd, в части окружений он сломан)')
  assert.match(src, /run\(\s*process\.execPath,\s*\[[^\]]*tauriCli/, 'Tauri должен запускаться текущим node через process.execPath')
  assert.match(src, /['"]@tauri-apps['"]\s*,\s*['"]cli['"]\s*,\s*['"]tauri\.js['"]/, 'путь к локальному web/node_modules/@tauri-apps/cli/tauri.js')
  const cliPath = path.join(root, 'web', 'node_modules', '@tauri-apps', 'cli', 'tauri.js')
  assert.ok(fs.existsSync(cliPath), 'локальный tauri.js обязан существовать')
  assert.match(src, /cwd:\s*path\.join\(ROOT,\s*['"]web['"]\)/, 'cwd остаётся web')
  assert.match(src, /env:\s*buildEnv\(\)/, 'env и PATH с cargo сохраняются')
  assert.match(src, /NO_INSTALLER\s*\?\s*\[['"]--no-bundle['"]\]/, 'флаг --no-bundle при --no-installer сохраняется')
  assert.doesNotMatch(src, /embedder\/models\//, 'модели ONNX не должны попадать в сборку установщика')
})
