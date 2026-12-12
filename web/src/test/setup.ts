import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, beforeEach, vi } from 'vitest'

/**
 * api.ts на верхнем уровне модуля вызывает loadConfig(), то есть `fetch` на
 * 127.0.0.1:4540. В тестах это был бы настоящий сетевой запрос: на машине без
 * запущенного хаба он ждёт соединения, а с запущенным — делает результат
 * зависимым от окружения. Поэтому fetch подменяется заглушкой, которая сразу
 * отвечает «нет хаба»: api.ts это штатно переживает (catch в loadConfig).
 *
 * Заглушка ставится ДО импорта тестового файла (setupFiles выполняются раньше),
 * иначе запрос успевает уйти при импорте api.ts.
 */
function noNetwork(): void {
  vi.stubGlobal('fetch', vi.fn(async () => {
    throw new Error('сеть в тестах отключена')
  }))
}

noNetwork()

beforeEach(() => { noNetwork() })

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
})
