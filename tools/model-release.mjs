// Подготовка релиза весов модели рекомендаций `model-v1` (bkmz214/mango).
//
// По умолчанию — ТОЛЬКО локальная проверка (dry-run): считает размер и SHA256 обоих файлов
// и сравнивает с константами в web/src-tauri/src/model_store.rs. Ничего не скачивает и не публикует.
//
// Публикация на GitHub — исключительно вручную пользователем: `--publish` (и только при совпавших SHA256).
// Сам скрипт агентом с флагом `--publish` не запускается.
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import https from 'node:https'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export const DEFAULT_MODEL_REPO = 'bkmz214/mango'
export const DEFAULT_MODEL_TAG = 'model-v1'
export const DEFAULT_MODEL_DIR = path.join(root, 'embedder', 'models')

// Должно совпадать один в один с FILES в web/src-tauri/src/model_store.rs (проверяется тестом).
export const MODEL_FILES = [
  {
    name: 'audio.onnx',
    size: 2553124,
    sha256: 'a123067fd2c91e21381527f9cd141116851a96da52057f70f864747cf5b8618f',
  },
  {
    name: 'audio.onnx.data',
    size: 1270620160,
    sha256: '8d3c7096de2bb53b2b9b2257ddf280b058934379b2a8eedf55315f6c02acebab',
  },
]

