import fs from 'node:fs'
import path from 'node:path'
import { HF_MODEL } from './py-bootstrap.mjs'

export function checkCuda(stdout) {
  const detail = String(stdout || '').trim()
  if (!/\sTrue$/.test(detail)) throw Error('CUDA недоступна. Проверьте драйвер NVIDIA и версию PyTorch.')
  return detail
}

// Only Mango-owned paths. Validate ancestors and descendants before the first removal.
export function gpuCleanup(root, { remove = false, weights = false, localBase, legacyModels = false } = {}) {
  const targets = []
  const weightFiles = []
  const weightDirs = []
  let model = 0
  function size(file) {
    const st = fs.lstatSync(file)
    if (st.isFile()) return st.nlink === 1 ? st.size : 0
    if (!st.isDirectory()) throw Error('Очистка отменена: ссылка или особый файл')
    return fs.readdirSync(file).reduce((sum,name)=>sum + size(path.join(file,name)),0)
  }
  function optionalDir(base, ...parts) {
    let dir = base
    for (const part of parts) {
      dir = path.join(dir,part)
      const st = fs.lstatSync(dir,{throwIfNoEntry:false})
      if (!st) return null
      if (!st.isDirectory() || st.isSymbolicLink()) throw Error('Очистка отменена: перенаправленная папка')
    }
    return dir
  }
  function removableDir(base, ...parts) {
    const dir = optionalDir(base, ...parts)
    if (dir) targets.push(dir)
    return dir
  }
  function measure(dir) {
    return dir ? size(dir) : 0
  }
  function collectWeights(dir) {
    weightDirs.push(dir)
    for (const name of ['audio.onnx','audio.onnx.data','.verified-v1']) {
      const file = path.join(dir,name)
      const st = fs.lstatSync(file,{throwIfNoEntry:false})
      if (!st) continue
      if (!st.isFile() || st.nlink !== 1) throw Error('Очистка отменена: ссылка или особый файл')
      weightFiles.push(file)
      model += st.size
    }
  }
  let gpu = measure(removableDir(root,'embedder','.venv-gpu')) + measure(removableDir(root,'embedder','.venv-gpu.tmp'))
  model += measure((!remove || weights) ? removableDir(root,'.hf','hub','models--'+HF_MODEL.replace('/','--')) : null)
  const dataRoot = localBase && path.isAbsolute(localBase) ? optionalDir(localBase, 'MangoMusic', 'data') : null
  if (dataRoot) {
    // Старый персистентный корень GPU-компонентов: data/gpu (см. gpu_root_candidates в Rust).
    const gpuRoot = optionalDir(dataRoot, 'gpu')
    if (gpuRoot) {
      gpu += measure(removableDir(gpuRoot,'embedder','.venv-gpu')) + measure(removableDir(gpuRoot,'embedder','.venv-gpu.tmp'))
      if (!remove || weights) model += measure(removableDir(gpuRoot,'.hf','hub','models--'+HF_MODEL.replace('/','--')))
    }
    if (weights) {
      const onnxDir = optionalDir(dataRoot, 'models', 'onnx-v1')
      if (onnxDir) collectWeights(onnxDir)
    }
  }
  // Старая копия ONNX в папке установки. Её использует только миграция при
  // первом запуске; после переезда модели в data она может лежать там годами.
  if (legacyModels && weights) {
    const legacyDir = optionalDir(root, 'embedder', 'models')
    if (legacyDir) collectWeights(legacyDir)
  }
  if (remove) for (const dir of targets) fs.rmSync(dir,{recursive:true})
  if (remove) for (const file of weightFiles) fs.unlinkSync(file)
  if (remove) for (const dir of weightDirs) {
    for (const d of [dir, path.dirname(dir)]) {
      try { if (!fs.readdirSync(d).length) fs.rmdirSync(d) } catch { /* уже удалена или не пуста */ }
    }
  }
  return { gpuMb: Math.ceil(gpu/1048576), weightsMb: Math.ceil(model/1048576) }
}
