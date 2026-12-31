/**
 * Библиотека в общем потоке волны.
 *
 * Зачем отдельный модуль: у владельца 8 из 10 любимых треков живут только на
 * диске, и волна из одного каталога не отдаст их никогда. Каталог на 92%
 * английский, профиль при этом видит локальные треки (векторы есть) — не хватало
 * только места в выдаче.
 *
 * Здесь только чистые функции: сервер (hub-server.mjs) подаёт им данные, а тесты
 * проверяют правила без живого хаба и сети. Так же устроены wave-ladder и
 * wave-exclude — и по той же причине: поведение должно проверяться, а не
 * подтверждаться руками.
 */

/** Потолок доли библиотеки. Выше половины волна начнёт повторяться. */
export const LOCAL_SHARE_MAX = 0.6

import { eventWeight, trackKey } from './rank.mjs'
import { sessionEvents } from './session-context.mjs'

// Мягкое понижение без удаления: при нехватке кандидатов очередь не опустеет.
export function deferSkipped(rows, events, now = Date.now(), personal = false) {
  const counts = new Map()
  const recent = events.filter(e => e && !e.preview && !e.technical && e.ts <= now && now - e.ts < 7 * 86400000)
  const since = personal ? sessionEvents(recent, now)[0]?.ts : undefined
  for (const e of recent.sort((a,b) => a.ts - b.ts)) {
    const key = trackKey(e.artist, e.title)
    if (e.type === 'like' || e.type === 'finish') counts.delete(key)
    else if (e.type === 'skip' && eventWeight(e) < 0) counts.set(key, (counts.get(key) || 0) + (e.ts >= since ? 2 : 1))
  }
  const first = [], later = []
  for (const row of rows) {
    const count = counts.get(trackKey(row.artist, row.title)) || 0
    if (count >= 2) later.push(row)
    else first.push(row)
  }
  return first.concat(later)
}

/** Доля по умолчанию: четверть слотов. */
export const LOCAL_SHARE_DEFAULT = 0.25

/**
 * Доля библиотеки в волне.
 *
 * @param {string|number|null|undefined} raw  значение из `?local=`
 * @param {number} fallback                   значение из окружения или дефолт
 * @returns {number} 0..LOCAL_SHARE_MAX
 */
export function parseLocalShare(raw, fallback = LOCAL_SHARE_DEFAULT) {
  const s = raw === null || raw === undefined ? '' : String(raw).trim()
  // Пустая строка — не «ноль», а «не задано»: ?local= не должен выключать
  // библиотеку, для этого есть явный ?local=0.
  const n = s === '' ? Number.NaN : Number(s)
  const base = Number.isFinite(n) ? n : Number(fallback)
  if (!Number.isFinite(base)) return LOCAL_SHARE_DEFAULT
  return Math.max(0, Math.min(LOCAL_SHARE_MAX, base))
}

/**
 * Позиции, куда встанут локальные треки.
 *
 * Равномерно по [1, length-1]: нулевой слот не трогаем, потому что первый трек —
 * самое точное попадание каталога, и волна не должна начинаться с «того, что у
 * меня и так есть». При count >= length-1 отдаём все позиции кроме нулевой.
 *
 * @param {number} length длина выдачи
 * @param {number} count  сколько локальных вставить
 * @returns {number[]} возрастающие индексы
 */
export function localSlotPositions(length, count) {
  const len = Math.max(0, Math.floor(Number(length) || 0))
  const n = Math.max(0, Math.floor(Number(count) || 0))
  if (len <= 1 || n <= 0) return []
  const span = len - 1
  const take = Math.min(n, span)
  const out = []
  const seen = new Set()
  for (let i = 0; i < take; i += 1) {
    // Равномерная сетка по span, с округлением: (i+1)*span/(take+1).
    let pos = Math.round(((i + 1) * span) / (take + 1))
    pos = Math.min(len - 1, Math.max(1, pos))
    // Округление может дать одинаковую позицию на коротких выдачах — сдвигаем.
    while (seen.has(pos) && pos < len - 1) pos += 1
    while (seen.has(pos) && pos > 1) pos -= 1
    if (seen.has(pos)) continue
    seen.add(pos)
    out.push(pos)
  }
  return out.sort((a, b) => a - b)
}

