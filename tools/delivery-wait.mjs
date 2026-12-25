export const CLIENT_GONE = '__clientGone'

// Плеер закрыл сокет до первых заголовков (переключил трек или сбросил src) — ждать
// окончания work или 14-с guard больше некому. Сразу выходим из ожидания и снимаем
// слушатель close, чтобы он не копился на res и не срабатывал уже после ответа.
// После отправки заголовков (headersSent) закрытие сокета здесь не перехватываем:
// передачей файла и обрывами потока управляет вызывающий код.
export async function waitForDelivery(workPromise, res) {
  if (!res || typeof res.once !== 'function' || typeof res.off !== 'function') return workPromise
  if (!res.headersSent && res.destroyed) return CLIENT_GONE
  let onClose
  const gone = new Promise((resolve) => {
    onClose = () => { if (!res.headersSent) resolve(CLIENT_GONE) }
    res.once('close', onClose)
  })
  try {
    return await Promise.race([workPromise, gone])
  } finally {
    res.off('close', onClose)
  }
}
