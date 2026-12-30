import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { cleanupUninstall } from './uninstall-cleanup.mjs'

function write(file, text = 'x') {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}

function fixture(t) {
  const wd = fs.mkdtempSync(path.join(os.tmpdir(), 'mango-uninstall-'))
  t.after(() => { assert.ok(wd.startsWith(os.tmpdir())); fs.rmSync(wd, { recursive: true, force: true }) })
  const local = path.join(wd, 'local')
  const roaming = path.join(wd, 'roaming')
  const temp = path.join(wd, 'temp')
  const root = path.join(local, 'MangoMusic')
  const data = path.join(root, 'data')
  for (const dir of [local, roaming, temp]) fs.mkdirSync(dir, { recursive: true })
  fs.mkdirSync(path.join(root, 'library'), { recursive: true })
  fs.mkdirSync(data, { recursive: true })
  return { wd, local, roaming, temp, root, data }
}

test('удаляет внутренние папки и файлы Mango, сохраняя музыку, архивы и модели', t => {
  const { local, roaming, temp, root, data } = fixture(t)
  const keep = [
    path.join(root, 'library/song.mp3'),
    path.join(data, 'copy.mango'),
    path.join(data, 'unknown.json'),
    path.join(data, 'song.flac'),
    path.join(root, 'backups/manual/keep.mango'),
    path.join(data, 'update-backups/manual.mango'),
    path.join(data, 'restore-backups/manual.mango'),
    path.join(data, 'models/onnx-v1/audio.onnx'),
    path.join(data, 'models/onnx-v1/vector.onnx'),
  ]
  for (const file of keep) write(file, 'sentinel')
  write(path.join(data, 'history.json'))
  write(path.join(data, 'config.json'))
  write(path.join(data, 'artist-graph.json'))
  write(path.join(data, 'mango-crash.log'))
  write(path.join(root, 'runtime/navidrome.exe'))
  write(path.join(root, 'backups/pre-onboarding-wave-1798640000/mango-hub.exe'))
  write(path.join(root, 'backups/pre-onboarding-wave-20261230-122114/mango-hub.exe'))
  write(path.join(root, 'before-204-20261224-021419/config.json'))
  write(path.join(root, 'migration-1798052958291/original/x'))
  write(path.join(root, 'recovery-20261224-005130/catalog.db'))
  write(path.join(root, 'test-20261224-005130/music/song.mp3'))
  for (const name of ['tmp', 'rollback', 'cache', 'artwork', 'covers', 'plugins', 'webview']) {
    write(path.join(data, name, 'nested/file.bin'))
  }
  const generated = path.join(data, 'update-backups/before-update-1798203648758614200-4ffbce9b-c978-40b2-a762-262ea0f66757.local')
  write(path.join(generated, 'config.json.dpapi'))
  write(path.join(generated, 'navidrome.db'))
  const snap = 'before-update-1798012345678901234-12345678-1234-4123-8123-123456789abc.mango'
  write(path.join(data, `update-backups/${snap}`), `PK\x03\x04payloadMangoInternal:${snap}`)
  write(path.join(data, `restore-backups/${snap.replace('update', 'restore')}`), 'manual')
  write(path.join(local, 'com.bkmz214.mangomusic/EBWebView/Default/Cache/x'))
  write(path.join(temp, 'MangoMusic-webview/EBWebView/Default/Cache/y'))
  write(path.join(temp, 'Mango Music-2.0.36-updater-QnkVrb/mango-hub.exe'))
  write(path.join(roaming, 'MangoMusic/data/history.json'))
  write(path.join(roaming, 'MangoMusic/data/tmp/a'))
  write(path.join(roaming, 'MangoMusic/data/unknown.json'), 'sentinel')

  const result = cleanupUninstall({ localBase: local, appData: roaming, temp })
  assert.equal(result.ok, true)

  for (const file of keep) assert.equal(fs.existsSync(file), true, 'сохранён ' + file)
  for (const gone of [
    data + '/history.json', data + '/config.json', data + '/artist-graph.json',
    data + '/mango-crash.log', root + '/runtime', root + '/backups/pre-onboarding-wave-1798640000',
    root + '/backups/pre-onboarding-wave-20261230-122114',
    root + '/before-204-20261224-021419', root + '/migration-1798052958291',
    root + '/recovery-20261224-005130', root + '/test-20261224-005130',
    data + '/tmp', data + '/rollback', data + '/cache', data + '/artwork', data + '/covers',
    data + '/plugins', data + '/webview', generated, data + `/update-backups/${snap}`,
    local + '/com.bkmz214.mangomusic', temp + '/MangoMusic-webview',
    temp + '/Mango Music-2.0.36-updater-QnkVrb',
    roaming + '/MangoMusic/data/history.json', roaming + '/MangoMusic/data/tmp',
  ]) {
    assert.equal(fs.existsSync(gone), false, 'удалён ' + gone)
  }
  assert.equal(fs.existsSync(path.join(data, 'models/onnx-v1/audio.onnx')), true)
  assert.equal(fs.existsSync(path.join(roaming, 'MangoMusic/data/unknown.json')), true)
  assert.equal(fs.existsSync(path.join(root, 'backups/manual/keep.mango')), true, 'пользовательский бэкап вне data сохранён')
  // Чужие файлы в data не дают снести сам профиль.
  assert.equal(fs.existsSync(root), true)
})

