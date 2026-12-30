import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const project = fileURLToPath(new URL('../web/src-tauri/', import.meta.url))
// В рабочих деревьях target может быть junction на общий кэш сборки.
fs.mkdirSync(path.join(project, 'target'), { recursive: true })
const target = fs.realpathSync(path.join(project, 'target'))
const owned = ['history.json', 'listen.json', 'searches.json', 'config.json', 'navidrome.toml',
  'navidrome.db', 'navidrome.db-wal', 'catalog.db', 'catalog-playlists.json', 'taste-onboarding.json', 'analysis-mode']

for (const mode of ['confirm', 'decline', 'default', 'update', 'silent', 'passive', 'junction', 'nested', 'gpu', 'both', 'upgrade']) {
  test(`profile removal: ${mode}`, { skip: process.platform !== 'win32' }, t => {
    fs.mkdirSync(target, { recursive: true })
    assert.equal(fs.realpathSync(target), target)
    const wd = fs.mkdtempSync(path.join(target, 'uninstall-test-'))
    t.after(() => {
      assert.equal(fs.realpathSync(wd), wd)
      assert.equal(path.dirname(wd), target)
      fs.rmSync(wd, { recursive: true, maxRetries: 3 })
    })
    const root = path.join(wd, 'fixture', 'MangoMusic')
    const data = path.join(root, 'data')
    fs.mkdirSync(path.join(root, 'library'), { recursive: true })
    if (mode === 'junction') {
      const outside = path.join(wd, 'outside')
      fs.mkdirSync(outside)
      fs.symlinkSync(outside, data, 'junction')
    } else fs.mkdirSync(data)
    const profile = 'webview/EBWebView/Default'
    const store = `${profile}/Local Storage/leveldb`
    fs.mkdirSync(path.join(data, profile, 'Network'), { recursive: true })
    if (mode === 'nested') {
      fs.mkdirSync(path.join(wd, 'other', 'leveldb'), { recursive: true })
      fs.symlinkSync(path.join(wd, 'other'), path.join(data, profile, 'Local Storage'), 'junction')
    } else fs.mkdirSync(path.join(data, store), { recursive: true })
    const storage = ['CURRENT', 'MANIFEST-000001', '000003.log', '000004.ldb'].map(name => `${store}/${name}`)
    const files = [...owned, `${profile}/Network/Cookies`, `${profile}/Preferences`, ...storage]
    const fallback = ['fixture/com.bkmz214.mangomusic/webview', 'temp/MangoMusic-webview', 'roaming/MangoMusic/data/webview']
    for (const folder of fallback) {
      const level = path.join(wd, folder, 'EBWebView/Default/Local Storage/leveldb')
      fs.mkdirSync(level, { recursive: true })
      for (const file of ['000018.ldb', 'music.mp3', 'backup.mango']) fs.writeFileSync(path.join(level, file), 'sentinel')
    }
    const keep = ['../library/song.mp3', 'copy.mango', 'unknown.json', 'song.flac', `${store}/copy.mango`, `${store}/MANIFEST-song.mp3`, `${store}/notes.log`]
    for (const name of [...files, ...keep]) fs.writeFileSync(path.join(data, name), 'sentinel')
    for (const kind of ['restore', 'update']) {
      const folder = path.join(data, `${kind}-backups`)
      const linked = mode === 'nested' && kind === 'restore'
      if (linked) fs.symlinkSync(path.join(wd, 'other'), folder, 'junction')
      else fs.mkdirSync(folder)
      const name = `before-${kind}-1798012345678901234-12345678-1234-4123-8123-123456789abc.mango`
      const internal = `${kind}-backups/${name}`
      fs.writeFileSync(path.join(data, internal), `PK\x03\x04payloadMangoInternal:${name}`)
      files.push(internal)
      if (linked) storage.push(internal)
      for (const file of ['song.flac', 'manual.mango', name.replace('1234-', '1235-')]) {
        keep.push(`${kind}-backups/${file}`)
        fs.writeFileSync(path.join(folder, file), 'sentinel')
      }
    }
    const hooks = fs.readFileSync(path.join(project, 'installer-hooks.nsh'), 'utf8')
      .replaceAll('$LOCALAPPDATA', () => '$EXEDIR\\fixture')
      .replaceAll('$APPDATA', () => '$EXEDIR\\roaming')
      .replaceAll('$TEMP', () => '$EXEDIR\\temp')
      .replace(/^\s*MessageBox .*IDYES mango_confirmed.*$/m, ['confirm', 'junction', 'nested', 'both', 'upgrade', 'update', 'silent', 'passive'].includes(mode) ? '  Goto mango_confirmed' : '  Nop')
    const safeHooks = hooks
      .replace('${AndIf} $EXEDIR != $INSTDIR', '')
      .replaceAll('$INSTDIR\\mango-hub.exe', '<hub>')
      .replaceAll('$INSTDIR\\${MAINBINARYNAME}.exe', '<main>')
    assert.doesNotMatch(safeHooks, /\$(LOCALAPPDATA|APPDATA|PROFILE|INSTDIR|TEMP)|\b(RMDir|MessageBox)\b/i)
    const script = `Unicode true
RequestExecutionLevel user
Name "Mango test"
OutFile "check.exe"
!include MUI2.nsh
!include FileFunc.nsh
!define PRODUCTNAME "Mango"
!define MAINBINARYNAME "mango-music"
!define VERSION "test"
!macro CheckIfAppIsRunning app name
  StrCpy $R9 "checked"
!macroend
!include "${path.join(project, 'installer', 'GpuCleanup.nsh')}"
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Russian"
!insertmacro MUI_LANGUAGE "English"
!include "${path.join(project, 'installer', 'Russian.nsh')}"
!include "${path.join(project, 'installer', 'English.nsh')}"
Section Uninstall
 Quit
SectionEnd
Var PassiveMode
Var UpdateMode
Var DeleteAppDataCheckboxState
${hooks}
Function .onInit
 StrCpy $PassiveMode ${Number(mode === 'passive')}
 StrCpy $UpdateMode ${Number(mode === 'update')}
 StrCpy $INSTDIR "$EXEDIR${mode === 'upgrade' ? '' : '\\\\app'}"
 StrCpy $DeleteAppDataCheckboxState ${Number(!['default','gpu'].includes(mode))}
 StrCpy $MangoRemoveGpu ${Number(['gpu','both','silent','update','passive'].includes(mode))}
 StrCpy $R9 "not checked"
 !insertmacro NSIS_HOOK_PREUNINSTALL
 StrCmp $R9 "${['gpu','both','confirm','junction','nested'].includes(mode)?'checked':'not checked'}" +3
 SetErrorLevel 8
 Quit
 StrCmp $DeleteAppDataCheckboxState 0 +3
 SetErrorLevel 9
 Quit
 !insertmacro NSIS_HOOK_POSTUNINSTALL
 SetErrorLevel 0
 Quit
FunctionEnd
Section
 Quit
SectionEnd`
    const opts = { cwd: wd, env: { ...process.env, TEMP: wd, TMP: wd }, timeout: 10000 }
    const compiler = path.join(process.env.LOCALAPPDATA, 'tauri', 'NSIS', 'makensis.exe')
    // Stand-in only records the command. Never launch Mango or a real uninstaller.
    const app = mode === 'upgrade' ? wd : path.join(wd, 'app')
    if (app !== wd) fs.mkdirSync(app)
    execFileSync(compiler, ['/V2', '-'], { ...opts, input: `Unicode true
RequestExecutionLevel user
Name "Fixture"
OutFile "${path.join(app, 'mango-hub.exe')}"
SilentInstall silent
!include FileFunc.nsh
Section
 \${GetParameters} $0
 FileOpen $1 "$EXEDIR\\\\called-$0.txt" w
 FileWrite $1 "$0"
 FileClose $1
SectionEnd` })
    execFileSync(compiler, ['/V2', '/INPUTCHARSET', 'UTF8', '-'], { ...opts, input: script })
    execFileSync(path.join(wd, 'check.exe'), mode === 'silent' ? ['/S'] : [], { ...opts, timeout: 45000 })
    const expectedCalls = {
      confirm: ['--uninstall-cleanup'],
      junction: ['--uninstall-cleanup'],
      nested: ['--uninstall-cleanup'],
      gpu: ['--gpu-cleanup-remove'],
      both: ['--gpu-cleanup-remove', '--uninstall-cleanup'],
    }[mode] || []
    const calls = fs.existsSync(app) ? fs.readdirSync(app)
      .filter(name => name.startsWith('called-') && name.endsWith('.txt'))
      .map(name => name.slice('called-'.length, -'.txt'.length)) : []
    assert.deepEqual(calls, expectedCalls)
    for (const name of keep) assert.equal(fs.readFileSync(path.join(data, name), 'utf8'), 'sentinel')
    for (const folder of fallback) {
      const level = path.join(wd, folder, 'EBWebView/Default/Local Storage/leveldb')
      assert.equal(fs.existsSync(path.join(level, '000018.ldb')), !['confirm', 'junction', 'nested', 'both'].includes(mode), folder)
      for (const file of ['music.mp3', 'backup.mango']) assert.equal(fs.readFileSync(path.join(level, file), 'utf8'), 'sentinel')
    }
    for (const name of files) {
      const remove = ['confirm','both'].includes(mode) || (mode === 'nested' && !storage.includes(name))
      assert.equal(fs.existsSync(path.join(data, name)), !remove, name)
    }
  })
}
