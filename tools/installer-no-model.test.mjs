import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const tauriDir = path.join(root, 'web', 'src-tauri')
const conf = JSON.parse(fs.readFileSync(path.join(tauriDir, 'tauri.conf.json'), 'utf8'))
const buildRelease = fs.readFileSync(path.join(root, 'tools/build-release.mjs'), 'utf8')
const libRs = fs.readFileSync(path.join(tauriDir, 'src/lib.rs'), 'utf8')
const appTsx = fs.readFileSync(path.join(root, 'web/src/mango/App2.tsx'), 'utf8')
const serviceProblemTs = fs.readFileSync(path.join(root, 'web/src/mango/serviceProblem.ts'), 'utf8')
test('ONNX model is not bundled into installer resources, embedder binary stays', () => {
  const entries = Object.entries(conf.bundle.resources)
  assert.deepEqual(entries.filter(([k, v]) => String(k).includes('models') || String(v).includes('models')), [])
  assert.ok(entries.some(([, v]) => v === 'embedder/'))
})

test('installer freshness and resource hints no longer depend on model weights', () => {
  const fn = buildRelease.slice(
    buildRelease.indexOf('function installerFreshness()'),
    buildRelease.indexOf('function main()'),
  )
  assert.doesNotMatch(fn, /audio\.onnx/)
  assert.doesNotMatch(buildRelease, /embedder\/models\//)
})

test('embedder startup prepares persistent model via ensure with download status', () => {
  const fn = libRs.slice(libRs.indexOf('fn ensure_embedder()'), libRs.indexOf('// Только побайтовое'))
  assert.match(fn, /model_store::ensure\(/)
  assert.doesNotMatch(fn, /model_store::prepare\(/)
  assert.match(fn, /"downloading"/)
  assert.ok(appTsx.includes("from './serviceProblem'") && appTsx.includes('describeServiceProblem(sv)'), 'App2.tsx должен показывать статус через serviceProblem.ts')
  assert.match(serviceProblemTs, /downloading/)
})

test('embedder model manual retry is wired without app restart', () => {
  assert.match(libRs, /#\[tauri::command\][\s\S]{0,80}fn retry_embedder_model\(/)
  const handler = libRs.slice(libRs.indexOf('generate_handler!['), libRs.indexOf('generate_handler![') + 700)
  assert.ok(handler.includes('retry_embedder_model'), 'команда повтора должна быть зарегистрирована в Tauri')
  assert.ok(appTsx.includes('retry_embedder_model'), 'баннер должен вызывать команду повтора')
})
