import fs from 'node:fs'
import path from 'node:path'

/**
 * Журнал прослушиваний: кольцевой буфер в JSON, запись через tmp+rename.
 *
 * Вынесен из `hub-server.mjs` ради тестов — хаб тестами не покрыт вообще, а
 * именно здесь уже случалась молчаливая потеря истории: битый файл читался как
 * «событий нет», запись глотала ошибку диска, и `/listen` всё равно отвечал
 * `ok:true`. Снаружи это выглядело как успешный лайк, которого профиль не
 * получал — без единой строки в логах.
 *
 * Контракт намеренно узкий: `read()` никогда не бросает (журнал не должен
 * ронять хаб), `write()` возвращает число событий или `null` — `null` значит
 * «на диск не легло», и вызывающий обязан сказать об этом честно.
 */
export const LISTEN_MAX = 5000

export function createListenStore(file, { max = LISTEN_MAX, log = console.error } = {}) {
  function read() {
    let text = null
    try { text = fs.readFileSync(file, 'utf8') } catch { return { v: 2, events: [] } }
    let raw = null
    try {
      raw = JSON.parse(text)
    } catch (e) {
      // Битый файл — это не «истории ещё нет». Уводим его в сторону, чтобы он
      // не пропал при следующей записи, и говорим об этом вслух.
      log('listen read:', String((e && e.message) || e))
      try { fs.renameSync(file, file + '.corrupt-' + Date.now()) } catch { /* уже увели */ }
      return { v: 2, events: [] }
    }
    // Голый массив — формат до версии 2. Раньше он тоже читался как пустой журнал.
    if (Array.isArray(raw)) return { v: 2, events: raw }
    return raw && Array.isArray(raw.events) ? { v: 2, events: raw.events } : { v: 2, events: [] }
  }

  function write(state) {
    const events = (state && Array.isArray(state.events) ? state.events : []).slice(-max)
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      const tmp = file + '.tmp'
      fs.writeFileSync(tmp, JSON.stringify({ v: 2, events }))
      fs.renameSync(tmp, file)
    } catch (e) {
      // Запрос не роняем, но и не врём: вызывающий вернёт 500, а не ok:true.
      log('listen write:', String((e && e.message) || e))
      return null
    }
    return events.length
  }

  return { read, write, file, max }
}
