import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const tauri = fileURLToPath(new URL('../web/src-tauri/', import.meta.url))
const hooks = fs.readFileSync(path.join(tauri, 'installer-hooks.nsh'), 'utf8')
const modelStore = fs.readFileSync(path.join(tauri, 'src/model_store.rs'), 'utf8')

test('manual NSIS upgrade cleanup preserves persistent ONNX model', () => {
  assert.match(modelStore, /data\.join\("models\/onnx-v1"\)/)
  assert.match(hooks, /\$UpdateMode <> 1/)
  assert.match(hooks, /\$EXEDIR != \$INSTDIR/)
  assert.doesNotMatch(hooks, /RMDir\s+\/r\s+"\$LOCALAPPDATA\\MangoMusic"/i)
  assert.doesNotMatch(hooks, /MangoRemoveFile\s+"(?:models|onnx-v1)(?:\\|\/)/i)
})
