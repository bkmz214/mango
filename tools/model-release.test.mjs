import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { verifyModelFiles, buildGhPlan, publishModelRelease, MODEL_FILES, DEFAULT_MODEL_REPO } from './model-release.mjs'

async function makeFixture(files = MODEL_FILES, mutate = null) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'mango-model-release-test-'))
  for (const spec of files) {
    const body = Buffer.from(`fixture-${spec.name}`)
    await fsp.writeFile(path.join(dir, spec.name), mutate && spec.name === 'audio.onnx.data' ? mutate(body) : body)
  }
  return dir
}

function smallSpecs(bodies) {
  return MODEL_FILES.map((spec) => {
    const body = bodies[spec.name]
    return { ...spec, size: body.length, sha256: crypto.createHash('sha256').update(body).digest('hex') }
  })
}

test('MODEL_FILES pins exact sizes and sha256 matching Rust model_store.rs FILES', () => {
  const rust = fs.readFileSync(new URL('../web/src-tauri/src/model_store.rs', import.meta.url), 'utf8')
  for (const spec of MODEL_FILES) {
    assert.ok(rust.includes(`"${spec.name}"`), spec.name)
    assert.ok(rust.includes(`${spec.size}`), `${spec.name}: размер ${spec.size} должен совпадать с model_store.rs`)
    assert.ok(rust.includes(spec.sha256), `${spec.name}: sha256 должен совпадать с model_store.rs`)
  }
  assert.equal(DEFAULT_MODEL_REPO, 'bkmz214/mango')
})

test('verifyModelFiles computes sizes and sha256; corrupt file is rejected with ok=false', async () => {
  const goodDir = await makeFixture()
  try {
    const bodies = {
      'audio.onnx': await fsp.readFile(path.join(goodDir, 'audio.onnx')),
      'audio.onnx.data': await fsp.readFile(path.join(goodDir, 'audio.onnx.data')),
    }
    const specs = smallSpecs(bodies)
    const ok = await verifyModelFiles(goodDir, specs)
    assert.equal(ok.ok, true)
    assert.deepEqual(ok.files.map((f) => f.ok), [true, true])

    const badDir = await makeFixture(MODEL_FILES, (b) => Buffer.concat([b, Buffer.from('X')]))
    try {
      const bad = await verifyModelFiles(badDir, specs)
      assert.equal(bad.ok, false)
      assert.equal(bad.files[1].ok, false)
      assert.equal(bad.files[1].reason.includes('размер') || bad.files[1].reason.includes('sha256'), true)
    } finally {
      await fsp.rm(badDir, { recursive: true, force: true })
    }
  } finally {
    await fsp.rm(goodDir, { recursive: true, force: true })
  }
})

test('buildGhPlan targets model-v1 release in bkmz214/mango and upload passes both local files', () => {
  const plan = buildGhPlan('/tmp/models', 'model-v1', DEFAULT_MODEL_REPO)
  assert.equal(DEFAULT_MODEL_REPO, 'bkmz214/mango')
  const create = plan.find((c) => c.args[0] === 'release' && c.args[1] === 'create')
  const upload = plan.find((c) => c.args[0] === 'release' && c.args[1] === 'upload')
  assert.ok(create && create.args.includes('model-v1') && create.args.includes('bkmz214/mango'), JSON.stringify(plan))
  assert.ok(upload && upload.args.includes('--clobber'), JSON.stringify(upload))
  assert.ok(upload.args.some((a) => a.endsWith('audio.onnx')) && upload.args.some((a) => a.endsWith('audio.onnx.data')))
})

test('publishModelRelease never runs gh on bad hash, and runs create+upload on valid files with publish=true', async () => {
  const dir = await makeFixture()
  try {
    const bodies = {
      'audio.onnx': await fsp.readFile(path.join(dir, 'audio.onnx')),
      'audio.onnx.data': await fsp.readFile(path.join(dir, 'audio.onnx.data')),
    }
    const specs = smallSpecs(bodies)
    let badCalls = 0
    await assert.rejects(
      publishModelRelease({ dir, tag: 'model-v1', repo: DEFAULT_MODEL_REPO, filesSpec: [{ ...specs[1], sha256: '0'.repeat(64) }], publish: true, runGh: () => { badCalls++; return '' } }),
      /SHA256|не совпал|проверка/
    )
    assert.equal(badCalls, 0, 'gh не вызывается при битой хеш-сумме')

    // publish=false (по умолчанию) не должен вызывать gh вообще.
    let dryCalls = 0
    const dry = await publishModelRelease({ dir, tag: 'model-v1', repo: DEFAULT_MODEL_REPO, filesSpec: specs, publish: false, runGh: () => { dryCalls++; return '' } })
    assert.equal(dry.published, false)
    assert.equal(dryCalls, 0)

    const calls = []
    const res = await publishModelRelease({
      dir,
      tag: 'model-v1',
      repo: DEFAULT_MODEL_REPO,
      filesSpec: specs,
      publish: true,
      runGh: (args) => {
        calls.push(args)
        if (args[1] === 'view') throw new Error('release not found')
        return ''
      },
      checkRemoteFn: async () => MODEL_FILES.map((s) => ({ name: s.name, status: 200 })),
    })
    assert.equal(res.published, true)
    assert.ok(calls.some((a) => a[1] === 'create'), 'релиз создаётся если его не было')
    assert.ok(calls.some((a) => a[1] === 'upload'), 'файлы загружаются в релиз')
  } finally {
    await fsp.rm(dir, { recursive: true, force: true })
  }
})