test('ссылки и junction не ведут к удалению данных за пределами профиля', t => {
  const { wd, local, data, root } = fixture(t)
  const outside = path.join(wd, 'outside')
  write(path.join(outside, 'keep.txt'), 'sentinel')
  fs.symlinkSync(outside, path.join(data, 'tmp'), 'junction')
  write(path.join(data, 'rollback/old.exe'))
  fs.mkdirSync(path.join(data, 'rollback'), { recursive: true })
  fs.symlinkSync(outside, path.join(data, 'rollback/linked'), 'junction')
  fs.symlinkSync(outside, path.join(root, 'runtime'), 'junction')
  cleanupUninstall({ localBase: local })
  assert.equal(fs.readFileSync(path.join(outside, 'keep.txt'), 'utf8'), 'sentinel')
  assert.equal(fs.existsSync(path.join(data, 'tmp')), true, 'ссылка tmp сама не трогается')
  assert.equal(fs.existsSync(path.join(data, 'rollback')), false, 'реальная папка rollback удалена, ссылка внутри — нет')
})

test('пустой профиль удаляется целиком, данные из AppData Roaming тоже', t => {
  const { local, roaming, root, data } = fixture(t)
  write(path.join(data, 'history.json'))
  write(path.join(data, 'webview/EBWebView/Default/Cache/x'))
  write(path.join(local, 'com.bkmz214.mangomusic/webview/x'))
  write(path.join(roaming, 'MangoMusic/data/config.json'))
  write(path.join(roaming, 'MangoMusic/data/webview/EBWebView/Default/Cache/x'))
  cleanupUninstall({ localBase: local, appData: roaming })
  assert.equal(fs.existsSync(root), false)
  assert.equal(fs.existsSync(local + '/com.bkmz214.mangomusic'), false)
  assert.equal(fs.existsSync(roaming + '/MangoMusic'), false)
})

test('чистит runtime-хвосты в папке установки, не трогая установленные и чужие файлы', t => {
  const { wd, local } = fixture(t)
  const install = path.join(wd, 'install')
  write(path.join(install, 'mango-hub.exe'), 'exe')
  write(path.join(install, 'navidrome-seed.db'), 'seed')
  write(path.join(install, 'navidrome-seed.db-shm'), 'shm')
  write(path.join(install, 'navidrome-seed.db-wal'), 'wal')
  write(path.join(install, 'catalog-seed.db-shm'), 'shm')
  write(path.join(install, '__pycache__/yt-extract.cpython-313.pyc'), 'pyc')
  write(path.join(install, 'keep.txt'), 'user')
  cleanupUninstall({ localBase: local, installDir: install })
  assert.equal(fs.existsSync(path.join(install, 'mango-hub.exe')), true)
  assert.equal(fs.existsSync(path.join(install, 'navidrome-seed.db')), true)
  assert.equal(fs.existsSync(path.join(install, 'keep.txt')), true)
  assert.equal(fs.existsSync(path.join(install, 'navidrome-seed.db-shm')), false)
  assert.equal(fs.existsSync(path.join(install, 'navidrome-seed.db-wal')), false)
  assert.equal(fs.existsSync(path.join(install, 'catalog-seed.db-shm')), false)
  assert.equal(fs.existsSync(path.join(install, '__pycache__')), false)
})

test('ссылка вместо __pycache__ в папке установки не ведёт к удалению снаружи', t => {
  const { wd, local } = fixture(t)
  const install = path.join(wd, 'install')
  const outside = path.join(wd, 'outside')
  write(path.join(outside, 'keep.txt'), 'sentinel')
  fs.mkdirSync(install, { recursive: true })
  fs.symlinkSync(outside, path.join(install, '__pycache__'), 'junction')
  fs.symlinkSync(outside, path.join(install, 'navidrome-seed.db-shm'), 'junction')
  cleanupUninstall({ localBase: local, installDir: install })
  assert.equal(fs.readFileSync(path.join(outside, 'keep.txt'), 'utf8'), 'sentinel')
  assert.equal(fs.existsSync(path.join(install, '__pycache__')), true)
  assert.equal(fs.existsSync(path.join(install, 'navidrome-seed.db-shm')), true)
})