async function sha256File(filePath) {
  const hash = crypto.createHash('sha256')
  await new Promise((resolve, reject) => {
    const stream = fs.createReadStream(filePath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', resolve)
  })
  return hash.digest('hex')
}

export async function verifyModelFiles(dir, filesSpec = MODEL_FILES) {
  const files = []
  for (const spec of filesSpec) {
    const filePath = path.join(dir, spec.name)
    let size = -1
    let sha256 = ''
    let reason = ''
    try {
      const st = await fsp.stat(filePath)
      size = st.size
      if (size !== spec.size) {
        reason = `размер не совпадает: ожидался ${spec.size}, фактически ${size}`
      } else {
        sha256 = await sha256File(filePath)
        if (sha256 !== spec.sha256) reason = `sha256 не совпадает: ожидался ${spec.sha256}, получен ${sha256}`
      }
    } catch (e) {
      reason = `файл недоступен: ${e.message}`
    }
    files.push({ name: spec.name, path: filePath, size, sha256, expectedSize: spec.size, expectedSha256: spec.sha256, ok: !reason, reason })
  }
  return { ok: files.every((f) => f.ok), files }
}

export function buildGhPlan(dir, tag = DEFAULT_MODEL_TAG, repo = DEFAULT_MODEL_REPO) {
  const notes = 'Веса ONNX-модели рекомендаций (audio.onnx и audio.onnx.data). SHA256 сверены скриптом tools/model-release.mjs.'
  const createArgs = ['release', 'create', tag, '--repo', repo, '--title', `Модель рекомендаций (${tag})`, '--notes', notes]
  const uploadArgs = ['release', 'upload', tag, ...MODEL_FILES.map((f) => path.join(dir, f.name)), '--repo', repo, '--clobber']
  return [
    { cmd: 'gh', args: ['release', 'view', tag, '--repo', repo], purpose: 'проверка существования релиза' },
    { cmd: 'gh', args: createArgs, purpose: 'создание релиза, если его ещё нет' },
    { cmd: 'gh', args: uploadArgs, purpose: 'загрузка обоих файлов весов в релиз' },
  ]
}

function formatCommand(cmd, args) {
  return [cmd, ...args.map((a) => (/[\s"]/.test(a) ? JSON.stringify(a) : a))].join(' ')
}

/** HEAD-проверка URL релизных файлов без скачивания тел (1.27 ГБ не тянутся). */
export async function checkRemoteHeads(repo = DEFAULT_MODEL_REPO, tag = DEFAULT_MODEL_TAG, timeoutMs = 15000) {
  const results = []
  for (const spec of MODEL_FILES) {
    const url = `https://github.com/${repo}/releases/download/${tag}/${spec.name}`
    results.push({ name: spec.name, status: await followHead(url, timeoutMs, 0) })
  }
  return results
}

function followHead(url, timeoutMs, hop) {
  return new Promise((resolve) => {
    if (hop > 5) return resolve(0)
    const req = https.request(url, { method: 'HEAD', timeout: timeoutMs }, (res) => {
      res.resume()
      const code = res.statusCode || 0
      const loc = res.headers.location
      if (loc && code >= 300 && code < 400) {
        resolve(followHead(new URL(loc, url).href, timeoutMs, hop + 1))
        return
      }
      resolve(code)
    })
    req.on('timeout', () => { req.destroy(); resolve(0) })
    req.on('error', () => resolve(0))
    req.end()
  })
}

export async function publishModelRelease({
  dir = DEFAULT_MODEL_DIR,
  tag = DEFAULT_MODEL_TAG,
  repo = DEFAULT_MODEL_REPO,
  filesSpec = MODEL_FILES,
  publish = false,
  runGh = (args) => execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }),
  checkRemoteFn = null,
} = {}) {
  const verification = await verifyModelFiles(dir, filesSpec)
  const plan = buildGhPlan(dir, tag, repo)
  if (!publish) {
    return { published: false, verification, plan: plan.map((p) => formatCommand(p.cmd, p.args)) }
  }
  if (!verification.ok) {
    const bad = verification.files.filter((f) => !f.ok).map((f) => `${f.name} (${f.reason})`).join('; ')
    throw new Error(`Проверка размера/SHA256 не пройдена — загрузка отменена: ${bad}`)
  }
  // Существующий релиз не пересоздаём, но файлы обновляем через upload --clobber.
  try {
    runGh(['release', 'view', tag, '--repo', repo])
  } catch {
    const create = plan.find((p) => p.args[1] === 'create')
    runGh(create.args)
  }
  const upload = plan.find((p) => p.args[1] === 'upload')
  runGh(upload.args)

  const head = checkRemoteFn ? await checkRemoteFn() : await checkRemoteHeads(repo, tag)
  const badRemote = head.filter((r) => r.status !== 200)
  if (badRemote.length) {
    throw new Error(`После загрузки файлы релиза недоступны по HTTP: ${badRemote.map((r) => `${r.name}→${r.status}`).join(', ')}`)
  }
  return { published: true, verification, remote: head }
}

async function mainCli() {
  const argv = process.argv.slice(2)
  const argVal = (flag) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : undefined }
  const dir = argVal('--dir') ? path.resolve(argVal('--dir')) : DEFAULT_MODEL_DIR
  const repo = argVal('--repo') || DEFAULT_MODEL_REPO
  const publish = argv.includes('--publish')

  const res = await publishModelRelease({ dir, repo, publish })
  console.log(`Каталог весов: ${dir}`)
  for (const f of res.verification.files) {
    console.log(`  ${f.ok ? 'OK ' : 'BAD'} ${f.name}: размер=${f.size} sha256=${f.sha256 || '-'} ${f.reason}`)
  }
  if (!res.published) {
    console.log('\nDry-run: ничего не опубликовано (флаг --publish не задан).')
    if (argv.includes('--check-remote')) {
      const heads = await checkRemoteHeads(repo, DEFAULT_MODEL_TAG)
      console.log('Удалённые URL (HEAD, без скачивания тел):')
      for (const h of heads) console.log(`  ${h.name}: HTTP ${h.status}`)
    }
    console.log('\nДля ручной публикации (пользователь, после проверки):\n  node tools/model-release.mjs --publish')
    return
  }
  console.log(`Релиз ${repo}/${DEFAULT_MODEL_TAG} обновлён, HTTP-проверка пройдена.`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  mainCli().catch((e) => { console.error(e.message || e); process.exit(1) })
}
