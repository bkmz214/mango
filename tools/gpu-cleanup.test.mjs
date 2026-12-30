import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { gpuCleanup, checkCuda } from './gpu-cleanup.mjs'

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mango-gpu-'))
  t.after(() => fs.rmSync(root, {recursive:true, force:true}))
  const gpu = path.join(root, 'embedder', '.venv-gpu')
  const weights = path.join(root, '.hf', 'hub', 'models--OpenMuQ--MuQ-MuLan-large')
  for (const [dir, mb] of [[gpu,2],[gpu+'.tmp',1],[weights,4],[path.join(root,'.hf','hub','other'),1],[path.join(root,'data'),1]]) {
    fs.mkdirSync(dir,{recursive:true}); fs.writeFileSync(path.join(dir,'sample'),Buffer.alloc(mb*1048576))
  }
  return {root,gpu,weights}
}
test('preview is read-only, weights survive unless requested, repeated cleanup is safe', t=>{
  const {root,gpu,weights}=fixture(t)
  assert.deepEqual(gpuCleanup(root),{gpuMb:3,weightsMb:4})
  assert.ok(fs.existsSync(gpu))
  gpuCleanup(root,{remove:true})
  assert.ok(fs.existsSync(weights)); assert.ok(!fs.existsSync(gpu+'.tmp'))
  assert.deepEqual(gpuCleanup(root,{remove:true,weights:true}),{gpuMb:0,weightsMb:4})
  assert.deepEqual(gpuCleanup(root),{gpuMb:0,weightsMb:0})
  for(const f of ['.hf/hub/other/sample','data/sample'])assert.ok(fs.existsSync(path.join(root,f)))
})
test('reject nested junction before deleting anything', t=>{
  const {root,gpu,weights}=fixture(t)
  fs.symlinkSync(path.join(root,'data'),path.join(weights,'redirect'),'junction')
  assert.throws(()=>gpuCleanup(root,{remove:true,weights:true}))
  assert.ok(fs.existsSync(gpu)); assert.ok(fs.existsSync(path.join(root,'data','sample')))
})
test('uninstall preview counts ONNX weights and cleanup preserves neighboring data', t=>{
  const {root}=fixture(t)
  const data=path.join(root,'MangoMusic','data')
  const dir=path.join(data,'models','onnx-v1')
  fs.mkdirSync(dir,{recursive:true})
  for(const name of ['audio.onnx','audio.onnx.data','keep.txt']) fs.writeFileSync(path.join(dir,name),'fixture')
  fs.writeFileSync(path.join(data,'catalog-playlists.json'),'[]')
  assert.deepEqual(gpuCleanup(root,{weights:true,localBase:root}),{gpuMb:3,weightsMb:5})
  assert.ok(fs.existsSync(path.join(dir,'audio.onnx')))
  gpuCleanup(root,{remove:true,weights:true,localBase:root})
  assert.deepEqual(fs.readdirSync(dir),['keep.txt'])
  assert.equal(fs.readFileSync(path.join(data,'catalog-playlists.json'),'utf8'),'[]')
})
test('uninstall counts and removes legacy ONNX copy from install dir, including verification marker', t=>{
  const {root}=fixture(t)
  const legacy=path.join(root,'embedder','models')
  fs.mkdirSync(legacy,{recursive:true})
  for(const name of ['audio.onnx','audio.onnx.data','.verified-v1','keep.txt']) fs.writeFileSync(path.join(legacy,name),'fixture')
  const res=gpuCleanup(root,{weights:true,legacyModels:true})
  assert.equal(res.weightsMb,5)
  assert.ok(fs.existsSync(path.join(legacy,'audio.onnx')))
  gpuCleanup(root,{remove:true,weights:true,legacyModels:true})
  assert.deepEqual(fs.readdirSync(legacy),['keep.txt'])
})
test('importing torch alone is not proof of CUDA',()=>{
  assert.throws(()=>checkCuda('2.8 False'),/CUDA/)
  assert.throws(()=>checkCuda(''),/CUDA/)
  assert.equal(checkCuda('2.8+cu128 True\n'),'2.8+cu128 True')
})