/**
 * Отобрать локальных кандидатов под слоты.
 *
 * Правила те же, что у каталога, иначе выдача станет нечестной:
 * - уже стоящее в волне не дублируем (`taken`);
 * - услышанное в окне не берём (`heard`);
 * - дизлайкнутое не берём никогда (`bad`);
 * - не больше `perArtist` треков одного артиста.
 *
 * `taken`/`heard`/`bad` живут в пространстве имён `artist|title`, а `key`
 * кандидата — id файла. Поэтому вызывающий передаёт `keyOf`, если сверять
 * нужно не по id. Без него берётся `row.key`.
 *
 * @param {Array<{key:string, artist:string, sim:number}>} rows  уже отсортированы по близости
 * @param {object} opts
 * @returns {Array} выбранные строки, не больше count
 */
export function pickLocalCandidates(rows, { count = 0, perArtist = 2, taken = null, heard = null, bad = null, artistOf = null, keyOf = null } = {}) {
  const want = Math.max(0, Math.floor(Number(count) || 0))
  if (!want) return []
  const out = []
  const usedArtist = new Map()
  const take = typeof artistOf === 'function' ? artistOf : (r) => String((r && r.artist) || '').split(',')[0]
  // У кандидата key — это id файла в Navidrome, а taken/bad собраны из
  // artist|title (дизлайки и ?exclude=). Сверять их напрямую бессмысленно:
  // при догрузке локальный трек приезжал второй раз. Ключ задаёт вызывающий.
  const keyFor = typeof keyOf === 'function' ? keyOf : (r) => (r && r.key)
  for (const r of Array.isArray(rows) ? rows : []) {
    if (out.length >= want) break
    if (!r) continue
    const key = keyFor(r)
    if (!key) continue
    if (taken && taken.has(key)) continue
    if (heard && heard.has(key)) continue
    if (bad && bad.has(key)) continue
    const a = String(take(r) || '').trim().toLowerCase()
    const n = a ? (usedArtist.get(a) || 0) : 0
    if (a && n >= perArtist) continue
    if (a) usedArtist.set(a, n + 1)
    out.push(r)
  }
  return out
}

/**
 * Вставить выбранные треки в готовую волну.
 *
 * @param {Array} list      выдача каталога
 * @param {Array} picked    локальные кандидаты
 * @param {(row:any)=>any} toItem  превращает кандидата в элемент выдачи
 * @param {number} keep  сколько начальных позиций не заменяем
 * @param {{protect?: Set<number>|number[]|((item:any,index:number)=>boolean)}} [options]
 *   protect — слоты, которые локальные треки не заменяют (сессия/exploration).
 * @returns {{results: Array, added: number}}
 */
export function mergeLocalInto(list, picked, toItem, keep = 1, { protect = null } = {}) {
  const rows = Array.isArray(list) ? list.slice() : []
  const items = Array.isArray(picked) ? picked : []
  if (!rows.length || !items.length) return { results: rows, added: 0 }
  const start = Math.max(0, keep - 1)
  const keepSet = slotProtectedSet(protect, rows)
  let positions
  if (!keepSet.size) {
    positions = localSlotPositions(rows.length - start, items.length).map(i => i + start)
  } else {
    const allowed = []
    // localSlotPositions никогда не трогает нулевой слот; при keep>1 —
    // и первые keep позиций. Разрешённые слоты сохраняют эту границу.
    for (let i = start + 1; i < rows.length; i += 1) if (!keepSet.has(i)) allowed.push(i)
    positions = spreadSlots(allowed, items.length)
  }
  let added = 0
  for (let i = 0; i < positions.length && i < items.length; i += 1) {
    const item = typeof toItem === 'function' ? toItem(items[i]) : items[i]
    if (!item) continue
    rows[positions[i]] = item
    added += 1
  }
  return { results: rows, added }
}

function slotProtectedSet(protect, list) {
  const out = new Set()
  if (!protect) return out
  if (typeof protect === 'function') {
    for (let i = 0; i < list.length; i += 1) if (protect(list[i], i)) out.add(i)
    return out
  }
  for (const p of protect) {
    const n = Number(p)
    if (Number.isInteger(n) && n >= 0) out.add(n)
  }
  return out
}

function spreadSlots(allowed, count) {
  const n = Math.min(Math.max(0, Math.floor(Number(count) || 0)), allowed.length)
  if (!n) return []
  const out = []
  const seen = new Set()
  for (let i = 0; i < n; i += 1) {
    let idx = Math.round(((i + 1) * allowed.length) / (n + 1)) - 1
    idx = Math.min(allowed.length - 1, Math.max(0, idx))
    while (seen.has(idx) && idx < allowed.length - 1) idx += 1
    while (seen.has(idx) && idx > 0) idx -= 1
    if (seen.has(idx)) continue
    seen.add(idx)
    out.push(allowed[idx])
  }
  return out.sort((a, b) => a - b)
}
