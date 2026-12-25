import fs from 'node:fs'
import path from 'node:path'
import { HF_MODEL } from './py-bootstrap.mjs'

export function checkCuda(stdout) {
  const detail = String(stdout || '').trim()
  if (!/\sTrue$/.test(detail)) throw Error('CUDA недоступна. Проверьте драйвер NVIDIA и версию PyTorch.')
  return detail
}

// Only Mango-owned paths. Validate ancestors and descendants before the first removal.
export function gpuCleanup(root, { remove = false, weights = false } = {}) {
  const targets = []
  function size(file) {
    const st = fs.lstatSync(file)
    if (st.isFile()) return st.nlink === 1 ? st.size : 0
    if (!st.isDirectory()) throw Error('Очистка отменена: ссылка или особый файл')
    return fs.readdirSync(file).reduce((sum,name)=>sum + size(path.join(file,name)),0)
  }
  function inspect(...parts) {
    let dir = root
    for (const part of parts) {
      dir = path.join(dir,part)
      const st = fs.lstatSync(dir,{throwIfNoEntry:false})
      if (!st) return 0
      if (!st.isDirectory()) throw Error('Очистка отменена: перенаправленная папка')
    }
    targets.push(dir)
    return size(dir)
  }
  const gpu = inspect('embedder','.venv-gpu') + inspect('embedder','.venv-gpu.tmp')
  const model = !remove || weights ? inspect('.hf','hub','models--'+HF_MODEL.replace('/','--')) : 0
  if (remove) for (const dir of targets) fs.rmSync(dir,{recursive:true})
  return { gpuMb: Math.ceil(gpu/1048576), weightsMb: Math.ceil(model/1048576) }
}
