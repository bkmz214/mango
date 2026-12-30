import fs from 'node:fs'
import path from 'node:path'
import { trackKey } from './rank.mjs'

// Треки, которые волна не смогла открыть (нет полной версии / источник не стартовал).
// Это техническая недоступность, а не дизлайк вкуса: вне волн (поиск, библиотека) трек остаётся доступен.
// Ключ trackKey сводит разделители артиста («Qura & pipenpodol» ≡ «Qura, pipenpodol»).
//
// Жизнь записи разная. Обычный сбой запуска (сеть, 503) — сутки: завтра источник
// может ответить. Подтверждённое «нет ни на YouTube, ни на SoundCloud» — долгий
// бан (deadTtlMs): такой трек не должен снова и снова всплывать в волне и
// запускать поиск в простое. Успешное воспроизведение снимает запись сразу.
export function createUnplayableStore({ file, ttlMs = 24 * 3600 * 1000, deadTtlMs = 14 * 24 * 3600 * 1000, now = Date.now } = {}) {
  const until = new Map()
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
    for (const [key, exp] of Object.entries(saved || {})) if (Number(exp) > now()) until.set(key, Number(exp))
  } catch { /* файла ещё нет или он битый — начинаем с пустого */ }

  const prune = () => {
    const t = now()
    for (const [key, exp] of until) if (exp <= t) until.delete(key)
    while (until.size > 500) until.delete(until.keys().next().value)
  }

  const save = () => {
    if (!file) return
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      const tmp = file + '.tmp'
      fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(until)))
      fs.renameSync(tmp, file)
    } catch { /* диск недоступен — фильтр работает в памяти */ }
  }

  return {
    add(artist, title, { dead = false } = {}) {
      const a = String(artist || '').trim()
      const t = String(title || '').trim()
      if (!a || !t) return false
      const key = trackKey(a, t)
      until.delete(key)
      until.set(key, now() + (dead ? deadTtlMs : ttlMs))
      prune()
      save()
      return true
    },
    remove(artist, title) {
      const a = String(artist || '').trim()
      const t = String(title || '').trim()
      if (!a || !t) return false
      const key = trackKey(a, t)
      if (!until.delete(key)) return false
      save()
      return true
    },
    has(artist, title) {
      prune()
      return until.has(trackKey(String(artist || ''), String(title || '')))
    },
    filter(list) {
      prune()
      return list.filter((row) => !until.has(trackKey(row?.artist || '', row?.title || '')))
    },
  }
}
