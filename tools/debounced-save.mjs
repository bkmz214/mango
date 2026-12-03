/**
 * Отложенная запись файла: много вызовов — одна запись.
 *
 * Зачем: кэш векторов библиотеки — 1.6 МБ JSON, и он писался после КАЖДОГО
 * досчитанного вектора. 40 прогретых треков давали 40 синхронных
 * `writeFileSync` по 1.6 МБ прямо в event loop, то есть хаб замирал пачками.
 *
 * Вынесено из `hub-server.mjs`, потому что хаб тестами не покрыт вообще:
 * ошибку в таймере там нечем поймать, кроме живой установки.
 *
 * `flush()` нужен обязательно: при выходе процесса несохранённое иначе
 * пропадает, а векторы восстанавливаются только повторным эмбеддингом.
 *
 * Ошибка записи гасится здесь же: исключение внутри `setTimeout` — это
 * uncaught exception, то есть падение всего хаба из-за одного битого файла.
 */
export function createDebouncedSave(write, { ms = 3000, onError = console.error } = {}) {
  let timer = null

  function run() {
    timer = null
    try {
      write()
    } catch (e) {
      onError(String((e && e.message) || e))
    }
  }

  function schedule() {
    if (timer) return
    timer = setTimeout(run, ms)
    // Не держим процесс живым ради отложенной записи: он живёт сервером,
    // а на выходе всё равно flush().
    if (typeof timer.unref === 'function') timer.unref()
  }

  function flush() {
    if (!timer) return false
    clearTimeout(timer)
    run()
    return true
  }

  return { schedule, flush, pending: () => timer !== null }
}
