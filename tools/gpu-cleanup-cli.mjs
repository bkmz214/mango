import { isSea } from 'node:sea'
import fs from 'node:fs'
import path from 'node:path'
import { gpuCleanup } from './gpu-cleanup.mjs'

// Run before loading the profile. NSIS must never clean its current working directory.
const command = process.argv[2]
if (isSea() && (command === '--gpu-cleanup-size' || command === '--gpu-cleanup-remove')) {
  try {
    const root = path.dirname(process.execPath)
    const remove = command === '--gpu-cleanup-remove'
    const {gpuMb,weightsMb} = gpuCleanup(root,{remove,weights:true,legacyModels:true,localBase:process.env.LOCALAPPDATA ?? process.env.APPDATA})
    if (!remove) fs.writeSync(1,String(gpuMb+weightsMb))
    process.exit(0)
  } catch { process.exit(1) }
}
