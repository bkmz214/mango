import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export function cargoVersion(text) {
  const match = text.match(/^version\s*=\s*"([^"]+)"/m)
  if (!match) throw new Error('version не найдена в Cargo.toml')
  return match[1]
}

export function projectVersions(root = ROOT) {
  const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'web', 'package.json'), 'utf8'))
  const tauriJson = JSON.parse(fs.readFileSync(path.join(root, 'web', 'src-tauri', 'tauri.conf.json'), 'utf8'))
  const cargo = cargoVersion(fs.readFileSync(path.join(root, 'web', 'src-tauri', 'Cargo.toml'), 'utf8'))
  return { package: packageJson.version, tauri: tauriJson.version, cargo }
}

export function assertProjectVersion(versions) {
  const values = Object.values(versions)
  if (!values.length || values.some(value => typeof value !== 'string' || !/^\d+\.\d+\.\d+$/.test(value))) {
    throw new Error(`некорректная версия проекта: ${JSON.stringify(versions)}`)
  }
  if (new Set(values).size !== 1) {
    throw new Error(`версии проекта расходятся: ${Object.entries(versions).map(([name, value]) => `${name}=${value}`).join(', ')}`)
  }
  return values[0]
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const versions = projectVersions()
  console.log(`Mango Music version ${assertProjectVersion(versions)}`)
}
