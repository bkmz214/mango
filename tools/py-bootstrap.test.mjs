// Установка быстрого режима в собранном приложении: pip без pip, веса без весов.
//
// Проверяем то, что ломалось на чистой установке: путь к python, распаковку wheel
// pip своим zip-ридером и поиск весов MuQ в кэше HF.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'

import { pipHost, sitePackages, hasPip, hasWeights, hfHome, hfEndpoint, unzipTo, downloadResumable, HF_MODEL } from './py-bootstrap.mjs'

const WIN = process.platform === 'win32'

function tmpRoot(tag) {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'mango-' + tag + '-'))
}

/** Собрать zip в памяти: нужен один файл, метод store. */
function zipOf(entries) {
  const locals = []
  const centrals = []
  let offset = 0
  for (const [name, content] of Object.entries(entries)) {
    const nameBuf = Buffer.from(name, 'utf8')
    const data = Buffer.from(content)
    const crc = zlib.crc32 ? zlib.crc32(data) : 0
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0, 6)
    local.writeUInt16LE(0, 8) // store
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)
    locals.push(local, nameBuf, data)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0, 8)
    central.writeUInt16LE(0, 10) // store
    central.writeUInt16LE(0, 12)
    central.writeUInt16LE(0, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, nameBuf)
    offset += local.length + nameBuf.length + data.length
  }
  const body = Buffer.concat(locals)
  const cd = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(Object.keys(entries).length, 8)
  eocd.writeUInt16LE(Object.keys(entries).length, 10)
  eocd.writeUInt32LE(cd.length, 12)
  eocd.writeUInt32LE(body.length, 16)
  eocd.writeUInt16LE(0, 20)
  return Buffer.concat([body, cd, eocd])
}

test('pipHost: в поставке берёт embeddable-питон, а не venv', () => {
  const root = 'C:/Mango'
  const binPy = path.join(root, 'bin', 'python', WIN ? 'python.exe' : 'bin/python3')
  const venvPy = path.join(root, 'embedder', '.venv', 'Scripts', WIN ? 'python.exe' : 'bin/python')
  assert.equal(pipHost({ root, exists: (p) => p === binPy || p === venvPy }), binPy)
  // venv остаётся запасным путём для дерева разработчика
  assert.equal(pipHost({ root, exists: (p) => p === venvPy }), venvPy)
  assert.equal(pipHost({ root, exists: () => false }), '')
})

test('sitePackages: wheel pip распаковывается рядом с python.exe', () => {
  const py = path.join('C:', 'Mango', 'bin', 'python', 'python.exe')
  assert.equal(sitePackages(py), path.join('C:', 'Mango', 'bin', 'python', 'Lib', 'site-packages'))
})

test('hasPip: отличает «No module named pip» от настоящего pip', () => {
  assert.equal(hasPip('py', { run: () => 'pip 25.2 from C:\\x (python 3.13)' }), true)
  assert.equal(hasPip('py', { run: () => { throw new Error('No module named pip') } }), false)
  assert.equal(hasPip('py', { run: () => 'Python 3.13.7' }), false)
})

test('unzipTo: распаковывает wheel своим ридером, без unzip', () => {
  const dir = tmpRoot('zip')
  const buf = zipOf({
    'pip/__init__.py': 'VERSION = "25.2"\n',
    'pip/_internal/cli.py': 'x = 1\n',
  })
  const n = unzipTo(buf, dir)
  assert.equal(n, 2)
  assert.equal(fs.readFileSync(path.join(dir, 'pip', '__init__.py'), 'utf8'), 'VERSION = "25.2"\n')
  assert.ok(fs.existsSync(path.join(dir, 'pip', '_internal', 'cli.py')))
  fs.rmSync(dir, { recursive: true, force: true })
})

test('unzipTo: не-zip — понятная ошибка, а не тихая пустота', () => {
  assert.throws(() => unzipTo(Buffer.from('это не zip вообще'), tmpRoot('bad')), /не zip/)
})

