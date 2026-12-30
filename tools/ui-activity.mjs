// Что окно сообщает хабу о своей активности.
//
// Зачем. Раньше хаб грел три трека на каждый GET /wave и считал каталог в фоне
// даже при свёрнутом окне или на паузе. Пользователь видел это как «в простое
// идёт какой-то расчёт и подготовка». Теперь клиент шлёт /activity, а хаб по
// нему решает, можно ли работать.
//
// Нет отчёта (старый клиент, тесты, первые миллисекунды после старта) —
// ведём себя как раньше: приложение считается активным. Пропавший отчёт
// старше UI_FRESH_MS — наоборот, простой: лучше не считать впустую, чем жечь
// процессор после закрытого окна. Запас 3 минуты: в свёрнутом окне WebView
// замедляет таймеры, и отчёт может приходить реже, чем раз в 20 с.
export const UI_FRESH_MS = 180 * 1000

export function uiActivityState(report, now = Date.now()) {
  if (!report || !report.reported) {
    return { known: false, fresh: false, hidden: false, playing: true, active: true }
  }
  const fresh = Number(now) - Number(report.at || 0) <= UI_FRESH_MS
  return {
    known: true,
    fresh,
    hidden: !fresh || report.hidden === true,
    playing: fresh && report.playing === true,
    active: fresh && report.active === true,
  }
}

/** Можно ли готовить следующие треки: только когда реально играет музыка. */
export function uiPlaybackAllowed(report, now = Date.now()) {
  const s = uiActivityState(report, now)
  return !s.known || s.playing
}

/** Есть ли человек перед приложением: окно видно и были действия за 90 с. */
export function uiPresent(report, now = Date.now()) {
  const s = uiActivityState(report, now)
  return !s.known || (!s.hidden && s.active)
}

/**
 * Пора ли глушить фоновый эмбеддер: окно свёрнуто/пропало или ничего не
 * играет и человек ничего не делает. Пока он открыто листает приложение на
 * паузе, расчёт каталога допустим — это не простой.
 */
export function uiIdleForBackground(report, now = Date.now()) {
  const s = uiActivityState(report, now)
  return s.known && (s.hidden || (!s.playing && !s.active))
}
