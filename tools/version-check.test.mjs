import test from 'node:test'
import assert from 'node:assert/strict'
import { assertProjectVersion, cargoVersion, projectVersions } from './version-check.mjs'

test('all project manifests use one version', () => {
  const versions = projectVersions()
  assert.equal(assertProjectVersion(versions), versions.package)
  assert.equal(new Set(Object.values(versions)).size, 1)
})

test('cargoVersion reads only the package version', () => {
  assert.equal(cargoVersion('[package]\nname = "mango-music"\nversion = "2.0.48"\n\n[dependencies]\nfoo = "1.0"'), '2.0.48')
})

test('mismatched manifests stop the build', () => {
  assert.throws(() => assertProjectVersion({ package: '2.0.48', tauri: '2.0.51', cargo: '2.0.48' }), /версии проекта расходятся/)
})
