import { isSea } from 'node:sea'
import path from 'node:path'
import { cleanupUninstall } from './uninstall-cleanup.mjs'

// Запускается из NSIS до удаления файлов приложения, только когда пользователь
// подтвердил удаление данных профиля. Ошибка не должна блокировать удаление:
// подробный whitelist в installer-hooks.nsh остаётся запасным вариантом.
if (isSea() && process.argv[2] === '--uninstall-cleanup') {
  try {
    cleanupUninstall({
      localBase: process.env.LOCALAPPDATA,
      appData: process.env.APPDATA,
      temp: process.env.TEMP,
      installDir: path.dirname(process.execPath),
    })
    process.exit(0)
  } catch {
    process.exit(1)
  }
}