test('hfHome: кэш весов лежит в .hf рядом с приложением', () => {
  assert.equal(hfHome({ root: path.join('C:', 'Mango') }), path.join('C:', 'Mango', '.hf'))
})

test('hasWeights: нужны и config.json, и полный pytorch_model.bin', () => {
  const root = tmpRoot('weights')
  const snaps = path.join(root, '.hf', 'hub', 'models--' + HF_MODEL.replace('/', '--'), 'snapshots', 'abc123')
  fs.mkdirSync(snaps, { recursive: true })
  // Весов нет вовсе
  assert.equal(hasWeights({ root, minBytes: 8 }), false)
  // Конфиг есть, весов нет — не считается
  fs.writeFileSync(path.join(snaps, 'config.json'), '{}')
  assert.equal(hasWeights({ root, minBytes: 8 }), false)
  // Обрезанная загрузка тоже не считается
  fs.writeFileSync(path.join(snaps, 'pytorch_model.bin'), Buffer.alloc(4))
  assert.equal(hasWeights({ root, minBytes: 8 }), false)
  // Полный файл — считается
  fs.writeFileSync(path.join(snaps, 'pytorch_model.bin'), Buffer.alloc(16))
  assert.equal(hasWeights({ root, minBytes: 8 }), true)
  fs.rmSync(root, { recursive: true, force: true })
})

test('hasWeights: по умолчанию порог гигабайтный, а не «файл существует»', () => {
  const root = tmpRoot('weights-big')
  const snaps = path.join(root, '.hf', 'hub', 'models--' + HF_MODEL.replace('/', '--'), 'snapshots', 'abc123')
  fs.mkdirSync(snaps, { recursive: true })
  fs.writeFileSync(path.join(snaps, 'config.json'), '{}')
  fs.writeFileSync(path.join(snaps, 'pytorch_model.bin'), Buffer.alloc(1024))
  assert.equal(hasWeights({ root }), false, 'килобайт — это не веса модели')
  fs.rmSync(root, { recursive: true, force: true })
})

test('hfEndpoint: по умолчанию huggingface.co, зеркало — через HF_ENDPOINT', () => {
  assert.equal(hfEndpoint({}), 'https://huggingface.co')
  // Слэш в конце не должен давать двойной в адресе
  assert.equal(hfEndpoint({ HF_ENDPOINT: 'https://hf-mirror.com/' }), 'https://hf-mirror.com')
  assert.equal(hfEndpoint({ HF_ENDPOINT: 'https://mirror.example' }), 'https://mirror.example')
})

test('downloadResumable: сервер без Range не даёт дописать файл дважды', async () => {
  const dir = tmpRoot('resume')
  const dest = path.join(dir, 'blob.bin')
  fs.writeFileSync(dest, 'ПЕРВАЯ_ПОЛОВИНА')
  // Второй запрос отдаёт 200 и всё содержимое: докачка невозможна.
  const original = globalThis.fetch
  globalThis.fetch = async () => new Response('ЦЕЛИКОМ', { status: 200 })
  try {
    const r = await downloadResumable('https://example.test/blob', dest)
    assert.equal(r.resumed, false)
    assert.equal(fs.readFileSync(dest, 'utf8'), 'ЦЕЛИКОМ', 'файл перезаписан, а не дополнен')
  } finally {
    globalThis.fetch = original
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('downloadResumable: 206 дописывает к уже скачанному', async () => {
  const dir = tmpRoot('resume2')
  const dest = path.join(dir, 'blob.bin')
  fs.writeFileSync(dest, 'AAA')
  const original = globalThis.fetch
  globalThis.fetch = async () => new Response('BBB', { status: 206 })
  try {
    const r = await downloadResumable('https://example.test/blob', dest)
    assert.equal(r.resumed, true)
    assert.equal(fs.readFileSync(dest, 'utf8'), 'AAABBB')
  } finally {
    globalThis.fetch = original
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
